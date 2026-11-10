/**
 * The news archive: one gzip-compressed JSON file per trading day under the
 * data directory (git-ignored; vendor data never leaves this machine).
 *
 *   data/news/{date}.json.gz     a NewsDay
 *
 * A day holds what was first published from the previous session's close up to
 * the next session's open. The stretch between two sessions is therefore in
 * both neighbours' files: as late news for one day and as early news for the
 * next. Each item carries the tick it was published on, counted in 5-second
 * ticks from that day's 09:30 ET open: negative before the open, and past the
 * last session tick after the close. `newsInSession` keeps the items a bot
 * could have read while the market was open.
 *
 * Node-only (node:fs); the browser entry exports the types.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import { writeFileAtomic } from './archive-fs.ts';
import { etWallToEpochMs, type SessionInfo, sessionOpenMs, tickIndex } from './session.ts';

/** One article, normalised from the vendor's shape. */
export interface NewsRecord {
  id: string;
  /** When it was first published: ISO 8601, UTC, to the millisecond. */
  at: string;
  /** When it was last edited (the same as `at` for an article never edited). */
  updatedAt: string;
  /** Every ticker the article is tagged with, not only the ones asked for. */
  symbols: string[];
  headline: string;
  summary: string;
  /** The article as plain text, at most 2,000 characters; '' when it was not fetched. */
  body: string;
  source: string;
  /** An http(s) link, or ''. */
  url: string;
}

/** A record placed on its day: `tick` is floor((at - the day's 09:30 ET open) / 5 s). */
export type NewsItem = NewsRecord & { tick: number };

export interface NewsDay {
  /** The trading day, YYYY-MM-DD (ET). */
  date: string;
  /** The symbols the news was fetched for. */
  symbols: string[];
  /** When the vendor was asked: ISO 8601, UTC. */
  fetchedAt: string;
  /** Ordered by `at`, then `id`. */
  items: NewsItem[];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function assertDate(date: string): string {
  if (!DATE.test(date)) throw new Error(`bad date: ${JSON.stringify(date)}`);
  return date;
}

/** The tick an instant falls on, counted from 09:30 ET on `date`. May be negative or past the close. */
export function newsTick(date: string, at: string | number): number {
  const ms = typeof at === 'number' ? at : Date.parse(at);
  if (!Number.isFinite(ms)) throw new Error(`bad news time: ${JSON.stringify(at)}`);
  return tickIndex(sessionOpenMs(assertDate(date)), ms);
}

/**
 * The stretch of time a day's file covers, [startMs, endMs): from the previous
 * session's close to the next session's open. Without a neighbour it stops at
 * midnight ET on that side.
 */
export function newsWindow(
  session: SessionInfo,
  prev: SessionInfo | null,
  next: SessionInfo | null,
): { startMs: number; endMs: number } {
  return {
    startMs: prev ? prev.closeMs : etWallToEpochMs(session.date, '00:00'),
    endMs: next ? next.openMs : etWallToEpochMs(session.date, '24:00'),
  };
}

export interface BuildNewsDayOptions {
  date: string;
  symbols: readonly string[];
  records: Iterable<NewsRecord>;
  /** ISO 8601 or epoch ms. */
  fetchedAt: string | number;
  /** Keep only records first published at or after this instant. */
  startMs?: number;
  /** Keep only records first published before this instant. */
  endMs?: number;
}

/** Place records on a day: filter to the window, drop repeats (the last copy wins), add ticks, sort. */
export function buildNewsDay(o: BuildNewsDayOptions): NewsDay {
  const openMs = sessionOpenMs(assertDate(o.date));
  const fetchedMs = typeof o.fetchedAt === 'number' ? o.fetchedAt : Date.parse(o.fetchedAt);
  if (!Number.isFinite(fetchedMs)) throw new Error(`bad fetchedAt: ${JSON.stringify(o.fetchedAt)}`);
  const byId = new Map<string, { ms: number; item: NewsItem }>();
  for (const r of o.records) {
    const ms = Date.parse(r.at);
    if (Number.isNaN(ms)) throw new Error(`news ${r.id}: bad time ${JSON.stringify(r.at)}`);
    if (o.startMs !== undefined && ms < o.startMs) continue;
    if (o.endMs !== undefined && ms >= o.endMs) continue;
    const item: NewsItem = {
      id: r.id,
      at: r.at,
      updatedAt: r.updatedAt,
      symbols: [...r.symbols],
      headline: r.headline,
      summary: r.summary,
      body: r.body,
      source: r.source,
      url: r.url,
      tick: tickIndex(openMs, ms),
    };
    byId.set(r.id, { ms, item });
  }
  const items = [...byId.values()]
    .sort((a, b) => a.ms - b.ms || compareIds(a.item.id, b.item.id))
    .map((x) => x.item);
  return { date: o.date, symbols: [...o.symbols], fetchedAt: new Date(fetchedMs).toISOString(), items };
}

function compareIds(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The items published while the market was open: 0 <= tick < sessionTicks. */
export function newsInSession(day: NewsDay, sessionTicks: number): NewsItem[] {
  return day.items.filter((n) => n.tick >= 0 && n.tick < sessionTicks);
}

/** How many items fall before the open, inside the session and after the close. */
export function countNews(
  day: NewsDay,
  sessionTicks: number,
): { before: number; during: number; after: number } {
  let before = 0;
  let after = 0;
  for (const n of day.items) {
    if (n.tick < 0) before++;
    else if (n.tick >= sessionTicks) after++;
  }
  return { before, during: day.items.length - before - after, after };
}

/** gzip of the day's JSON (mtime 0, so the same day encodes to the same bytes). */
export function encodeNewsDay(day: NewsDay): Uint8Array {
  return gzipSync(strToU8(JSON.stringify(day)), { level: 9, mtime: 0 });
}

/** Decode a day, gzipped or not. Throws when the bytes are not a NewsDay. */
export function decodeNewsDay(bytes: Uint8Array): NewsDay {
  const raw = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes;
  const day = JSON.parse(strFromU8(raw)) as Partial<NewsDay> | null;
  const str = (v: unknown) => typeof v === 'string';
  const ok =
    day !== null &&
    typeof day === 'object' &&
    typeof day.date === 'string' &&
    DATE.test(day.date) &&
    str(day.fetchedAt) &&
    Array.isArray(day.symbols) &&
    day.symbols.every(str) &&
    Array.isArray(day.items) &&
    day.items.every(
      (n) =>
        n !== null &&
        typeof n === 'object' &&
        Number.isSafeInteger(n.tick) &&
        Array.isArray(n.symbols) &&
        n.symbols.every(str) &&
        [n.id, n.at, n.updatedAt, n.headline, n.summary, n.body, n.source, n.url].every(str),
    );
  if (!ok) throw new Error('not a news day');
  return day as NewsDay;
}

export function newsDir(root: string): string {
  return join(root, 'news');
}

export function newsPath(root: string, date: string): string {
  return join(newsDir(root), `${assertDate(date)}.json.gz`);
}

/** Write a day's file (temp file, then rename: a reader never sees half of it). */
export function writeNewsDay(root: string, day: NewsDay): { path: string; bytes: number } {
  const path = newsPath(root, day.date);
  const bytes = encodeNewsDay(day);
  writeFileAtomic(path, bytes);
  return { path, bytes: bytes.length };
}

/** A day's news from the archive, or null when that day was never fetched. */
export function readNewsDay(root: string, date: string): NewsDay | null {
  const path = newsPath(root, date);
  if (!existsSync(path)) return null;
  let day: NewsDay;
  try {
    day = decodeNewsDay(new Uint8Array(readFileSync(path)));
  } catch (err) {
    throw new Error(`${path}: ${(err as Error).message}`);
  }
  if (day.date !== date) throw new Error(`${path}: holds ${day.date}, not ${date}`);
  return day;
}

/** The days that have a news file, oldest first. */
export function listNewsDays(root: string): string[] {
  const dir = newsDir(root);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((f) => /^(\d{4}-\d{2}-\d{2})\.json\.gz$/.exec(f)?.[1])
    .filter((d): d is string => d !== undefined)
    .sort();
}
