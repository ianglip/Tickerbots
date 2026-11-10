import { describe, expect, it } from 'vitest';
import {
  assertAllowedRequest,
  assertAllowedStreamUrl,
  ForbiddenRequestError,
} from '../src/alpaca/allowlist.ts';
import { AlpacaHttp, type FetchLike, type RequestInitLike, TokenBucket } from '../src/alpaca/http.ts';
import { FakeClock } from '../src/clock.ts';
import { jsonResponse } from './helpers.ts';

const ALLOWED = [
  'https://data.alpaca.markets/v2/stocks/SPY/trades?feed=sip&limit=10000',
  'https://data.alpaca.markets/v2/stocks/BRK.B/quotes',
  'https://data.alpaca.markets/v2/stocks/bars?symbols=SPY,QQQ&timeframe=1Min',
  'https://data.alpaca.markets/v2/stocks/meta/conditions/trade?tape=A',
  'https://paper-api.alpaca.markets/v2/clock',
  'https://paper-api.alpaca.markets/v2/calendar?start=2026-01-01&end=2026-12-31',
  'HTTPS://DATA.ALPACA.MARKETS:443/v2/stocks/SPY/trades',
  'https://data.alpaca.markets/v1beta1/news',
  'https://data.alpaca.markets/v1beta1/news?symbols=SPY,AAPL&sort=asc&limit=50&include_content=true',
];

// Every one of these must be refused before any network I/O.
const REFUSED = [
  'https://paper-api.alpaca.markets/v2/orders',
  'https://paper-api.alpaca.markets/v2/account',
  'https://paper-api.alpaca.markets/v2/positions',
  'https://paper-api.alpaca.markets/v2/clock/extra',
  'https://paper-api.alpaca.markets/v2/stocks/SPY/trades',
  'https://api.alpaca.markets/v2/clock',
  'https://api.alpaca.markets/v2/orders',
  'https://broker-api.alpaca.markets/v1/accounts',
  'https://data.alpaca.markets/v2/stocks',
  'https://data.alpaca.markets/v2/stocks/',
  // The news endpoint is one exact path: nothing under it, nothing beside it.
  'https://data.alpaca.markets/v1beta1/news/',
  'https://data.alpaca.markets/v1beta1/newsx',
  'https://data.alpaca.markets/v1beta1/',
  'https://data.alpaca.markets/v1beta1',
  'https://data.alpaca.markets/v1beta1/news/../x',
  'https://data.alpaca.markets/v1beta1/news/123',
  'https://data.alpaca.markets/v1beta1/news%2F..%2F..%2Fv2%2Forders',
  'https://data.alpaca.markets/v1beta1/News',
  'https://data.alpaca.markets/v1beta1/screener/stocks/movers',
  'https://data.alpaca.markets/v1beta1/options/snapshots/SPY',
  'https://data.alpaca.markets/v1beta3/crypto/us/bars',
  'https://data.alpaca.markets/v2/news',
  'https://paper-api.alpaca.markets/v1beta1/news',
  'https://api.alpaca.markets/v1beta1/news',
  'https://data.alpaca.markets/v2/clock',
  'https://data.alpaca.markets/v2/stocks/../orders',
  'https://data.alpaca.markets/v2/stocks/%2e%2e/%2e%2e/v2/orders',
  'https://data.alpaca.markets/v2/stocks/SPY%2F..%2F..%2Forders',
  'https://data.alpaca.markets/v2/stocks\\..\\..\\v2\\orders',
  'https://data.alpaca.markets/v2/stocks//trades',
  'http://data.alpaca.markets/v2/stocks/SPY/trades',
  'https://data.alpaca.markets:8443/v2/stocks/SPY/trades',
  'https://user:pw@data.alpaca.markets/v2/stocks/SPY/trades',
  'https://data.alpaca.markets.evil.example/v2/stocks/SPY/trades',
  'https://data.alpaca.markets@evil.example/v2/stocks/SPY/trades',
  'wss://stream.data.alpaca.markets/v2/stocks/SPY',
  '/v2/stocks/SPY/trades',
  'not a url',
];

describe('REST allowlist', () => {
  it.each(ALLOWED)('allows GET %s', (url) => {
    expect(assertAllowedRequest('GET', url)).toBeInstanceOf(URL);
  });

  it.each(REFUSED)('refuses %s', (url) => {
    expect(() => assertAllowedRequest('GET', url)).toThrow(ForbiddenRequestError);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'get', ''])('refuses method %s', (method) => {
    expect(() => assertAllowedRequest(method, ALLOWED[0]!)).toThrow(/GET-only/);
  });
});

describe('stream allowlist', () => {
  it('allows the market-data streams', () => {
    for (const p of ['/v2/iex', '/v2/test', '/v2/sip']) {
      expect(assertAllowedStreamUrl(`wss://stream.data.alpaca.markets${p}`).pathname).toBe(p);
    }
  });

  it('refuses everything else', () => {
    for (const u of [
      'wss://paper-api.alpaca.markets/stream',
      'wss://api.alpaca.markets/stream',
      'ws://stream.data.alpaca.markets/v2/iex',
      'wss://stream.data.alpaca.markets/v2/iex?x=1',
      'wss://stream.data.alpaca.markets/v1beta1/news',
    ]) {
      expect(() => assertAllowedStreamUrl(u)).toThrow(ForbiddenRequestError);
    }
  });
});

describe('AlpacaHttp guard', () => {
  function client(tradingUrl?: string) {
    const calls: Array<{ url: string; init: RequestInitLike }> = [];
    const fetch: FetchLike = async (url, init) => {
      calls.push({ url, init });
      return jsonResponse({ ok: true });
    };
    const clock = new FakeClock();
    const http = new AlpacaHttp({
      keyId: 'test-key',
      secretKey: 'test-secret',
      fetch,
      clock,
      bucket: new TokenBucket({ clock }),
      ...(tradingUrl ? { tradingUrl } : {}),
    });
    return { http, calls };
  }

  it('refuses before any network I/O', async () => {
    const { http, calls } = client();
    for (const url of REFUSED) await expect(http.get(url)).rejects.toThrow(ForbiddenRequestError);
    await expect(http.trading('/v2/orders' as '/v2/clock')).rejects.toThrow(ForbiddenRequestError);
    await expect(http.data('/v2/account')).rejects.toThrow(ForbiddenRequestError);
    expect(calls).toHaveLength(0);
  });

  it('cannot be pointed at another host through the environment', async () => {
    const { http, calls } = client('https://api.alpaca.markets');
    await expect(http.trading('/v2/clock')).rejects.toThrow(ForbiddenRequestError);
    expect(calls).toHaveLength(0);
  });

  it('sends allowed requests as GET without following redirects', async () => {
    const { http, calls } = client();
    await http.trading('/v2/clock');
    await http.data('/v2/stocks/SPY/trades', { feed: 'sip', start: '2025-04-09', page_token: undefined });
    expect(calls.map((c) => c.url)).toEqual([
      'https://paper-api.alpaca.markets/v2/clock',
      'https://data.alpaca.markets/v2/stocks/SPY/trades?feed=sip&start=2025-04-09',
    ]);
    for (const c of calls) {
      expect(c.init.method).toBe('GET');
      expect(c.init.redirect).toBe('error');
      expect(Object.keys(c.init.headers)).toEqual(
        expect.arrayContaining(['APCA-API-KEY-ID', 'APCA-API-SECRET-KEY']),
      );
    }
  });
});
