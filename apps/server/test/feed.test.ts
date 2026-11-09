import { LEVEL_BY_ID } from '@tb/content';
import { emptyColumns, hex32, Match } from '@tb/engine';
import { FakeClock, loadEnv, type MarketDataEnv, type Pulse } from '@tb/marketdata';
import { afterEach, describe, expect, it } from 'vitest';
import { socketFactory, tempDir } from '../../../packages/marketdata/test/helpers.ts';
import { FeedSource, LiveFeed } from '../src/live/feed.ts';
import { LiveLeague, liveConfig } from '../src/live/league.ts';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

describe('live league on the feed (fake Alpaca stream)', () => {
  it('plays sealed frames as they arrive and still re-simulates exactly', async () => {
    const t = tempDir('tb-server-');
    cleanups.push(t.cleanup);
    const env: MarketDataEnv = { ...loadEnv({ vars: {} }), keyId: 'k', secretKey: 's', dataDir: t.dir };
    const clock = new FakeClock(Date.UTC(2026, 0, 2, 14, 30, 0)); // 09:30:00 ET
    const f = socketFactory();
    const feed = await LiveFeed.create({
      env,
      fake: true,
      symbols: ['FAKEPACA'],
      until: '09:32',
      http: null,
      clock,
      socket: f.create,
      lockPath: null,
    });
    expect(feed).not.toBeNull();
    const pulses: Pulse[] = [];
    feed!.onPulse((p) => pulses.push(p));
    const pb = LEVEL_BY_ID.get('L3')!.starter;
    const league = new LiveLeague(new FeedSource(feed!), 'FAKEPACA', pb, 'maker');
    const closed = new Promise<void>((resolve) => league.start(() => resolve()));
    feed!.start();

    f.sockets[0]!.handshake();
    const iso = (ms: number) => new Date(ms).toISOString();
    for (let s = 1; s <= 125; s++) {
      await clock.advance(1_000);
      const ws = f.sockets.at(-1)!;
      const px = 100 + Math.sin(s / 7) / 10;
      ws.emit({
        T: 'q',
        S: 'FAKEPACA',
        bx: 'V',
        bp: px - 0.01,
        bs: 1,
        ax: 'V',
        ap: px + 0.01,
        as: 1,
        c: ['R'],
        t: iso(clock.now() - 40),
        z: 'C',
      });
      if (s % 3 === 0)
        ws.emit({
          T: 't',
          S: 'FAKEPACA',
          i: s,
          x: 'V',
          p: px,
          s: 10,
          c: ['@'],
          t: iso(clock.now() - 30),
          z: 'C',
        });
    }
    await closed;
    await feed!.ended;
    expect(feed!.status).toBe('stopped');

    // One pulse per second, in order, carrying the latest trade and quote.
    expect(pulses.length).toBeGreaterThan(110);
    expect(pulses.map((p) => p.sec)).toEqual(pulses.map((_, k) => pulses[0]!.sec + k));
    expect(feed!.pulses.all()).toHaveLength(pulses.length);
    const traded = pulses.filter((p) => p.rows[0]!.trades > 0);
    expect(traded.length).toBeGreaterThan(30);
    expect(pulses.at(-1)!.rows[0]!.last).toBeGreaterThan(0);
    expect(pulses.at(-1)!.rows[0]!.bid).toBeLessThan(pulses.at(-1)!.rows[0]!.ask);

    expect(league.deltas.length).toBeGreaterThan(20);
    expect(league.deltas.every((d) => d.r > 0)).toBe(true);
    expect(league.deltas.map((d) => d.i)).toEqual(league.deltas.map((_, k) => k));

    // Every scheduled frame arrived, so the session closed (and flattened) normally.
    const rec = league.record();
    expect(rec.frames).toHaveLength(rec.meta.sessionTicks);

    // The recorded inputs re-simulate to the same hash offline.
    const n = rec.meta.sessionTicks;
    const series = {
      date: rec.meta.date,
      source: 'live' as const,
      tick0: 0,
      ticks: n,
      sessionTicks: n,
      symbols: ['FAKEPACA'],
      cols: [emptyColumns(n)],
    };
    for (const fr of rec.frames) {
      const c = series.cols[0]!;
      const b = fr.bars[0]!;
      for (const key of ['r', 'o', 'h', 'l', 'c', 'vwap', 'v', 'n', 'vs', 'bid', 'ask', 'flags'] as const) {
        c[key][fr.k] = b[key];
      }
    }
    const offline = new Match({ ...liveConfig(rec.meta.date, 'FAKEPACA', pb, 'maker'), series }).run();
    expect(hex32(offline.hash)).toBe(rec.hash);
    expect(offline.units.every((u) => u.pos === 0)).toBe(true);
  });
});
