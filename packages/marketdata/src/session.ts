/**
 * Session clock: America/New_York wall time <-> epoch, tick math and RFC 3339
 * parsing. Pure (no node: imports), so the browser can use it too. It uses Intl,
 * which the deterministic engine may not; market data lives outside that core.
 *
 * Time units: epoch milliseconds for wall-clock work, epoch microseconds (`us`)
 * for market events. Epoch microseconds stay below 2^53 until the year 2255, so
 * they are exact safe integers, and flooring nanoseconds to microseconds never
 * moves an event across a 5-second frame boundary.
 */
import { REGULAR_TICKS, TICK_MS } from '@tb/engine';

export const ET_ZONE = 'America/New_York';
/** Frames always start at 09:30:00 ET (tick 0). */
export const SESSION_OPEN = '09:30';
export const TICK_US = TICK_MS * 1_000;

export interface SessionInfo {
  /** Session date in America/New_York, YYYY-MM-DD. */
  date: string;
  /** Open and close as HH:MM ET (the open is always 09:30). */
  open: string;
  close: string;
  /** Epoch ms of the open and of the close. */
  openMs: number;
  closeMs: number;
  /** Frames in the session: 4,680 regular, 2,520 on 13:00 early closes. */
  sessionTicks: number;
  /** True when the session closes before 16:00. */
  early: boolean;
}

export interface EtParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

let etFmt: Intl.DateTimeFormat | null = null;

function formatter(): Intl.DateTimeFormat {
  etFmt ??= new Intl.DateTimeFormat('en-US', {
    timeZone: ET_ZONE,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  return etFmt;
}

/** Wall-clock fields of an instant in America/New_York. */
export function etParts(epochMs: number): EtParts {
  const out: EtParts = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 };
  for (const p of formatter().formatToParts(epochMs)) {
    if (p.type in out) out[p.type as keyof EtParts] = Number(p.value);
  }
  if (out.hour === 24) out.hour = 0; // some ICU builds render midnight as 24
  return out;
}

/** Offset of ET from UTC at an instant, in ms (e.g. -4 h during daylight time). */
export function etOffsetMs(epochMs: number): number {
  const whole = epochMs - (((epochMs % 1_000) + 1_000) % 1_000);
  const p = etParts(whole);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - whole;
}

function parseDate(date: string): [number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new Error(`bad date (want YYYY-MM-DD): ${date}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function parseClock(time: string): [number, number, number] {
  const m = /^(\d{1,2}):?(\d{2})(?::?(\d{2}))?$/.exec(time);
  if (!m) throw new Error(`bad time (want HH:MM): ${time}`);
  const h = Number(m[1]);
  const mi = Number(m[2]);
  const s = Number(m[3] ?? 0);
  if (h > 24 || mi > 59 || s > 59) throw new Error(`bad time: ${time}`);
  return [h, mi, s];
}

/** Minutes after midnight for "HH:MM" (also accepts "HHMM"). */
export function clockMinutes(time: string): number {
  const [h, m] = parseClock(time);
  return h * 60 + m;
}

/** Epoch ms of a wall-clock time on a date in America/New_York (DST-correct). */
export function etWallToEpochMs(date: string, time = '00:00'): number {
  const [y, mo, d] = parseDate(date);
  const [h, mi, s] = parseClock(time);
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  let t = wall - etOffsetMs(wall);
  const off = etOffsetMs(t);
  if (wall - off !== t) t = wall - off;
  return t;
}

/** Epoch ms of 09:30 ET on a date. */
export function sessionOpenMs(date: string): number {
  return etWallToEpochMs(date, SESSION_OPEN);
}

/** YYYY-MM-DD of an instant in America/New_York. */
export function etDate(epochMs: number): string {
  const p = etParts(epochMs);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

/** "HHmm" of an instant in America/New_York (minute file names). */
export function etHHmm(epochMs: number): string {
  const p = etParts(epochMs);
  return `${pad2(p.hour)}${pad2(p.minute)}`;
}

/** "HH:MM:SS" of an instant in America/New_York. */
export function etClock(epochMs: number): string {
  const p = etParts(epochMs);
  return `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** Session metadata for a date. The open must be 09:30 ET: tick 0 is pinned there. */
export function sessionFor(date: string, open = SESSION_OPEN, close = '16:00'): SessionInfo {
  if (clockMinutes(open) !== clockMinutes(SESSION_OPEN)) {
    throw new Error(`${date}: open ${open} is not 09:30; frames are pinned to a 09:30 tick 0`);
  }
  const openMs = etWallToEpochMs(date, open);
  const closeMs = etWallToEpochMs(date, close);
  const span = closeMs - openMs;
  if (span <= 0 || span % TICK_MS !== 0) throw new Error(`${date}: bad session ${open}-${close}`);
  const sessionTicks = span / TICK_MS;
  return {
    date,
    open: normClock(open),
    close: normClock(close),
    openMs,
    closeMs,
    sessionTicks,
    early: sessionTicks < REGULAR_TICKS,
  };
}

function normClock(time: string): string {
  const [h, m] = parseClock(time);
  return `${pad2(h)}:${pad2(m)}`;
}

/** Tick index of an epoch-ms instant: tick k covers [open + 5k s, open + 5(k+1) s). */
export function tickIndex(openMs: number, tMs: number): number {
  return Math.floor((tMs - openMs) / TICK_MS);
}

/** Tick index of an epoch-microsecond instant. */
export function tickIndexUs(openUs: number, tUs: number): number {
  return Math.floor((tUs - openUs) / TICK_US);
}

const RFC3339 = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/;
let lastSecKey = '';
let lastSecMs = 0;

export interface Timestamp {
  /** Epoch microseconds. */
  us: number;
  /** Nanoseconds within the microsecond, 0..999. */
  ns: number;
}

/**
 * Parse an RFC 3339 timestamp with up to nanosecond precision, e.g.
 * "2025-04-09T13:30:00.123456789Z" or "2026-11-09T09:30:00-05:00".
 */
export function parseTimestamp(s: string): Timestamp {
  const m = RFC3339.exec(s);
  if (!m) throw new Error(`bad RFC 3339 timestamp: ${s}`);
  const key = m[1]! + m[3]!;
  if (key !== lastSecKey) {
    const ms = Date.parse(key);
    if (Number.isNaN(ms)) throw new Error(`bad RFC 3339 timestamp: ${s}`);
    lastSecKey = key;
    lastSecMs = ms;
  }
  const frac = Number((m[2] ?? '').padEnd(9, '0'));
  return { us: lastSecMs * 1_000 + Math.floor(frac / 1_000), ns: frac % 1_000 };
}

/** Epoch microseconds of an RFC 3339 timestamp. */
export function parseTimestampUs(s: string): number {
  return parseTimestamp(s).us;
}

/** RFC 3339 (UTC, microsecond precision) for an epoch-microsecond instant. */
export function formatTimestampUs(us: number, ns = 0): string {
  const ms = Math.floor(us / 1_000);
  const iso = new Date(ms).toISOString(); // YYYY-MM-DDTHH:MM:SS.mmmZ
  const sub = String((us - ms * 1_000) * 1_000 + ns).padStart(6, '0');
  return `${iso.slice(0, 23)}${sub}Z`;
}

/** RFC 3339 (UTC, millisecond precision) for an epoch-ms instant; used in API queries. */
export function isoMs(ms: number): string {
  return new Date(ms).toISOString();
}

/** Consecutive calendar dates from `from` to `to` inclusive (YYYY-MM-DD). */
export function dateRange(from: string, to: string): string[] {
  const [y0, m0, d0] = parseDate(from);
  const [y1, m1, d1] = parseDate(to);
  const out: string[] = [];
  const end = Date.UTC(y1, m1 - 1, d1);
  for (let t = Date.UTC(y0, m0 - 1, d0); t <= end; t += 86_400_000)
    out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
