/**
 * Local alpha server (127.0.0.1 only). Runs the live feed and live sessions,
 * and fans them out to the web client and the terminal watcher over WebSocket.
 *
 *   replay  a practice market pushed through the live path (no keys needed)
 *   fake    Alpaca's 24/7 test stream, to check the pipeline any time (keys)
 *   iex     the real US session on IEX prices, recorded as it plays (keys)
 *
 * The feed (one Alpaca stream: archive, 5-second frames, per-second pulse) runs
 * on its own; a live league attaches to it and can come and go.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { LEVEL_BY_ID, levelSeries } from '@tb/content';
import { ENGINE_VERSION, type UnitClass } from '@tb/engine';
import { AlpacaHttp, etDate, hasKeys, loadEnv, requireKeys, sessionForDate, UNIVERSE } from '@tb/marketdata';
import { type Playbook, validate } from '@tb/playbook';
import { Hono } from 'hono';
import { WebSocketServer } from 'ws';
import { mountAi } from './ai/index.ts';
import { localOnly } from './ai/routes.ts';
import { FeedSource, LiveFeed } from './live/feed.ts';
import { LiveLeague } from './live/league.ts';
import { MarketDays } from './live/market.ts';
import { type FrameSource, ReplayAsLive } from './live/source.ts';

const PORT = Number(process.env.TB_PORT ?? 5318);
const env = loadEnv();
const REC_DIR = join(env.dataDir, 'rec');
const ENTRY_PATH = join(env.dataDir, 'live', 'entry.json');

interface Entry {
  playbook: Playbook;
  symbol: string;
}

type FeedMode = 'iex' | 'fake';

let league: LiveLeague | null = null;
let feed: LiveFeed | null = null;
let http: AlpacaHttp | null = null;
const sockets = new Set<{ send(data: string): void }>();

/** One rate-limited client for the whole process (Alpaca's limits are per account). */
function alpaca(): AlpacaHttp | null {
  if (!hasKeys(env)) return null;
  http ??= new AlpacaHttp({ ...requireKeys(env), dataUrl: env.dataUrl, tradingUrl: env.tradingUrl });
  return http;
}

function broadcast(msg: unknown): void {
  const s = JSON.stringify(msg);
  for (const ws of sockets) ws.send(s);
}

function saveRecord(l: LiveLeague): void {
  const dir = join(REC_DIR, l.meta.date);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${l.meta.id}.json`), JSON.stringify(l.record()));
}

function readEntry(): Entry | null {
  if (!existsSync(ENTRY_PATH)) return null;
  return JSON.parse(readFileSync(ENTRY_PATH, 'utf8')) as Entry;
}

function launch(source: FrameSource, symbol: string, playbook: Playbook): LiveLeague {
  league?.stop();
  const l = new LiveLeague(source, symbol, playbook, playbook.cls as UnitClass);
  league = l;
  l.subscribe(broadcast);
  l.start((done) => saveRecord(done));
  return l;
}

/**
 * The running feed of this kind, or a new one. Alpaca allows a single stream
 * connection per account, so a feed of the other kind is stopped first.
 */
async function ensureFeed(mode: FeedMode): Promise<LiveFeed | { error: string; status: 400 | 409 }> {
  if (feed && feed.status === 'running' && feed.kind === mode) return feed;
  const client = alpaca();
  if (!client)
    return {
      error: 'Add your Alpaca keys first (npm run setup:alpaca), then restart the server.',
      status: 400,
    };
  if (feed) {
    league?.stop();
    feed.stop();
    await feed.ended;
  }
  const f = await LiveFeed.create({
    env,
    fake: mode === 'fake',
    symbols: UNIVERSE.slice(),
    http: client,
    log: (l) => console.log(`[feed] ${l}`),
  });
  if (!f) return { error: 'The market is closed now.', status: 409 };
  feed = f;
  f.onPulse((pulse) => broadcast({ type: 'pulse', pulse }));
  f.onEnd(() => broadcast({ type: 'feed', feed: f.info() }));
  f.start();
  broadcast({ type: 'feed', feed: f.info() });
  console.log(`[feed] ${mode} ${f.date} ${f.session.open}-${f.session.close} ET: ${f.symbols.join(',')}`);
  return f;
}

const app = new Hono();

app.get('/api/health', (c) => c.json({ ok: true, engine: ENGINE_VERSION }));

app.get('/api/status', (c) =>
  c.json({
    keys: hasKeys(env),
    entry: readEntry(),
    universe: UNIVERSE,
    feed: feed?.info() ?? null,
    live: league ? { meta: league.meta, ticks: league.deltas.length } : null,
  }),
);

/** Start recording the market and streaming per-second prices, with or without a league. */
app.post('/api/feed/start', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { mode?: FeedMode };
  const mode: FeedMode = body.mode === 'fake' ? 'fake' : 'iex';
  const f = await ensureFeed(mode);
  if ('error' in f) return c.json({ error: f.error }, f.status);
  return c.json({ feed: f.info() });
});

app.post('/api/feed/stop', async (c) => {
  if (league && league.meta.kind !== 'replay') league.stop();
  feed?.stop();
  await feed?.ended;
  return c.json({ ok: true });
});

app.get('/api/feed/pulses', (c) => c.json({ feed: feed?.info() ?? null, pulses: feed?.pulses.all() ?? [] }));

/** Lock in the bot that trades the next live session. */
app.post('/api/live/entry', async (c) => {
  const body = (await c.req.json()) as Partial<Entry>;
  if (!body.playbook) return c.json({ error: 'Send the playbook to lock in.' }, 400);
  const problems = validate(body.playbook);
  if (problems.length) return c.json({ error: 'That playbook has problems.', problems }, 400);
  const symbol = body.symbol ?? 'SPY';
  if (!UNIVERSE.includes(symbol)) return c.json({ error: `${symbol} is not in the live universe.` }, 400);
  mkdirSync(join(env.dataDir, 'live'), { recursive: true });
  writeFileSync(ENTRY_PATH, JSON.stringify({ playbook: body.playbook, symbol } satisfies Entry));
  return c.json({ ok: true, symbol });
});

/**
 * Start a live session. For iex and fake the feed starts too (if it is not
 * already running), so the market is recorded even when no bot is locked in.
 */
app.post('/api/live/start', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    mode?: 'replay' | FeedMode;
    levelId?: string;
    speed?: number;
    playbook?: Playbook;
  };
  const mode = body.mode ?? 'replay';
  const entry = readEntry();
  const playbook = body.playbook ?? entry?.playbook;

  if (mode === 'replay') {
    if (!playbook) return c.json({ error: 'Lock in a playbook first.' }, 400);
    const problems = validate(playbook);
    if (problems.length) return c.json({ error: 'That playbook has problems.', problems }, 400);
    const lv = LEVEL_BY_ID.get(body.levelId ?? 'L3');
    if (!lv) return c.json({ error: `No level ${body.levelId}` }, 400);
    const source = new ReplayAsLive(levelSeries(lv, 0), Math.max(1, Math.min(1_000, body.speed ?? 12)));
    return c.json({ meta: launch(source, lv.scenario.synth.symbol, playbook).meta });
  }

  const f = await ensureFeed(mode);
  if ('error' in f) return c.json({ error: f.error }, f.status);
  if (!playbook)
    return c.json({ feed: f.info(), error: 'Recording the market; lock in a playbook to trade it.' }, 202);
  const problems = validate(playbook);
  if (problems.length) return c.json({ error: 'That playbook has problems.', problems }, 400);
  const symbol = mode === 'fake' ? 'FAKEPACA' : (entry?.symbol ?? 'SPY');
  return c.json({ feed: f.info(), meta: launch(new FeedSource(f), symbol, playbook).meta });
});

/** Stop the live session; the feed keeps recording. */
app.post('/api/live/stop', (c) => {
  league?.stop();
  return c.json({ ok: true });
});

/**
 * The day so far on every symbol of the feed, and one symbol in detail with its headlines: read from
 * this machine's archive, for the Live screen. Vendor data, so only a page served from here may ask.
 */
const market = new MarketDays(env.dataDir, alpaca);
app.use('/api/market/*', localOnly);
app.get('/api/market/summary', (c) => c.json(market.summaries()));
app.get('/api/market/symbol/:sym', async (c) => {
  const sym = c.req.param('sym');
  if (!UNIVERSE.includes(sym)) return c.json({ error: `${sym} is not in the live universe.` }, 400);
  const detail = await market.detail(sym);
  return detail ? c.json(detail) : c.json({ error: 'No recorded day for that symbol yet.' }, 404);
});

mountAi(app, { env });

/**
 * TB_AUTOFEED=1 (the systemd service): started or restarted during US market
 * hours, resume recording at once instead of waiting for the next open.
 */
async function autostartFeed(): Promise<void> {
  const client = alpaca();
  if (!client) return;
  const now = Date.now();
  const s = await sessionForDate(etDate(now), { root: env.dataDir, http: client });
  if (!s || now < s.openMs - 120_000 || now >= s.closeMs) return;
  const f = await ensureFeed('iex');
  if ('error' in f) console.log(`[feed] autostart skipped: ${f.error}`);
}

const server = serve({ fetch: app.fetch, port: PORT, hostname: '127.0.0.1' }, (info) => {
  console.log(
    `tickerbots server on http://127.0.0.1:${info.port} (engine ${ENGINE_VERSION}, keys: ${hasKeys(env)})`,
  );
  if (process.env.TB_AUTOFEED === '1') {
    autostartFeed().catch((err: Error) => console.log(`[feed] autostart failed: ${err.message}`));
  }
});

const wss = new WebSocketServer({ server: server as unknown as import('node:http').Server, path: '/ws' });
wss.on('connection', (ws) => {
  sockets.add(ws);
  // Late joiners get the feed's recent seconds and the session so far, then live updates.
  if (feed) ws.send(JSON.stringify({ type: 'pulses', feed: feed.info(), pulses: feed.pulses.all() }));
  if (league) ws.send(JSON.stringify({ type: 'snapshot', meta: league.meta, deltas: league.deltas }));
  ws.on('close', () => sockets.delete(ws));
});

let quitting = false;
const shutdown = (sig: string) => {
  if (quitting) process.exit(1);
  quitting = true;
  console.log(`${sig}: stopping the feed and writing frames...`);
  league?.stop();
  feed?.stop();
  Promise.resolve(feed?.ended).finally(() => process.exit(0));
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
