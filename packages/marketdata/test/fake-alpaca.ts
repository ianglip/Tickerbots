/**
 * An in-memory stand-in for GET /v2/stocks/{sym}/trades (no network), shared by
 * the backfill tests and the child process they SIGKILL.
 */
import { AlpacaHttp, type FetchLike, TokenBucket } from '../src/alpaca/http.ts';
import type { RawTrade } from '../src/alpaca/types.ts';
import type { FakeClock } from '../src/clock.ts';
import { sessionFor } from '../src/session.ts';
import { jsonResponse } from './helpers.ts';

export const SESSION = sessionFor('2025-04-09');
/** Well after SIP's 15-minute embargo. */
export const AFTER = SESSION.closeMs + 3 * 3_600_000;
/** 09:26 ET. */
export const FIRST = SESSION.openMs - 4 * 60_000;
export const STEP_MS = 29_000;

/** A synthetic day of SPY prints, three per instant ("...123456" ns), spread over the session. */
export function makeDay(n: number): RawTrade[] {
  return Array.from({ length: n }, (_, k) => ({
    t: new Date(FIRST + Math.floor(k / 3) * STEP_MS).toISOString().replace('Z', '123456Z'),
    x: ['P', 'Q', 'V', 'D'][k % 4]!,
    p: 550 + (k % 50) / 100,
    s: 100 + k,
    c: ['@'],
    i: 1_000 + k,
    z: 'B',
  }));
}

/** The keys the archive should end up holding for `trades`, in order. */
export function expectedKeys(trades: RawTrade[]): string[] {
  return trades.map((t) => {
    const ms = Date.parse(t.t.replace(/(\.\d{3})\d+Z$/, '$1Z'));
    return `${ms * 1_000 + 123}.456:${t.x}:${t.i}`;
  });
}

export interface FakeServer {
  fetch: FetchLike;
  calls: string[];
  failOn: Set<number>;
  /** The next page fetched with a token starts this many prints early (one-shot overlap). */
  overlap: number;
  /** Called before each response with the 1-based call number. */
  onCall?: (n: number) => void;
}

export function fakeServer(trades: RawTrade[]): FakeServer {
  const srv: FakeServer = { calls: [], failOn: new Set(), overlap: 0, fetch: async () => jsonResponse({}) };
  srv.fetch = async (url) => {
    srv.calls.push(url);
    srv.onCall?.(srv.calls.length);
    if (srv.failOn.has(srv.calls.length)) throw new TypeError('fetch failed: ECONNRESET');
    const u = new URL(url);
    if (u.pathname !== '/v2/stocks/SPY/trades' || u.searchParams.get('sort') !== 'asc') {
      return jsonResponse({ message: `unexpected request ${u.pathname}` }, 400);
    }
    const start = Date.parse(u.searchParams.get('start')!);
    const end = Date.parse(u.searchParams.get('end')!);
    const limit = Number(u.searchParams.get('limit'));
    const inWindow = trades.filter((t) => {
      const ms = Date.parse(t.t.replace(/(\.\d{3})\d+Z$/, '$1Z'));
      return ms >= start && ms <= end;
    });
    const token = u.searchParams.get('page_token');
    let off = token ? Number(Buffer.from(token, 'base64url').toString()) : 0;
    if (token && srv.overlap > 0) {
      off = Math.max(0, off - srv.overlap);
      srv.overlap = 0;
    }
    const page = inWindow.slice(off, off + limit);
    const next =
      off + limit < inWindow.length ? Buffer.from(String(off + limit)).toString('base64url') : null;
    return jsonResponse({ symbol: 'SPY', trades: page, next_page_token: next });
  };
  return srv;
}

export function fakeClient(srv: FakeServer, clock: FakeClock, maxRetries = 0): AlpacaHttp {
  return new AlpacaHttp({
    keyId: 'k',
    secretKey: 's',
    fetch: srv.fetch,
    clock,
    maxRetries,
    bucket: new TokenBucket({ clock, capacity: 1e6, ratePerMin: 1e9 }),
  });
}
