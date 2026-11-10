/**
 * Offline steps over the archive (Node-only): build a day's frames from
 * backfilled raw prints (sip, or iexsim = SIP prints on the IEX venue with a
 * volume scale), compute the SIP-vs-IEX volume stats, and validate 1-minute
 * rollups against Alpaca's SIP 1Min bars.
 */
import type { FrameSeries } from '@tb/engine';
import { fetchBars1m } from './alpaca/api.ts';
import type { Checkpoint } from './alpaca/backfill.ts';
import type { AlpacaHttp } from './alpaca/http.ts';
import { priceUnits } from './alpaca/types.ts';
import {
  checkpointPath,
  framesPath,
  rawDir,
  readAllVolStats,
  readJson,
  readQuoteParts,
  readTradeParts,
  readVolStats,
  volscalePath,
  writeJsonAtomic,
  writeSeriesFile,
} from './archive-fs.ts';
import {
  type BuilderStats,
  buildSeries,
  type ClosingMode,
  type MinuteBar,
  type RSource,
  rollup1m,
  type SymbolFeed,
  type Trade,
} from './frames.ts';
import { isoMs, type SessionInfo } from './session.ts';
import {
  accumulateVolume,
  IEX_VENUE,
  scaleBuckets,
  type VolStatsDay,
  VolumeAccumulator,
  vsByTick,
} from './volscale.ts';

export type OfflineSource = 'sip' | 'iexsim';

/**
 * Whether odd lots set R (and a frame's open, high, low, close and VWAP) unless told otherwise.
 * Not for `sip`: the official last-sale rule leaves them out, and on the consolidated tape
 * off-exchange odd lots print dollars away from the market. They do for `iexsim`: most prints
 * on an IEX-only feed are odd lots, and they trade on the exchange's own book.
 */
export function oddLotsSetRDefault(source: OfflineSource): boolean {
  return source !== 'sip';
}

/** Symbols whose raw backfill (feed, kind) is complete for the date. */
export function completeSymbols(
  root: string,
  feed: 'sip' | 'iex',
  date: string,
  symbols: readonly string[],
  kind: 'trades' | 'quotes' = 'trades',
): { done: string[]; missing: string[] } {
  const done: string[] = [];
  const missing: string[] = [];
  for (const sym of symbols) {
    const cp = readJson<Checkpoint>(checkpointPath(rawDir(root, feed, date, sym, kind)));
    (cp?.done ? done : missing).push(sym);
  }
  return { done, missing };
}

function* filterVenue(trades: Iterable<Trade>, venue: string): Generator<Trade> {
  for (const tr of trades) if (tr.x === venue) yield tr;
}

function* tapVolume(trades: Iterable<Trade>, acc: VolumeAccumulator): Generator<Trade> {
  for (const tr of trades) {
    acc.add(tr);
    yield tr;
  }
}

function mergeVolStats(root: string, fresh: VolStatsDay): VolStatsDay {
  const cached = readVolStats(root, fresh.date);
  const merged: VolStatsDay = { ...fresh, symbols: { ...(cached?.symbols ?? {}), ...fresh.symbols } };
  writeJsonAtomic(volscalePath(root, fresh.date), merged);
  return merged;
}

/** SIP vs IEX-venue volume per 30-minute bucket for each symbol (one pass over the SIP parts). */
export function computeVolStats(root: string, session: SessionInfo, symbols: readonly string[]): VolStatsDay {
  const out: VolStatsDay = { date: session.date, sessionTicks: session.sessionTicks, symbols: {} };
  for (const sym of symbols) {
    out.symbols[sym] = accumulateVolume(readTradeParts(rawDir(root, 'sip', session.date, sym)), session);
  }
  return out;
}

/** The day's volume stats, computed from SIP parts and cached in data/volscale/ when missing. */
export function ensureVolStats(root: string, session: SessionInfo, symbols: readonly string[]): VolStatsDay {
  const cached = readVolStats(root, session.date);
  if (cached && symbols.every((s) => cached.symbols[s])) return cached;
  return mergeVolStats(root, computeVolStats(root, session, symbols));
}

export interface DayFramesOptions {
  root: string;
  session: SessionInfo;
  source: OfflineSource;
  symbols: readonly string[];
  /** Odd lots set R? Default `oddLotsSetRDefault(source)`: no for sip, yes for iexsim. */
  oddLotsSetR?: boolean;
  closing?: ClosingMode;
  rSource?: RSource;
  /** Build from the complete symbols only instead of failing. */
  allowPartial?: boolean;
  /** Write data/frames/{source}/{date}.tf1.gz (default true). */
  write?: boolean;
}

export interface DayFramesResult {
  series: FrameSeries;
  path: string | null;
  bytes: number;
  stats: Record<string, BuilderStats>;
  missing: string[];
  /** Symbols that had IEX quote history (iexsim only). */
  withQuotes: string[];
}

/** Build a day's sip or iexsim frames from the backfilled SIP trades. */
export function buildDayFrames(o: DayFramesOptions): DayFramesResult {
  const { root, session, source } = o;
  const { done, missing } = completeSymbols(root, 'sip', session.date, o.symbols);
  if (missing.length > 0 && !o.allowPartial) {
    throw new Error(
      `SIP trades for ${session.date} incomplete for ${missing.join(', ')}; run backfill first`,
    );
  }
  if (done.length === 0) throw new Error(`no complete SIP trades for ${session.date}`);
  const stats: Record<string, BuilderStats> = {};
  const withQuotes: string[] = [];
  let feeds: Iterable<SymbolFeed>;
  const vol: VolStatsDay = { date: session.date, sessionTicks: session.sessionTicks, symbols: {} };
  if (source === 'sip') {
    // The volume stats ride along on the same pass over the parts.
    feeds = (function* () {
      for (const sym of done) {
        const acc = new VolumeAccumulator(session);
        vol.symbols[sym] = acc.buckets;
        yield { symbol: sym, trades: tapVolume(readTradeParts(rawDir(root, 'sip', session.date, sym)), acc) };
      }
    })();
  } else {
    const day = ensureVolStats(root, session, done);
    const days = readAllVolStats(root);
    const quotesDone = new Set(completeSymbols(root, 'iex', session.date, done, 'quotes').done);
    feeds = (function* () {
      for (const sym of done) {
        const feed: SymbolFeed = {
          symbol: sym,
          trades: filterVenue(readTradeParts(rawDir(root, 'sip', session.date, sym)), IEX_VENUE),
          vs: vsByTick(scaleBuckets(sym, session.sessionTicks, days, day)),
        };
        if (quotesDone.has(sym)) {
          feed.quotes = readQuoteParts(rawDir(root, 'iex', session.date, sym, 'quotes'));
          withQuotes.push(sym);
        }
        yield feed;
      }
    })();
  }
  const series = buildSeries({
    session,
    source,
    feeds,
    oddLotsSetR: o.oddLotsSetR ?? oddLotsSetRDefault(source),
    closing: o.closing ?? 'flag',
    rSource: o.rSource ?? 'quote',
    onSymbol: (sym, st) => {
      stats[sym] = st;
    },
  });
  let path: string | null = null;
  let bytes = 0;
  if (o.write !== false) {
    path = framesPath(root, source, session.date);
    bytes = writeSeriesFile(path, series);
    if (source === 'sip') mergeVolStats(root, vol);
  }
  return { series, path, bytes, stats, missing, withQuotes };
}

export interface Deviation {
  max: number;
  mean: number;
}

export interface SymbolValidation {
  symbol: string;
  /** Minutes present in both. */
  compared: number;
  /** Vendor bars with no traded frames on our side, and the reverse. */
  onlyVendor: number;
  onlyOurs: number;
  /** Absolute OHLC deviations in units ($0.0001). */
  open: Deviation;
  high: Deviation;
  low: Deviation;
  close: Deviation;
  vwap: Deviation;
  /** Share of compared minutes whose O, H, L and C all match exactly. */
  exactOhlc: number;
  /** |ours - vendor| / vendor volume. */
  volumeRel: Deviation;
  /** |ours - vendor| trade count. */
  count: Deviation;
}

function dev(xs: number[]): Deviation {
  if (xs.length === 0) return { max: 0, mean: 0 };
  let max = 0;
  let sum = 0;
  for (const x of xs) {
    if (x > max) max = x;
    sum += x;
  }
  return { max, mean: sum / xs.length };
}

/** Compare our 1-minute rollup with vendor bars (prices in units). */
export function compareBars(
  symbol: string,
  ours: readonly MinuteBar[],
  vendor: readonly {
    minute: number;
    o: number;
    h: number;
    l: number;
    c: number;
    v: number;
    n: number;
    vw: number;
  }[],
): SymbolValidation {
  const byMinute = new Map(ours.filter((b) => b.tradedFrames > 0).map((b) => [b.minute, b]));
  const seen = new Set<number>();
  const d = {
    o: [] as number[],
    h: [] as number[],
    l: [] as number[],
    c: [] as number[],
    vw: [] as number[],
  };
  const vol: number[] = [];
  const cnt: number[] = [];
  let exact = 0;
  let onlyVendor = 0;
  for (const vb of vendor) {
    const b = byMinute.get(vb.minute);
    if (!b) {
      onlyVendor++;
      continue;
    }
    seen.add(vb.minute);
    d.o.push(Math.abs(b.o - vb.o));
    d.h.push(Math.abs(b.h - vb.h));
    d.l.push(Math.abs(b.l - vb.l));
    d.c.push(Math.abs(b.c - vb.c));
    d.vw.push(Math.abs(b.vwap - vb.vw));
    if (b.o === vb.o && b.h === vb.h && b.l === vb.l && b.c === vb.c) exact++;
    vol.push(vb.v > 0 ? Math.abs(b.v - vb.v) / vb.v : b.v > 0 ? 1 : 0);
    cnt.push(Math.abs(b.n - vb.n));
  }
  const compared = seen.size;
  return {
    symbol,
    compared,
    onlyVendor,
    onlyOurs: [...byMinute.keys()].filter((m) => !seen.has(m)).length,
    open: dev(d.o),
    high: dev(d.h),
    low: dev(d.l),
    close: dev(d.c),
    vwap: dev(d.vw),
    exactOhlc: compared > 0 ? exact / compared : 0,
    volumeRel: dev(vol),
    count: dev(cnt),
  };
}

export interface ValidateOptions {
  root: string;
  http: AlpacaHttp;
  session: SessionInfo;
  symbols: readonly string[];
  /** Odd lots set R? Official CTA/UTP rules (and so vendor bars) say no. Default false. */
  oddLotsSetR?: boolean;
}

/**
 * Rebuild the day's SIP frames in memory (official last-sale rules, no closing
 * fold, so 09:30-15:59 minutes are like-for-like) and compare their 1-minute
 * rollup with /v2/stocks/bars?timeframe=1Min&feed=sip.
 */
export async function validateDay(o: ValidateOptions): Promise<SymbolValidation[]> {
  const { session } = o;
  const day = buildDayFrames({
    root: o.root,
    session,
    source: 'sip',
    symbols: o.symbols,
    oddLotsSetR: o.oddLotsSetR ?? false,
    closing: 'none',
    allowPartial: true,
    write: false,
  });
  const syms = day.series.symbols;
  const bars = await fetchBars1m(o.http, syms, isoMs(session.openMs), isoMs(session.closeMs - 1), 'sip');
  return syms.map((sym, j) => {
    const ours = rollup1m(day.series.cols[j]!);
    const vendor = (bars[sym] ?? []).map((b) => ({
      minute: Math.floor((Date.parse(b.t) - session.openMs) / 60_000),
      o: priceUnits(b.o),
      h: priceUnits(b.h),
      l: priceUnits(b.l),
      c: priceUnits(b.c),
      v: b.v,
      n: b.n,
      vw: priceUnits(b.vw),
    }));
    return compareBars(
      sym,
      ours,
      vendor.filter((b) => b.minute >= 0 && b.minute < session.sessionTicks / 12),
    );
  });
}
