import { type FrameSeries, sliceSeries, synthSeries } from '@tb/engine';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decodeSeries, encodeSeries, encodeSeriesRaw, seriesDigest } from '../src/archive.ts';
import type { Quote, Trade } from '../src/frames.ts';
import { decodeQuotes, decodeTrades, encodeQuotes, encodeTrades } from '../src/rawcodec.ts';

function expectSameSeries(a: FrameSeries, b: FrameSeries): void {
  expect({ ...b, cols: undefined }).toEqual({ ...a, cols: undefined });
  expect(b.cols).toHaveLength(a.cols.length);
  a.cols.forEach((col, j) => {
    for (const key of Object.keys(col) as Array<keyof typeof col>) {
      // The optional columns (a perpetual's funding, forced closes) are only on synthetic coin days.
      const want = col[key];
      const got = b.cols[j]![key];
      if (!want || !got) throw new Error(`${a.symbols[j]}.${key} is missing`);
      expect(Array.from(got), `${a.symbols[j]}.${key}`).toEqual(Array.from(want));
      expect(got.constructor).toBe(want.constructor);
    }
  });
}

const SYMBOLS = [
  { symbol: 'SPY', price: 5_500_000, volumePerTick: 40_000, sigmaPpm: 300 },
  { symbol: 'TSLA', price: 2_500_000, volumePerTick: 15_000, sigmaPpm: 900 },
  { symbol: 'XOM', price: 1_100_000, volumePerTick: 6_000, sigmaPpm: 250 },
];

describe('TBF1 frame archive', () => {
  it('round-trips any window of a synthetic session', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2 ** 31 - 1 }),
        fc.integer({ min: 1, max: 3 }),
        fc.integer({ min: 1, max: 600 }),
        fc.nat(),
        fc.nat(),
        (seed, nsym, ticks, a, b) => {
          const s = synthSeries({ seed, symbols: SYMBOLS.slice(0, nsym), ticks, date: '2025-04-09' });
          const from = a % ticks;
          const len = 1 + (b % (ticks - from));
          const w = sliceSeries(s, from, len);
          const back = decodeSeries(encodeSeries(w));
          expectSameSeries(w, back);
          expect(seriesDigest(back)).toBe(seriesDigest(w));
        },
      ),
      { numRuns: 150 },
    );
  });

  it('round-trips flags, unknown quotes, halts and extreme values', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 200 }), fc.integer({ min: 0, max: 1_000_000 }), (ticks, seed) => {
        const s = synthSeries({ seed, symbols: SYMBOLS.slice(0, 2), ticks, date: '2026-11-27' });
        const c = s.cols[1]!;
        for (let i = 0; i < ticks; i++) {
          c.flags[i] = (seed + i * 7) % 16;
          if ((seed + i) % 3 === 0) {
            c.bid[i] = 0;
            c.ask[i] = 0;
          }
        }
        c.v[0] = 2 ** 40;
        c.vs[0] = 40 * 65_536;
        const series: FrameSeries = { ...s, source: 'live', tick0: 7, sessionTicks: 2_520 };
        expectSameSeries(series, decodeSeries(encodeSeries(series)));
      }),
      { numRuns: 50 },
    );
  });

  it('is deterministic, compact and gzip-optional on read', () => {
    const s = synthSeries({ seed: 9, symbols: SYMBOLS });
    const a = encodeSeries(s);
    const b = encodeSeries(s);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    expect(a.length).toBeLessThan(s.ticks * s.symbols.length * 12);
    expectSameSeries(s, decodeSeries(encodeSeriesRaw(s)));
  });

  it('rejects non-integers, bad magic and truncation', () => {
    const s = synthSeries({ seed: 1, symbols: SYMBOLS.slice(0, 1), ticks: 10 });
    const bad = sliceSeries(s, 0, 10);
    bad.cols[0]!.r[3] = 100.5;
    expect(() => encodeSeries(bad)).toThrow();
    const raw = encodeSeriesRaw(s);
    const wrong = raw.slice();
    wrong[0] = 0x58;
    expect(() => decodeSeries(wrong)).toThrow(/magic/);
    expect(() => decodeSeries(raw.slice(0, raw.length - 3))).toThrow();
  });
});

describe('TB1 raw parts', () => {
  const tradeArb = fc.record({
    dt: fc.integer({ min: 0, max: 5_000_000 }),
    ns: fc.integer({ min: 0, max: 999 }),
    x: fc.constantFrom('V', 'Q', 'N', 'P', 'D'),
    p: fc.integer({ min: 1, max: 100_000_000 }),
    s: fc.integer({ min: 0, max: 5_000_000 }),
    c: fc.constantFrom(['@'], ['@', 'F'], [' ', 'T', 'I'], ['@', 'F', 'I'], []),
    i: fc.integer({ min: 0, max: 2 ** 52 - 1 }),
    z: fc.constantFrom('A', 'B', 'C'),
    u: fc.constantFrom(undefined, 'canceled', 'corrected'),
  });

  it('round-trips trades losslessly (nanoseconds included)', () => {
    fc.assert(
      fc.property(fc.array(tradeArb, { maxLength: 300 }), (rows) => {
        let t = Date.UTC(2025, 3, 9, 13, 30) * 1_000;
        const trades: Trade[] = rows.map((r) => {
          t += r.dt;
          const tr: Trade = { t, ns: r.ns, x: r.x, p: r.p, s: r.s, c: r.c, i: r.i, z: r.z };
          if (r.u) tr.u = r.u;
          return tr;
        });
        const back = decodeTrades(encodeTrades({ symbol: 'SPY', feed: 'sip' }, trades));
        expect(back.meta).toEqual({ symbol: 'SPY', feed: 'sip' });
        expect(back.trades.map((x) => ({ ...x, c: [...x.c] }))).toEqual(trades);
      }),
      { numRuns: 100 },
    );
  });

  it('round-trips quotes', () => {
    const t0 = Date.UTC(2025, 3, 9, 13, 30) * 1_000;
    const quotes: Quote[] = Array.from({ length: 50 }, (_, k) => ({
      t: t0 + k * 1_234,
      ns: k % 1_000,
      bx: 'V',
      bp: k % 7 === 0 ? 0 : 5_500_000 + k,
      bs: k,
      ax: k % 2 ? 'V' : 'Q',
      ap: 5_500_100 + k,
      as: 3,
      c: k % 5 ? ['R'] : [],
      z: 'B',
    }));
    const back = decodeQuotes(encodeQuotes({ symbol: 'SPY', feed: 'iex' }, quotes));
    expect(back.quotes.map((q) => ({ ...q, c: [...q.c] }))).toEqual(quotes);
    expect(decodeTrades(encodeTrades({ symbol: 'X', feed: 'sip' }, [])).trades).toEqual([]);
    expect(() => decodeTrades(encodeQuotes({ symbol: 'SPY', feed: 'iex' }, quotes))).toThrow(/magic/);
  });
});
