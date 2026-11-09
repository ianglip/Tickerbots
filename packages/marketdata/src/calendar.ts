/**
 * The market calendar: `/v2/calendar` fetched once per year and cached in
 * data/cache/calendar-YYYY.json, turned into SessionInfo (date, open, close,
 * sessionTicks 4,680 or 2,520 on 13:00 early closes). The ET helpers live in
 * session.ts and are re-exported here.
 */
import { getCalendar } from './alpaca/api.ts';
import type { AlpacaHttp } from './alpaca/http.ts';
import type { CalendarDay } from './alpaca/types.ts';
import { calendarCachePath, readJson, writeJsonAtomic } from './archive-fs.ts';
import { type Clock, systemClock } from './clock.ts';
import { etDate, type SessionInfo, sessionFor } from './session.ts';

export {
  clockMinutes,
  dateRange,
  etClock,
  etDate,
  etHHmm,
  etOffsetMs,
  etParts,
  etWallToEpochMs,
  parseTimestamp,
  type SessionInfo,
  sessionFor,
  sessionOpenMs,
  tickIndex,
  tickIndexUs,
} from './session.ts';

interface CalendarCache {
  year: number;
  fetchedAt: string;
  days: CalendarDay[];
}

export interface CalendarOptions {
  root: string;
  /** Needed only when the cache is missing or stale. */
  http?: AlpacaHttp | null;
  clock?: Clock;
  /** Ignore the cache. */
  refresh?: boolean;
  /** Re-fetch the current or a future year's calendar after this long (default 7 days). */
  maxAgeMs?: number;
}

/** The trading days of a year (cached). */
export async function loadCalendarYear(year: number, opts: CalendarOptions): Promise<CalendarDay[]> {
  const clock = opts.clock ?? systemClock;
  const path = calendarCachePath(opts.root, year);
  const cached = opts.refresh ? null : readJson<CalendarCache>(path);
  const thisYear = Number(etDate(clock.now()).slice(0, 4));
  const maxAge = opts.maxAgeMs ?? 7 * 86_400_000;
  const fresh =
    cached !== null && (year < thisYear || clock.now() - Date.parse(cached.fetchedAt) < maxAge || !opts.http);
  if (cached && fresh) return cached.days;
  if (!opts.http) throw new Error(`no cached calendar for ${year} and no Alpaca keys to fetch it`);
  const days = await getCalendar(opts.http, `${year}-01-01`, `${year}-12-31`);
  if (!Array.isArray(days)) throw new Error('unexpected /v2/calendar response');
  writeJsonAtomic(path, {
    year,
    fetchedAt: new Date(clock.now()).toISOString(),
    days,
  } satisfies CalendarCache);
  return days;
}

export function sessionFromCalendarDay(day: CalendarDay): SessionInfo {
  return sessionFor(day.date, day.open, day.close);
}

/** The session on `date`, or null when the market is closed that day. */
export async function sessionForDate(date: string, opts: CalendarOptions): Promise<SessionInfo | null> {
  const days = await loadCalendarYear(Number(date.slice(0, 4)), opts);
  const day = days.find((d) => d.date === date);
  return day ? sessionFromCalendarDay(day) : null;
}

/** Trading sessions with from <= date <= to. */
export async function sessionsBetween(
  from: string,
  to: string,
  opts: CalendarOptions,
): Promise<SessionInfo[]> {
  const out: SessionInfo[] = [];
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
    for (const d of await loadCalendarYear(y, opts)) {
      if (d.date >= from && d.date <= to) out.push(sessionFromCalendarDay(d));
    }
  }
  return out;
}
