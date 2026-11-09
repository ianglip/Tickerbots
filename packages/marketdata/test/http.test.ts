import { describe, expect, it } from 'vitest';
import {
  AlpacaHttp,
  AlpacaHttpError,
  type FetchLike,
  type Priority,
  paginate,
  resetAt,
  TokenBucket,
} from '../src/alpaca/http.ts';
import { FakeClock, settle } from '../src/clock.ts';
import { jsonResponse } from './helpers.ts';

const URL_OK = 'https://data.alpaca.markets/v2/stocks/SPY/trades';

describe('TokenBucket', () => {
  it('bursts to capacity, then paces at 190/min', async () => {
    const clock = new FakeClock();
    const bucket = new TokenBucket({ clock });
    const granted: number[] = [];
    for (let i = 0; i < 12; i++) void bucket.acquire().then(() => granted.push(clock.now()));
    await settle();
    expect(granted).toHaveLength(10);
    await clock.advance(315);
    expect(granted).toHaveLength(10);
    await clock.advance(1);
    expect(granted).toHaveLength(11);
    await clock.advance(316);
    expect(granted).toHaveLength(12);
  });

  it('never grants more than 200 in any 60 s window', async () => {
    const clock = new FakeClock();
    const bucket = new TokenBucket({ clock });
    const granted: number[] = [];
    for (let i = 0; i < 600; i++) void bucket.acquire().then(() => granted.push(clock.now()));
    await clock.advance(180_000);
    expect(granted.length).toBeGreaterThan(560);
    for (let i = 0; i < granted.length; i++) {
      let j = i;
      while (j < granted.length && granted[j]! < granted[i]! + 60_000) j++;
      expect(j - i).toBeLessThanOrEqual(200);
    }
  });

  it('serves live before finalize before backfill', async () => {
    const clock = new FakeClock();
    const bucket = new TokenBucket({ clock, capacity: 1, ratePerMin: 60 });
    await bucket.acquire('backfill'); // drain the only token
    const order: string[] = [];
    const ask = (p: Priority, tag: string) => void bucket.acquire(p).then(() => order.push(tag));
    ask('backfill', 'b1');
    ask('backfill', 'b2');
    ask('finalize', 'f1');
    ask('live', 'l1');
    ask('backfill', 'b3');
    ask('live', 'l2');
    await clock.advance(10_000);
    expect(order).toEqual(['l1', 'l2', 'f1', 'b1', 'b2', 'b3']);
  });

  it('blocks every class until the rate-limit reset', async () => {
    const clock = new FakeClock();
    const bucket = new TokenBucket({ clock });
    bucket.blockUntil(clock.now() + 5_000);
    let at = 0;
    void bucket.acquire('live').then(() => {
      at = clock.now();
    });
    await clock.advance(4_999);
    expect(at).toBe(0);
    await clock.advance(1);
    expect(at).toBe(clock.now());
  });
});

describe('resetAt', () => {
  it('reads epoch seconds, with fallbacks for missing or past values', () => {
    const now = 1_700_000_000_000;
    expect(resetAt(String(now / 1000 + 7), now)).toBe(now + 7_250);
    expect(resetAt(null, now)).toBe(now + 30_000);
    expect(resetAt('garbage', now)).toBe(now + 30_000);
    expect(resetAt(String(now / 1000 - 100), now)).toBe(now + 1_000);
  });
});

function setup(responses: Array<() => ReturnType<FetchLike> | ReturnType<typeof jsonResponse>>) {
  const clock = new FakeClock();
  let calls = 0;
  const fetch: FetchLike = async () => {
    const r = responses[Math.min(calls++, responses.length - 1)]!;
    return r();
  };
  const http = new AlpacaHttp({
    keyId: 'k',
    secretKey: 's',
    fetch,
    clock,
    random: () => 0.5,
    bucket: new TokenBucket({ clock, capacity: 100 }),
  });
  return { http, clock, calls: () => calls };
}

describe('AlpacaHttp retries', () => {
  it('waits until X-RateLimit-Reset after a 429, then succeeds', async () => {
    const clock0 = new FakeClock();
    const reset = String(Math.floor(clock0.now() / 1000) + 5);
    const { http, clock, calls } = setup([
      () => jsonResponse({ message: 'too many requests' }, 429, { 'X-RateLimit-Reset': reset }),
      () => jsonResponse({ trades: [] }),
    ]);
    const t0 = clock.now();
    let done = false;
    const p = http.get<{ trades: unknown[] }>(URL_OK).then((r) => {
      done = true;
      return r;
    });
    await clock.advance(4_000);
    expect(done).toBe(false);
    expect(calls()).toBe(1);
    await clock.advance(2_000);
    await expect(p).resolves.toEqual({ trades: [] });
    expect(calls()).toBe(2);
    expect(http.stats.rateLimited).toBe(1);
    expect(clock.now() - t0).toBeGreaterThanOrEqual(5_000);
  });

  it('retries 5xx and network errors with backoff', async () => {
    const { http, clock, calls } = setup([
      () => jsonResponse('bad gateway', 502),
      () => Promise.reject(new TypeError('fetch failed')),
      () => jsonResponse({ ok: 1 }),
    ]);
    const p = http.get(URL_OK);
    await clock.advance(749);
    expect(calls()).toBe(1);
    await clock.advance(1); // backoff(1) = 1000 * (0.5 + 0.5 * 0.5) = 750 ms
    expect(calls()).toBe(2);
    await clock.advance(1_500); // backoff(2) = 2000 * 0.75
    await expect(p).resolves.toEqual({ ok: 1 });
    expect(calls()).toBe(3);
    expect(http.stats.retries).toBe(2);
  });

  it('gives up after maxRetries', async () => {
    const { http, clock } = setup([() => jsonResponse('down', 503)]);
    const p = http.get(URL_OK);
    const settled = p.catch((e: unknown) => e);
    await clock.advance(120_000);
    const err = await settled;
    expect(err).toBeInstanceOf(AlpacaHttpError);
    expect((err as AlpacaHttpError).status).toBe(503);
  });

  it('does not retry other 4xx', async () => {
    const { http, calls } = setup([() => jsonResponse({ message: 'forbidden' }, 403)]);
    await expect(http.get(URL_OK)).rejects.toThrow(/403/);
    expect(calls()).toBe(1);
  });
});

describe('paginate', () => {
  it('follows next_page_token and can resume from a token', async () => {
    const pages: Record<string, { items: number[]; next: string | null }> = {
      start: { items: [1, 2], next: 'b' },
      b: { items: [3, 4], next: 'c' },
      c: { items: [5], next: null },
    };
    const fetchPage = async (token: string | null) => pages[token ?? 'start']!;
    const all: number[] = [];
    for await (const p of paginate(fetchPage)) all.push(...p.items);
    expect(all).toEqual([1, 2, 3, 4, 5]);
    const resumed: number[] = [];
    for await (const p of paginate(fetchPage, 'b')) resumed.push(...p.items);
    expect(resumed).toEqual([3, 4, 5]);
  });

  it('refuses a token that does not advance', async () => {
    const gen = paginate(async () => ({ items: [1], next: 'same' }), 'same');
    await expect(
      (async () => {
        for await (const _ of gen) {
          // consume
        }
      })(),
    ).rejects.toThrow(/did not advance/);
  });
});
