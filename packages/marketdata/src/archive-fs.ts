/**
 * Node-only file access for the local archive under data/ (git-ignored; vendor
 * data never leaves this machine). Same keys go to R2 later.
 *
 *   data/{sip|iex}/{date}/{SYM}/part-NNNN.tb1.gz         raw trades (backfill)
 *   data/{sip|iex}/{date}/{SYM}/checkpoint.json
 *   data/iex/{date}/{SYM}/quotes/part-NNNN.tb1.gz        raw IEX quotes (backfill)
 *   data/iex/{date}/{SYM}/{HHmm}.jsonl.gz                live recorder, one file per minute
 *   data/frames/{sip|iexsim|live|fake}/{date}.tf1.gz     frames
 *   data/volscale/{date}.json                            SIP vs IEX-venue volume per bucket
 *   data/cache/calendar-YYYY.json
 *   data/.stream.lock
 */
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { FrameSeries } from '@tb/engine';
import { decodeSeries, encodeSeries } from './archive.ts';
import type { Quote, Trade } from './frames.ts';
import { decodeQuotes, decodeTrades, quoteKey, tradeKey } from './rawcodec.ts';
import type { VolStatsDay } from './volscale.ts';

export type RawKind = 'trades' | 'quotes';

export function rawDir(
  root: string,
  feed: string,
  date: string,
  symbol: string,
  kind: RawKind = 'trades',
): string {
  const base = join(root, feed, date, symbol);
  return kind === 'trades' ? base : join(base, 'quotes');
}

export function partPath(dir: string, n: number): string {
  return join(dir, `part-${String(n).padStart(4, '0')}.tb1.gz`);
}

export function checkpointPath(dir: string): string {
  return join(dir, 'checkpoint.json');
}

export function framesPath(root: string, source: string, date: string, suffix = ''): string {
  return join(root, 'frames', source, `${date}${suffix}.tf1.gz`);
}

export function minuteLogPath(
  root: string,
  feed: string,
  date: string,
  symbol: string,
  hhmm: string,
): string {
  return join(root, feed, date, symbol, `${hhmm}.jsonl.gz`);
}

export function calendarCachePath(root: string, year: number): string {
  return join(root, 'cache', `calendar-${year}.json`);
}

export function volscalePath(root: string, date: string): string {
  return join(root, 'volscale', `${date}.json`);
}

export function streamLockPath(root: string): string {
  return join(root, '.stream.lock');
}

let tmpSeq = 0;

/** Write a file so readers (and a crash) see either the old or the new content, never a mix. */
export function writeFileAtomic(path: string, data: Uint8Array | string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${++tmpSeq}`;
  const fd = openSync(tmp, 'w');
  try {
    const buf = typeof data === 'string' ? Buffer.from(data) : data;
    let off = 0;
    while (off < buf.length) off += writeSync(fd, buf, off, buf.length - off);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
}

export function readJson<T>(path: string): T | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

export function writeJsonAtomic(path: string, value: unknown): void {
  writeFileAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
}

export function writeSeriesFile(path: string, s: FrameSeries): number {
  const bytes = encodeSeries(s);
  writeFileAtomic(path, bytes);
  return bytes.length;
}

export function readSeriesFile(path: string): FrameSeries {
  return decodeSeries(new Uint8Array(readFileSync(path)));
}

/** Part numbers present in a directory, ascending. */
export function listParts(dir: string): number[] {
  if (!existsSync(dir)) return [];
  const out: number[] = [];
  for (const name of readdirSync(dir)) {
    const m = /^part-(\d{4,})\.tb1\.gz$/.exec(name);
    if (m) out.push(Number(m[1]));
  }
  return out.sort((a, b) => a - b);
}

/** Remove part files numbered >= `from` (orphans written after the last checkpoint). */
export function removePartsFrom(dir: string, from: number): number {
  let removed = 0;
  for (const n of listParts(dir)) {
    if (n >= from) {
      rmSync(partPath(dir, n), { force: true });
      removed++;
    }
  }
  return removed;
}

/**
 * Every trade in a symbol-day's parts, in order, decoded one part at a time.
 * Adjacent duplicates (same nanosecond, venue and id) are dropped.
 */
export function* readTradeParts(dir: string, parts?: number): Generator<Trade> {
  const nums = listParts(dir).filter((n) => parts === undefined || n < parts);
  let lastT = Number.NaN;
  let seen = new Set<string>();
  for (const n of nums) {
    const { trades } = decodeTrades(new Uint8Array(readFileSync(partPath(dir, n))));
    for (const tr of trades) {
      if (tr.t !== lastT) {
        lastT = tr.t;
        seen = new Set();
      }
      const key = tradeKey(tr);
      if (seen.has(key)) continue;
      seen.add(key);
      yield tr;
    }
  }
}

export function* readQuoteParts(dir: string, parts?: number): Generator<Quote> {
  const nums = listParts(dir).filter((n) => parts === undefined || n < parts);
  let lastT = Number.NaN;
  let seen = new Set<string>();
  for (const n of nums) {
    const { quotes } = decodeQuotes(new Uint8Array(readFileSync(partPath(dir, n))));
    for (const q of quotes) {
      if (q.t !== lastT) {
        lastT = q.t;
        seen = new Set();
      }
      const key = quoteKey(q);
      if (seen.has(key)) continue;
      seen.add(key);
      yield q;
    }
  }
}

export function readVolStats(root: string, date: string): VolStatsDay | null {
  return readJson<VolStatsDay>(volscalePath(root, date));
}

/** All per-day volume stats on disk (for the median prior). */
export function readAllVolStats(root: string): VolStatsDay[] {
  const dir = join(root, 'volscale');
  if (!existsSync(dir)) return [];
  const out: VolStatsDay[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(name)) continue;
    const s = readJson<VolStatsDay>(join(dir, name));
    if (s) out.push(s);
  }
  return out;
}
