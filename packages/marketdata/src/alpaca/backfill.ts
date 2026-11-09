/**
 * Resumable REST backfill of raw prints, per (date, symbol):
 *
 *   GET /v2/stocks/{sym}/trades?feed=sip|iex&start&end&limit=10000&sort=asc&page_token=...
 *   GET /v2/stocks/{sym}/quotes?feed=iex&...                     (optional IEX quotes)
 *
 * Each page becomes one gzip part file, then the checkpoint
 * {token, lastId, parts, done, ...} is replaced atomically (temp file + rename).
 * After a crash -- even between the part write and the checkpoint write -- the
 * next run deletes parts the checkpoint does not cover and refetches from the
 * checkpointed token; prints at or before the last committed instant are
 * de-duplicated by key (trade id). SIP history excludes the latest 15 minutes, so
 * its end is clamped to now - 16 min and a later run extends the window.
 */

import {
  checkpointPath,
  partPath,
  type RawKind,
  rawDir,
  readJson,
  removePartsFrom,
  writeFileAtomic,
  writeJsonAtomic,
} from '../archive-fs.ts';
import { type Clock, systemClock } from '../clock.ts';
import type { Quote, Trade } from '../frames.ts';
import { encodeQuotes, encodeTrades, quoteKey, tradeKey } from '../rawcodec.ts';
import { isoMs, type SessionInfo } from '../session.ts';
import { type Feed, fetchQuotesPage, fetchTradesPage } from './api.ts';
import { type AlpacaHttp, type Priority, paginate } from './http.ts';
import { normQuote, normTrade, type RawQuote, type RawTrade } from './types.ts';

/** SIP history on the free plan stops 15 minutes before now; keep a minute of margin. */
export const SIP_DELAY_MS = 16 * 60_000;
/** Fetch a little before the open (pre-open prints seed R) and after the close (closing cross). */
export const DEFAULT_PRE_MS = 5 * 60_000;
export const DEFAULT_POST_MS = 5 * 60_000;

export interface Checkpoint {
  v: 1;
  feed: Feed;
  kind: RawKind;
  symbol: string;
  date: string;
  /** The query window of the current segment (RFC 3339, inclusive). */
  start: string;
  end: string;
  limit: number;
  /** Token for the next page of the segment; null = its first page. */
  token: string | null;
  /** Committed part files: part-0000 .. part-(parts - 1). */
  parts: number;
  records: number;
  pages: number;
  /** Id of the newest committed trade (null for quotes). */
  lastId: number | null;
  /** Epoch microseconds of the newest committed print, and the keys of all prints at that instant. */
  lastT: number | null;
  tailKeys: string[];
  /** Pagination of the current segment finished. */
  segmentDone: boolean;
  /** The whole desired window is committed. */
  done: boolean;
  updatedAt: string;
}

export interface BackfillOptions {
  http: AlpacaHttp;
  /** Archive root (data/). */
  root: string;
  feed: Feed;
  kind?: RawKind;
  symbol: string;
  session: SessionInfo;
  clock?: Clock;
  priority?: Priority;
  limit?: number;
  preMs?: number;
  postMs?: number;
  signal?: AbortSignal;
  onPage?: (info: { page: number; records: number; total: number }) => void;
  /** Test hook: runs after a part file is written and before its checkpoint. */
  afterPart?: (part: number) => void;
}

export type BackfillStatus = 'done' | 'skipped' | 'partial' | 'unavailable';

export interface BackfillResult {
  status: BackfillStatus;
  /** Requests made by this run. */
  pages: number;
  /** Prints committed by this run. */
  records: number;
  /** Prints committed in total. */
  total: number;
  parts: number;
  resumed: boolean;
  orphansRemoved: number;
  /** Prints dropped as duplicates of already committed ones. */
  duplicates: number;
}

export interface Window {
  startMs: number;
  endMs: number;
  /** The desired end (close + post); endMs < wantEndMs when clamped. */
  wantEndMs: number;
}

export function backfillWindow(
  session: SessionInfo,
  feed: Feed,
  nowMs: number,
  preMs = DEFAULT_PRE_MS,
  postMs = DEFAULT_POST_MS,
): Window {
  const startMs = session.openMs - preMs;
  const wantEndMs = session.closeMs + postMs;
  const limit = feed === 'sip' ? nowMs - SIP_DELAY_MS : nowMs;
  return { startMs, endMs: Math.min(wantEndMs, limit), wantEndMs };
}

type AnyPrint = Trade | Quote;

interface KindOps {
  fetch(token: string | null, cp: Checkpoint): Promise<{ items: AnyPrint[]; next: string | null }>;
  key(p: AnyPrint): string;
  encode(items: AnyPrint[]): Uint8Array;
}

function ops(
  o: Pick<BackfillOptions, 'http' | 'symbol' | 'feed' | 'priority' | 'signal'>,
  kind: RawKind,
): KindOps {
  const q = (token: string | null, cp: Checkpoint) => ({
    symbol: o.symbol,
    feed: o.feed,
    start: cp.start,
    end: cp.end,
    limit: cp.limit,
    token,
    priority: o.priority ?? 'backfill',
    ...(o.signal ? { signal: o.signal } : {}),
  });
  const meta = { symbol: o.symbol, feed: o.feed };
  if (kind === 'trades') {
    return {
      fetch: async (token, cp) => {
        const page = await fetchTradesPage(o.http, q(token, cp));
        return { items: page.items.map((t: RawTrade) => normTrade(t)), next: page.next };
      },
      key: (p) => tradeKey(p as Trade),
      encode: (items) => encodeTrades(meta, items as Trade[]),
    };
  }
  return {
    fetch: async (token, cp) => {
      const page = await fetchQuotesPage(o.http, q(token, cp));
      return { items: page.items.map((x: RawQuote) => normQuote(x)), next: page.next };
    },
    key: (p) => quoteKey(p as Quote),
    encode: (items) => encodeQuotes(meta, items as Quote[]),
  };
}

/** Backfill one symbol-day (resumable; safe to kill at any point and re-run). */
export async function backfillSymbolDay(o: BackfillOptions): Promise<BackfillResult> {
  const kind = o.kind ?? 'trades';
  const clock = o.clock ?? systemClock;
  const dir = rawDir(o.root, o.feed, o.session.date, o.symbol, kind);
  const cpFile = checkpointPath(dir);
  const win = backfillWindow(o.session, o.feed, clock.now(), o.preMs, o.postMs);
  let cp = readJson<Checkpoint>(cpFile);
  const result: BackfillResult = {
    status: 'done',
    pages: 0,
    records: 0,
    total: cp?.records ?? 0,
    parts: cp?.parts ?? 0,
    resumed: cp !== null,
    orphansRemoved: 0,
    duplicates: 0,
  };
  if (cp?.done) return { ...result, status: 'skipped' };
  // Parts beyond the checkpoint were written by a run that died before committing them.
  result.orphansRemoved = removePartsFrom(dir, cp?.parts ?? 0);
  if (!cp) {
    if (win.endMs <= win.startMs) return { ...result, status: 'unavailable' };
    cp = {
      v: 1,
      feed: o.feed,
      kind,
      symbol: o.symbol,
      date: o.session.date,
      start: isoMs(win.startMs),
      end: isoMs(win.endMs),
      limit: o.limit ?? 10_000,
      token: null,
      parts: 0,
      records: 0,
      pages: 0,
      lastId: null,
      lastT: null,
      tailKeys: [],
      segmentDone: false,
      done: false,
      updatedAt: new Date(clock.now()).toISOString(),
    };
  } else if (cp.segmentDone) {
    // The last segment ended at a clamped end (SIP delay); continue from there.
    if (win.endMs <= Date.parse(cp.end)) return { ...result, status: 'partial' };
    cp = { ...cp, start: cp.end, end: isoMs(win.endMs), token: null, segmentDone: false };
  }
  writeJsonAtomic(cpFile, cp);

  const k = ops(o, kind);
  const wantEnd = Math.max(win.wantEndMs, Date.parse(cp.end));
  let tail = new Set(cp.tailKeys);
  const segment = cp;
  for await (const page of paginate((token) => k.fetch(token, segment), cp.token)) {
    result.pages++;
    let kept = page.items;
    if (cp.lastT !== null) {
      const lastT = cp.lastT;
      kept = page.items.filter((p) => p.t > lastT || (p.t === lastT && !tail.has(k.key(p))));
      result.duplicates += page.items.length - kept.length;
    }
    let parts: number = cp.parts;
    let lastT: number | null = cp.lastT;
    let lastId: number | null = cp.lastId;
    if (kept.length > 0) {
      writeFileAtomic(partPath(dir, parts), k.encode(kept));
      o.afterPart?.(parts);
      parts++;
      const newest = kept[kept.length - 1]!;
      if (newest.t !== lastT) tail = new Set();
      lastT = newest.t;
      for (let j = kept.length - 1; j >= 0 && kept[j]!.t === lastT; j--) tail.add(k.key(kept[j]!));
      if (kind === 'trades') lastId = (newest as Trade).i;
    }
    const segmentDone = page.next === null;
    cp = {
      ...cp,
      token: page.next,
      parts,
      records: cp.records + kept.length,
      pages: cp.pages + 1,
      lastId,
      lastT,
      tailKeys: [...tail],
      segmentDone,
      done: segmentDone && Date.parse(cp.end) >= wantEnd,
      updatedAt: new Date(clock.now()).toISOString(),
    };
    writeJsonAtomic(cpFile, cp);
    result.records += kept.length;
    o.onPage?.({ page: result.pages, records: kept.length, total: cp.records });
  }
  return { ...result, status: cp.done ? 'done' : 'partial', total: cp.records, parts: cp.parts };
}

export interface MeasureResult {
  pages: number;
  records: number;
  ms: number;
  start: string;
  end: string;
}

/** Count the pages of one symbol-day without storing anything (cost probe, e.g. IEX quotes). */
export async function measureSymbolDay(
  o: Omit<BackfillOptions, 'root' | 'afterPart' | 'onPage'> & {
    onPage?: (pages: number, records: number) => void;
  },
): Promise<MeasureResult> {
  const kind = o.kind ?? 'trades';
  const clock = o.clock ?? systemClock;
  const win = backfillWindow(o.session, o.feed, clock.now(), o.preMs, o.postMs);
  const cp = { start: isoMs(win.startMs), end: isoMs(win.endMs), limit: o.limit ?? 10_000 } as Checkpoint;
  const k = ops(o, kind);
  const t0 = clock.now();
  let pages = 0;
  let records = 0;
  for await (const page of paginate((token) => k.fetch(token, cp), null)) {
    pages++;
    records += page.items.length;
    o.onPage?.(pages, records);
  }
  return { pages, records, ms: clock.now() - t0, start: cp.start, end: cp.end };
}

/** Run async jobs with bounded concurrency (the shared token bucket still sets the pace). */
export async function runPool<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, worker));
  return out;
}
