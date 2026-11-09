/**
 * Typed wrappers for the handful of read-only endpoints we use. All go through
 * AlpacaHttp (allowlist + rate limit + retries).
 */
import type { AlpacaHttp, Priority } from './http.ts';
import type {
  CalendarDay,
  ClockResponse,
  MultiBarsResponse,
  QuotesResponse,
  RawBar,
  RawQuote,
  RawTrade,
  TradesResponse,
} from './types.ts';

export type Feed = 'sip' | 'iex';

const SYMBOL = /^[A-Z][A-Z0-9.-]{0,14}$/;

export function assertSymbol(symbol: string): string {
  if (!SYMBOL.test(symbol)) throw new Error(`bad symbol: ${JSON.stringify(symbol)}`);
  return symbol;
}

export function getClock(http: AlpacaHttp, priority: Priority = 'live'): Promise<ClockResponse> {
  return http.trading<ClockResponse>('/v2/clock', {}, { priority });
}

export function getCalendar(
  http: AlpacaHttp,
  start: string,
  end: string,
  priority: Priority = 'finalize',
): Promise<CalendarDay[]> {
  return http.trading<CalendarDay[]>('/v2/calendar', { start, end }, { priority });
}

export interface RangeQuery {
  symbol: string;
  feed: Feed;
  /** RFC 3339, inclusive. */
  start: string;
  /** RFC 3339, inclusive. */
  end: string;
  limit?: number;
  token?: string | null;
  priority?: Priority;
  signal?: AbortSignal;
}

function rangeParams(q: RangeQuery) {
  return {
    feed: q.feed,
    start: q.start,
    end: q.end,
    limit: q.limit ?? 10_000,
    sort: 'asc',
    page_token: q.token ?? undefined,
  };
}

export async function fetchTradesPage(
  http: AlpacaHttp,
  q: RangeQuery,
): Promise<{ items: RawTrade[]; next: string | null }> {
  const path = `/v2/stocks/${encodeURIComponent(assertSymbol(q.symbol))}/trades`;
  const res = await http.data<TradesResponse>(path, rangeParams(q), opts(q));
  return { items: res.trades ?? [], next: res.next_page_token || null };
}

export async function fetchQuotesPage(
  http: AlpacaHttp,
  q: RangeQuery,
): Promise<{ items: RawQuote[]; next: string | null }> {
  const path = `/v2/stocks/${encodeURIComponent(assertSymbol(q.symbol))}/quotes`;
  const res = await http.data<QuotesResponse>(path, rangeParams(q), opts(q));
  return { items: res.quotes ?? [], next: res.next_page_token || null };
}

function opts(q: { priority?: Priority; signal?: AbortSignal }) {
  return {
    priority: q.priority ?? 'backfill',
    ...(q.signal ? { signal: q.signal } : {}),
  };
}

/** 1-minute bars for several symbols over [start, end] (multi-symbol endpoint, all pages). */
export async function fetchBars1m(
  http: AlpacaHttp,
  symbols: readonly string[],
  start: string,
  end: string,
  feed: Feed = 'sip',
  priority: Priority = 'finalize',
): Promise<Record<string, RawBar[]>> {
  const out: Record<string, RawBar[]> = {};
  let token: string | null = null;
  for (;;) {
    const res: MultiBarsResponse = await http.data<MultiBarsResponse>(
      '/v2/stocks/bars',
      {
        symbols: symbols.map(assertSymbol).join(','),
        timeframe: '1Min',
        start,
        end,
        feed,
        adjustment: 'raw',
        limit: 10_000,
        sort: 'asc',
        page_token: token ?? undefined,
      },
      { priority },
    );
    for (const [sym, bars] of Object.entries(res.bars ?? {})) {
      const list = out[sym] ?? [];
      list.push(...bars);
      out[sym] = list;
    }
    if (!res.next_page_token) return out;
    token = res.next_page_token;
  }
}
