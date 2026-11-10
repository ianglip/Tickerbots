/**
 * Market-data CLI:  npm run data -- <command> [options]
 *
 *   clock                                  GET /v2/clock (the M0 key check)
 *   calendar [--year 2026] [--refresh]     fetch/cache /v2/calendar, list early closes
 *   backfill (--dates D,D | --from D --to D) [--symbols A,B] [--feed sip|iex]
 *            [--quotes] [--measure] [--concurrency 3]
 *   frames   --date D [--source sip|iexsim] [--symbols ...] [--closing none|flag|fold]
 *            [--odd-lots-r true|false] [--r-source quote|trade] [--allow-partial]
 *            (odd lots set R for iexsim and not for sip, unless --odd-lots-r says otherwise)
 *   record   [--fake] [--until HH:MM] [--symbols ...] [--r-source quote|trade] [--no-gap-fill]
 *   validate --date D [--symbols ...] [--odd-lots-r true|false]
 *   news     (--dates D,D | --from D --to D) [--symbols A,B] [--no-content]
 *
 * Global: --data-dir <path> (default <repo>/data, or TB_DATA_DIR)
 *         --rate N (requests a minute, 1 to 190, default 190). The limit is per account, so run a
 *         long backfill below it while the live server is using the same keys.
 * Secrets are never printed.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { BarFlag } from '@tb/engine';
import { getClock } from './alpaca/api.ts';
import { backfillSymbolDay, measureSymbolDay, runPool } from './alpaca/backfill.ts';
import { AlpacaHttp, AlpacaHttpError, TokenBucket } from './alpaca/http.ts';
import { fetchNewsDays } from './alpaca/news.ts';
import { loadCalendarYear, sessionForDate, sessionFromCalendarDay, sessionsBetween } from './calendar.ts';
import { loadEnv, type MarketDataEnv, requireKeys } from './env.ts';
import type { ClosingMode, RSource } from './frames.ts';
import { countNews, writeNewsDay } from './news.ts';
import { buildDayFrames, type OfflineSource, oddLotsSetRDefault, validateDay } from './pipeline.ts';
import { runRecorder } from './recorder.ts';
import { etDate, type SessionInfo } from './session.ts';
import { UNIVERSE } from './universe.ts';

const HELP = `usage: npm run data -- <command> [options]

  clock                                   check keys: GET /v2/clock (is_open, next_open, next_close)
  calendar [--year Y] [--refresh]         cache /v2/calendar for a year; list early closes
  backfill --dates D1,D2 | --from D --to D
           [--symbols A,B] [--feed sip|iex] [--quotes] [--concurrency N]
           [--measure]                    only count pages for the first symbol-day
  frames   --date D [--source sip|iexsim] [--symbols A,B] [--closing none|flag|fold]
           [--odd-lots-r true|false] [--r-source quote|trade] [--allow-partial]
                                          odd lots set R for iexsim, not for sip, unless told
  record   [--fake] [--until HH:MM] [--symbols A,B] [--r-source quote|trade] [--no-gap-fill]
  validate --date D [--symbols A,B] [--odd-lots-r true|false]
  news     --dates D1,D2 | --from D --to D
           [--symbols A,B] [--no-content] articles per trading day, into data/news/{date}.json.gz

global: --data-dir PATH (default <repo>/data or TB_DATA_DIR)
        --rate N        requests a minute, 1 to 190 (default 190); the limit is shared with the live server`;

type Opts = Record<string, string | boolean | undefined>;

function parse(args: string[], options: Record<string, { type: 'string' | 'boolean' }>): Opts {
  const { values } = parseArgs({
    args,
    options: { ...options, 'data-dir': { type: 'string' }, rate: { type: 'string' } },
    allowPositionals: false,
    strict: true,
  });
  return values as Opts;
}

function str(o: Opts, key: string): string | undefined {
  const v = o[key];
  return typeof v === 'string' ? v : undefined;
}

function envFor(o: Opts): MarketDataEnv {
  const env = loadEnv();
  const dir = str(o, 'data-dir');
  if (dir) env.dataDir = resolve(dir);
  return env;
}

/** The most requests a minute the client may make (Alpaca's free plan allows 200 per account). */
const MAX_RATE = 190;

function httpFor(env: MarketDataEnv, o: Opts = {}): AlpacaHttp {
  return new AlpacaHttp({
    ...requireKeys(env),
    dataUrl: env.dataUrl,
    tradingUrl: env.tradingUrl,
    bucket: new TokenBucket({ ratePerMin: int(o, 'rate', MAX_RATE, 1, MAX_RATE) }),
  });
}

function symbolsOf(o: Opts): string[] {
  const s = str(o, 'symbols');
  return s
    ? s
        .split(',')
        .map((x) => x.trim().toUpperCase())
        .filter(Boolean)
    : [...UNIVERSE];
}

function bool(o: Opts, key: string, fallback: boolean): boolean {
  const v = str(o, key);
  if (v === undefined) return fallback;
  if (v === 'true' || v === '1' || v === 'yes') return true;
  if (v === 'false' || v === '0' || v === 'no') return false;
  throw new Error(`--${key} must be true or false`);
}

function oneOf<T extends string>(o: Opts, key: string, allowed: readonly T[], fallback: T): T {
  const v = str(o, key) ?? fallback;
  if (!(allowed as readonly string[]).includes(v))
    throw new Error(`--${key} must be one of ${allowed.join('|')}`);
  return v as T;
}

function int(o: Opts, key: string, fallback: number, min: number, max: number): number {
  const raw = str(o, key);
  const v = raw === undefined ? fallback : Number(raw);
  if (!Number.isInteger(v) || v < min || v > max)
    throw new Error(`--${key} must be an integer in ${min}..${max}`);
  return v;
}

function requireDate(o: Opts, key = 'date'): string {
  const d = str(o, key);
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error(`--${key} YYYY-MM-DD is required`);
  return d;
}

const fmt = new Intl.NumberFormat('en-US');
const cents = (units: number) => (units / 100).toFixed(2);

async function cmdClock(args: string[]): Promise<number> {
  const o = parse(args, {});
  const env = envFor(o);
  const c = await getClock(httpFor(env, o));
  console.log(`is_open=${c.is_open}`);
  console.log(`next_open=${c.next_open}`);
  console.log(`next_close=${c.next_close}`);
  console.log(`server_time=${c.timestamp}`);
  return 0;
}

async function cmdCalendar(args: string[]): Promise<number> {
  const o = parse(args, { year: { type: 'string' }, refresh: { type: 'boolean' } });
  const env = envFor(o);
  const year = Number(str(o, 'year') ?? etDate(Date.now()).slice(0, 4));
  if (!Number.isInteger(year) || year < 1970 || year > 2100) throw new Error('--year must be a year');
  const http = env.keyId ? httpFor(env, o) : null;
  const days = await loadCalendarYear(year, { root: env.dataDir, http, refresh: o.refresh === true });
  const sessions = days.map(sessionFromCalendarDay);
  const early = sessions.filter((s) => s.early);
  const today = etDate(Date.now());
  const next = sessions.find((s) => s.date >= today);
  console.log(`${year}: ${sessions.length} sessions, ${early.length} early closes`);
  for (const s of early) console.log(`  early close ${s.date} ${s.close} ET (${s.sessionTicks} ticks)`);
  if (next) console.log(`next session: ${next.date} ${next.open}-${next.close} ET`);
  return 0;
}

async function sessionsFor(o: Opts, env: MarketDataEnv, http: AlpacaHttp): Promise<SessionInfo[]> {
  const opts = { root: env.dataDir, http };
  const dates = str(o, 'dates');
  if (dates) {
    const out: SessionInfo[] = [];
    for (const d of dates.split(',').map((x) => x.trim())) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error(`bad date ${d}`);
      const s = await sessionForDate(d, opts);
      if (s) out.push(s);
      else console.warn(`${d}: market closed, skipped`);
    }
    return out;
  }
  const from = requireDate(o, 'from');
  const to = requireDate(o, 'to');
  return sessionsBetween(from, to, opts);
}

async function cmdBackfill(args: string[]): Promise<number> {
  const o = parse(args, {
    dates: { type: 'string' },
    from: { type: 'string' },
    to: { type: 'string' },
    symbols: { type: 'string' },
    feed: { type: 'string' },
    quotes: { type: 'boolean' },
    measure: { type: 'boolean' },
    concurrency: { type: 'string' },
  });
  const env = envFor(o);
  const http = httpFor(env, o);
  const feed = oneOf(o, 'feed', ['sip', 'iex'] as const, 'sip');
  const symbols = symbolsOf(o);
  const sessions = await sessionsFor(o, env, http);
  if (sessions.length === 0) throw new Error('no trading sessions in the requested dates');
  const t0 = Date.now();

  if (o.measure) {
    const session = sessions[0]!;
    const symbol = symbols[0]!;
    const kind = o.quotes ? 'quotes' : 'trades';
    const mfeed = o.quotes ? 'iex' : feed;
    console.log(`measuring ${mfeed} ${kind} for ${symbol} ${session.date} (pages of 10,000; nothing stored)`);
    const m = await measureSymbolDay({
      http,
      feed: mfeed,
      kind,
      symbol,
      session,
      onPage: (pages, records) => {
        if (pages % 10 === 0) console.log(`  ${pages} pages, ${fmt.format(records)} ${kind}`);
      },
    });
    const perDay = m.pages * UNIVERSE.length;
    console.log(
      `${symbol} ${session.date} ${mfeed} ${kind}: ${m.pages} pages, ${fmt.format(m.records)} records in ${(m.ms / 1000).toFixed(1)} s`,
    );
    console.log(
      `projection: ~${fmt.format(perDay)} calls per day for ${UNIVERSE.length} symbols if they were all like ${symbol} ` +
        `(~${(perDay / 190).toFixed(1)} min at 190/min)`,
    );
    return 0;
  }

  const jobs = sessions.flatMap((session) =>
    symbols.flatMap((symbol) => [
      { session, symbol, feed, kind: 'trades' as const },
      ...(o.quotes ? [{ session, symbol, feed: 'iex' as const, kind: 'quotes' as const }] : []),
    ]),
  );
  const concurrency = int(o, 'concurrency', 3, 1, 16);
  let failed = 0;
  await runPool(jobs, concurrency, async (j) => {
    const label = `${j.session.date} ${j.symbol} ${j.feed} ${j.kind}`;
    try {
      const r = await backfillSymbolDay({ http, root: env.dataDir, ...j });
      const extra = [
        r.resumed && r.status !== 'skipped' ? 'resumed from checkpoint' : '',
        r.orphansRemoved > 0 ? `${r.orphansRemoved} orphan parts removed` : '',
        r.duplicates > 0 ? `${r.duplicates} duplicates dropped` : '',
      ]
        .filter(Boolean)
        .join(', ');
      console.log(
        `${label}: ${r.status}, ${r.pages} calls, ${fmt.format(r.records)} new / ${fmt.format(r.total)} total in ${r.parts} parts${extra ? ` (${extra})` : ''}`,
      );
    } catch (err) {
      failed++;
      console.error(`${label}: FAILED ${(err as Error).message}`);
    }
  });
  const s = http.stats;
  console.log(
    `backfill: ${jobs.length} jobs, ${s.requests} requests (${s.retries} retries, ${s.rateLimited} rate-limited) in ${((Date.now() - t0) / 1000).toFixed(1)} s`,
  );
  if (failed === 0) {
    const dates = [...new Set(sessions.map((x) => x.date))];
    console.log(`next: npm run data -- frames --date ${dates[0]} --source sip   (and --source iexsim)`);
  }
  return failed === 0 ? 0 : 1;
}

async function sessionOf(env: MarketDataEnv, o: Opts, date: string): Promise<SessionInfo> {
  const http = env.keyId ? httpFor(env, o) : null;
  const s = await sessionForDate(date, { root: env.dataDir, http });
  if (!s) throw new Error(`${date}: market closed`);
  return s;
}

async function cmdFrames(args: string[]): Promise<number> {
  const o = parse(args, {
    date: { type: 'string' },
    source: { type: 'string' },
    symbols: { type: 'string' },
    closing: { type: 'string' },
    'odd-lots-r': { type: 'string' },
    'r-source': { type: 'string' },
    'allow-partial': { type: 'boolean' },
  });
  const env = envFor(o);
  const date = requireDate(o);
  const source = oneOf<OfflineSource>(o, 'source', ['sip', 'iexsim'], 'sip');
  const session = await sessionOf(env, o, date);
  const t0 = Date.now();
  const r = buildDayFrames({
    root: env.dataDir,
    session,
    source,
    symbols: symbolsOf(o),
    closing: oneOf<ClosingMode>(o, 'closing', ['none', 'flag', 'fold'], 'flag'),
    oddLotsSetR: bool(o, 'odd-lots-r', oddLotsSetRDefault(source)),
    rSource: oneOf<RSource>(o, 'r-source', ['quote', 'trade'], 'quote'),
    allowPartial: o['allow-partial'] === true,
  });
  const { series } = r;
  series.symbols.forEach((sym, j) => {
    const c = series.cols[j]!;
    let stale = 0;
    let halt = 0;
    for (let i = 0; i < series.ticks; i++) {
      if (c.flags[i]! & BarFlag.STALE) stale++;
      if (c.flags[i]! & BarFlag.HALT) halt++;
    }
    const st = r.stats[sym]!;
    const unknown = Object.entries(st.unknown)
      .map(([k, n]) => `'${k}'x${n}`)
      .join(' ');
    console.log(
      `${sym.padEnd(6)} trades ${fmt.format(st.trades).padStart(10)}  R-eligible ${fmt.format(st.rTrades).padStart(10)}  ` +
        `stale ${((100 * stale) / series.ticks).toFixed(1).padStart(5)}%  halt ${halt}  vs ${c.vs[0]}` +
        `${r.withQuotes.includes(sym) ? '  +iex quotes' : ''}${unknown ? `  unknown conditions ${unknown}` : ''}`,
    );
  });
  if (r.missing.length > 0) console.warn(`skipped (incomplete backfill): ${r.missing.join(', ')}`);
  console.log(
    `wrote ${r.path} (${fmt.format(r.bytes)} bytes, ${series.symbols.length} symbols x ${series.ticks} ticks) in ${((Date.now() - t0) / 1000).toFixed(1)} s`,
  );
  return 0;
}

async function cmdRecord(args: string[]): Promise<number> {
  const o = parse(args, {
    fake: { type: 'boolean' },
    until: { type: 'string' },
    symbols: { type: 'string' },
    'r-source': { type: 'string' },
    'no-gap-fill': { type: 'boolean' },
    'grace-ms': { type: 'string' },
  });
  const env = envFor(o);
  const until = str(o, 'until');
  if (until && !/^\d{1,2}:\d{2}$/.test(until)) throw new Error('--until must be HH:MM (ET)');
  const ac = new AbortController();
  const stop = (sig: string) => {
    console.log(`${sig}: stopping and writing frames...`);
    ac.abort();
  };
  process.once('SIGINT', () => stop('SIGINT'));
  process.once('SIGTERM', () => stop('SIGTERM'));
  const r = await runRecorder({
    env,
    fake: o.fake === true,
    until: until ?? null,
    ...(str(o, 'symbols') ? { symbols: symbolsOf(o) } : {}),
    rSource: oneOf<RSource>(o, 'r-source', ['quote', 'trade'], 'quote'),
    gapFill: o['no-gap-fill'] !== true,
    graceMs: int(o, 'grace-ms', 300, 0, 5_000),
    signal: ac.signal,
    log: (line) => console.log(`[${new Date().toISOString()}] ${line}`),
  });
  console.log(
    `record: ${r.reason}; ${fmt.format(r.messages)} messages, ${r.gaps.length} gaps` +
      (r.framesPath ? `; frames ${r.tick0}..${r.tick0 + r.ticks} -> ${r.framesPath}` : '; no frames written'),
  );
  return r.reason === 'stream failed' ? 1 : 0;
}

async function cmdValidate(args: string[]): Promise<number> {
  const o = parse(args, {
    date: { type: 'string' },
    symbols: { type: 'string' },
    'odd-lots-r': { type: 'string' },
  });
  const env = envFor(o);
  const http = httpFor(env, o);
  const date = requireDate(o);
  const session = await sessionOf(env, o, date);
  const rows = await validateDay({
    root: env.dataDir,
    http,
    session,
    symbols: symbolsOf(o),
    oddLotsSetR: bool(o, 'odd-lots-r', false),
  });
  if (rows.length === 0) throw new Error(`no complete SIP backfill for ${date}`);
  console.log(
    'symbol  minutes  vendor-only  ours-only  exact-OHLC   |dO| max/mean   |dH| max/mean   |dL| max/mean   |dC| max/mean  |dVWAP| max/mean   vol rel max/mean   |dN| max/mean   (prices in cents)',
  );
  let worst = 0;
  for (const r of rows) {
    const pair = (d: { max: number; mean: number }) => `${cents(d.max)}/${cents(d.mean)}`.padStart(15);
    worst = Math.max(worst, r.open.max, r.high.max, r.low.max, r.close.max);
    console.log(
      `${r.symbol.padEnd(6)} ${String(r.compared).padStart(8)} ${String(r.onlyVendor).padStart(12)} ${String(r.onlyOurs).padStart(10)} ` +
        `${(100 * r.exactOhlc).toFixed(1).padStart(10)}% ${pair(r.open)} ${pair(r.high)} ${pair(r.low)} ${pair(r.close)} ${pair(r.vwap)}   ` +
        `${(100 * r.volumeRel.max).toFixed(2)}%/${(100 * r.volumeRel.mean).toFixed(3)}%`.padStart(17) +
        `   ${r.count.max}/${r.count.mean.toFixed(2)}`.padStart(16),
    );
  }
  console.log(`max OHLC deviation across symbols: ${cents(worst)} cents`);
  return 0;
}

function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

async function cmdNews(args: string[]): Promise<number> {
  const o = parse(args, {
    dates: { type: 'string' },
    from: { type: 'string' },
    to: { type: 'string' },
    symbols: { type: 'string' },
    'no-content': { type: 'boolean' },
  });
  const env = envFor(o);
  const http = httpFor(env, o);
  const symbols = symbolsOf(o);
  const sessions = await sessionsFor(o, env, http);
  if (sessions.length === 0) throw new Error('no trading sessions in the requested dates');
  const dates = sessions.map((s) => s.date).sort();
  // A day's news runs from the close before it to the open after it, so its neighbours are needed too.
  const calendar = await sessionsBetween(shiftDate(dates[0]!, -14), shiftDate(dates.at(-1)!, 14), {
    root: env.dataDir,
    http,
  });
  const t0 = Date.now();
  const done = new Set<string>();
  try {
    for await (const { session, day, complete } of fetchNewsDays(http, {
      sessions,
      calendar,
      symbols,
      nowMs: t0,
      includeContent: o['no-content'] !== true,
    })) {
      const w = writeNewsDay(env.dataDir, day);
      const c = countNews(day, session.sessionTicks);
      done.add(day.date);
      console.log(
        `${day.date} news: ${fmt.format(day.items.length)} items (${c.before} before the open, ${c.during} in session, ` +
          `${c.after} after the close)${complete ? '' : ', day not over yet'} -> ${w.path} (${fmt.format(w.bytes)} bytes)`,
      );
    }
  } catch (err) {
    if (err instanceof AlpacaHttpError && (err.status === 401 || err.status === 403)) {
      throw new Error(`HTTP ${err.status} from the news endpoint: these keys cannot read news on this plan`);
    }
    throw err;
  }
  for (const d of dates) if (!done.has(d)) console.warn(`${d}: has not begun yet, skipped`);
  const s = http.stats;
  console.log(
    `news: ${done.size} days for ${symbols.join(',')}, ${s.requests} requests (${s.retries} retries, ${s.rateLimited} rate-limited) in ${((Date.now() - t0) / 1000).toFixed(1)} s`,
  );
  return 0;
}

export async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case 'clock':
      return cmdClock(rest);
    case 'calendar':
      return cmdCalendar(rest);
    case 'backfill':
      return cmdBackfill(rest);
    case 'frames':
      return cmdFrames(rest);
    case 'record':
      return cmdRecord(rest);
    case 'validate':
      return cmdValidate(rest);
    case 'news':
      return cmdNews(rest);
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      console.log(HELP);
      return 0;
    default:
      console.error(`unknown command: ${cmd}\n\n${HELP}`);
      return 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err: Error) => {
      console.error(`error: ${err.message}`);
      if (process.env.DEBUG) console.error(err.stack);
      process.exitCode = 1;
    },
  );
}
