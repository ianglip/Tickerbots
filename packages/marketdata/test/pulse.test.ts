import { describe, expect, it } from 'vitest';
import type { Quote, Trade } from '../src/frames.ts';
import { PulseRing, PulseTracker } from '../src/pulse.ts';

const SEC = 1_700_000_000;
const us = (sec: number, ms = 0) => (sec * 1_000 + ms) * 1_000;

function trade(t: number, p: number, s = 100, c: string[] = ['@']): Trade {
  return { t, ns: 0, x: 'V', p, s, c, i: t, z: 'B' };
}

function quote(t: number, bp: number, ap: number, bs = 1, as = 1): Quote {
  return { t, ns: 0, bx: 'V', bp, bs, ax: 'V', ap, as, c: ['R'], z: 'B' };
}

describe('PulseTracker', () => {
  it('releases one pulse per second with last, quote and activity, carrying prices through quiet seconds', () => {
    const p = new PulseTracker(['SPY', 'AAPL']);
    expect(p.release(SEC * 1_000)).toEqual([]);
    p.addQuote('SPY', quote(us(SEC, 100), 5_000_000, 5_000_100));
    p.addTrade('SPY', trade(us(SEC, 200), 5_000_050, 300));
    p.addTrade('SPY', trade(us(SEC, 900), 5_000_100, 50, ['@', 'I']));
    p.addTrade('AAPL', trade(us(SEC + 1, 10), 2_300_000));
    const out = p.release((SEC + 2) * 1_000 + 400);
    expect(out.map((x) => x.sec)).toEqual([SEC, SEC + 1]);
    expect(out[0]!.rows[0]).toEqual({
      sym: 'SPY',
      last: 5_000_100,
      bid: 5_000_000,
      ask: 5_000_100,
      vol: 350,
      trades: 2,
      quotes: 1,
    });
    expect(out[0]!.rows[1]).toMatchObject({ sym: 'AAPL', last: 0, vol: 0 });
    expect(out[1]!.rows[0]).toMatchObject({ sym: 'SPY', last: 5_000_100, bid: 5_000_000, vol: 0, trades: 0 });
    expect(out[1]!.rows[1]).toMatchObject({ sym: 'AAPL', last: 2_300_000, vol: 100, trades: 1 });
  });

  it('buckets by exchange time, keeps the latest print, and folds late messages into the open second', () => {
    const p = new PulseTracker(['SPY']);
    p.release(SEC * 1_000);
    // Out of order within a second: the later exchange time wins.
    p.addTrade('SPY', trade(us(SEC, 800), 5_000_200));
    p.addTrade('SPY', trade(us(SEC, 300), 5_000_100));
    // A print for the next second arrives before this one is released.
    p.addTrade('SPY', trade(us(SEC + 1, 50), 5_000_300));
    const [first] = p.release((SEC + 1) * 1_000);
    expect(first).toMatchObject({ sec: SEC, rows: [{ last: 5_000_200, trades: 2 }] });
    // A straggler for an already released second counts in the oldest open one,
    // but cannot override a newer print's price.
    p.addTrade('SPY', trade(us(SEC, 999), 5_000_150));
    const [second] = p.release((SEC + 2) * 1_000);
    expect(second).toMatchObject({ sec: SEC + 1, rows: [{ last: 5_000_300, trades: 2 }] });
  });

  it('ignores corrections, unknown symbols and non-price prints for last', () => {
    const p = new PulseTracker(['SPY']);
    p.release(SEC * 1_000);
    p.addTrade('SPY', { ...trade(us(SEC, 1), 5_000_000), u: 'canceled' });
    p.addTrade('QQQ', trade(us(SEC, 2), 4_000_000));
    // 'M' = market center official close: no last-sale update and no volume.
    p.addTrade('SPY', trade(us(SEC, 3), 6_000_000, 100, ['M']));
    const [x] = p.release((SEC + 1) * 1_000);
    expect(x!.rows).toEqual([{ sym: 'SPY', last: 0, bid: 0, ask: 0, vol: 0, trades: 0, quotes: 0 }]);
  });

  it('seeds prices from messages before the first release without emitting them', () => {
    const p = new PulseTracker(['SPY']);
    p.addQuote('SPY', quote(us(SEC - 3), 5_000_000, 0, 1, 0));
    expect(p.release(SEC * 1_000)).toEqual([]);
    const [x] = p.release((SEC + 1) * 1_000);
    expect(x!.rows[0]).toMatchObject({ bid: 5_000_000, ask: 0, quotes: 0 });
  });
});

describe('PulseRing', () => {
  it('keeps only the most recent pulses', () => {
    const r = new PulseRing(3);
    for (let i = 0; i < 5; i++) r.push({ sec: i, rows: [] });
    expect(r.all().map((p) => p.sec)).toEqual([2, 3, 4]);
  });
});
