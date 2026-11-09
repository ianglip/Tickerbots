import { BarFlag, EARLY_CLOSE_TICKS, emptyColumns, REGULAR_TICKS } from '@tb/engine';
import { describe, expect, it } from 'vitest';
import { buildSeries, FrameBuilder, type FrameBuilderOptions, rollup1m } from '../src/frames.ts';
import {
  etDate,
  etHHmm,
  formatTimestampUs,
  parseTimestamp,
  sessionFor,
  sessionOpenMs,
  tickIndex,
} from '../src/session.ts';
import { at, quote, trade } from './helpers.ts';

const S = sessionFor('2026-03-09'); // first Monday of daylight time
const T = (sec: number) => at(S.openMs, sec);
const units = (d: number) => Math.round(d * 10_000);

function builder(opts: Partial<FrameBuilderOptions> = {}) {
  return new FrameBuilder({ session: S, symbol: 'TEST', ...opts });
}

function frame(b: FrameBuilder, i: number) {
  const c = b.cols;
  return {
    r: c.r[i],
    o: c.o[i],
    h: c.h[i],
    l: c.l[i],
    c: c.c[i],
    vwap: c.vwap[i],
    v: c.v[i],
    n: c.n[i],
    bid: c.bid[i],
    ask: c.ask[i],
    flags: c.flags[i],
  };
}

describe('session clock', () => {
  it('pins 09:30 ET across daylight-time changes', () => {
    expect(sessionOpenMs('2026-03-06')).toBe(Date.UTC(2026, 2, 6, 14, 30)); // Friday, EST
    expect(sessionOpenMs('2026-03-09')).toBe(Date.UTC(2026, 2, 9, 13, 30)); // Monday, EDT
    expect(sessionOpenMs('2026-10-30')).toBe(Date.UTC(2026, 9, 30, 13, 30)); // Friday, EDT
    expect(sessionOpenMs('2026-11-02')).toBe(Date.UTC(2026, 10, 2, 14, 30)); // Monday, EST
  });

  it('has 4,680 ticks on regular days and 2,520 on 13:00 early closes', () => {
    expect(S.sessionTicks).toBe(REGULAR_TICKS);
    expect(S.early).toBe(false);
    const early = sessionFor('2026-11-27', '09:30', '13:00');
    expect(early.sessionTicks).toBe(EARLY_CLOSE_TICKS);
    expect(early.early).toBe(true);
    expect(early.openMs).toBe(Date.UTC(2026, 10, 27, 14, 30));
    expect(early.closeMs).toBe(Date.UTC(2026, 10, 27, 18, 0));
    expect(() => sessionFor('2026-11-27', '10:00', '16:00')).toThrow(/09:30/);
  });

  it('indexes ticks with the boundary in the later frame', () => {
    expect(tickIndex(S.openMs, S.openMs)).toBe(0);
    expect(tickIndex(S.openMs, S.openMs + 4_999)).toBe(0);
    expect(tickIndex(S.openMs, S.openMs + 5_000)).toBe(1);
    expect(tickIndex(S.openMs, S.openMs - 1)).toBe(-1);
    expect(etDate(S.openMs)).toBe('2026-03-09');
    expect(etHHmm(S.openMs)).toBe('0930');
  });

  it('parses RFC 3339 to the nanosecond', () => {
    const ts = parseTimestamp('2026-03-09T13:30:04.999999999Z');
    expect(ts.us).toBe(S.openMs * 1_000 + 4_999_999);
    expect(ts.ns).toBe(999);
    expect(parseTimestamp('2026-03-09T09:30:00-04:00').us).toBe(S.openMs * 1_000);
    expect(parseTimestamp('2026-03-09T13:30:00.5Z').us).toBe(S.openMs * 1_000 + 500_000);
    expect(formatTimestampUs(ts.us, ts.ns)).toBe('2026-03-09T13:30:04.999999999Z');
    expect(() => parseTimestamp('2026-03-09 13:30:00')).toThrow();
  });
});

describe('FrameBuilder', () => {
  function day(opts: Partial<FrameBuilderOptions> = {}) {
    const b = builder(opts);
    b.addTrade(trade(T(0), 100.0, 100));
    b.addTrade(trade(T(1), 100.1, 200, ['@', 'F']));
    b.addTrade(trade(T(2), 105.0, 1_000, ['@', 'W'])); // average price: volume only
    b.addTrade(trade(T(3), 99.9, 50, ['@', 'I'])); // odd lot
    b.addTrade(trade(T(4.999999), 100.05, 100));
    b.addTrade(trade(T(5), 100.2, 300)); // exactly on the boundary: frame 1
    b.addTrade(trade(T(6), 101.0, 0, ['@', 'M'])); // official close print: nothing
    b.addTrade(trade(T(16), 100.3, 100)); // frame 3; frame 2 is empty
    return b;
  }

  it('filters eligible trades and computes OHLC / VWAP / volume', () => {
    const b = day();
    b.finish();
    // VWAP = (100.00*100 + 100.10*200 + 99.90*50 + 100.05*100) / 450 = 100.0444...
    expect(frame(b, 0)).toEqual({
      r: 1_000_444,
      o: units(100),
      h: units(100.1),
      l: units(99.9),
      c: units(100.05),
      vwap: 1_000_444,
      v: 1_450,
      n: 5,
      bid: 0,
      ask: 0,
      flags: 0,
    });
    expect(frame(b, 1)).toMatchObject({
      r: units(100.2),
      o: units(100.2),
      c: units(100.2),
      v: 300,
      n: 1,
      flags: 0,
    });
  });

  it('carries the last R and flags STALE when a frame has no data', () => {
    const b = day();
    b.finish();
    expect(frame(b, 2)).toMatchObject({ r: units(100.2), o: units(100.2), vwap: units(100.2), v: 0, n: 0 });
    expect(frame(b, 2).flags).toBe(BarFlag.STALE);
    expect(frame(b, 3)).toMatchObject({ r: units(100.3), flags: 0 });
    expect(b.cols.flags[REGULAR_TICKS - 1]).toBe(BarFlag.STALE);
    expect(b.cols.r[REGULAR_TICKS - 1]).toBe(units(100.3));
  });

  it('keeps odd lots out of R behind the option', () => {
    const b = day({ oddLotsSetR: false });
    b.finish();
    // (100.00*100 + 100.10*200 + 100.05*100) / 400 = 100.0625
    expect(frame(b, 0)).toMatchObject({ r: 1_000_625, l: units(100), v: 1_450, n: 5 });
  });

  it('prefers a sane quote mid, falling back to VWAP', () => {
    const b = day();
    b.addQuote(quote(T(0.5), 100.0, 100.02)); // too late: frame 0 is already sealed
    b.finish();
    expect(frame(b, 0).r).toBe(1_000_444);

    const q = builder();
    q.addQuote(quote(T(-30), 99.98, 100.0)); // pre-open quote seeds the state
    q.addTrade(trade(T(1), 100.1, 100));
    q.addQuote(quote(T(2), 100.0, 100.02));
    q.addTrade(trade(T(3), 100.3, 100));
    q.addQuote(quote(T(6), 100.0, 102.0)); // 2% wide: not sane
    q.addTrade(trade(T(7), 100.5, 100));
    q.addQuote(quote(T(11), 0, 100.5)); // one-sided
    q.addQuote(quote(T(16), 100.41, 100.42));
    q.finish();
    expect(frame(q, 0)).toMatchObject({
      r: units(100.01),
      o: units(100.1),
      c: units(100.3),
      vwap: units(100.2),
      bid: units(100),
      ask: units(100.02),
      flags: 0,
    });
    expect(frame(q, 1)).toMatchObject({ r: units(100.5), bid: units(100), ask: units(102), flags: 0 });
    expect(frame(q, 2)).toMatchObject({ r: units(100.5), bid: 0, ask: units(100.5), flags: BarFlag.STALE });
    expect(frame(q, 3)).toMatchObject({ r: 1_004_150, flags: 0 }); // mid 100.415, no trades, not stale

    const t = builder({ rSource: 'trade' });
    t.addQuote(quote(T(0), 100.0, 100.02));
    t.addTrade(trade(T(1), 100.1, 100));
    t.finish();
    expect(frame(t, 0)).toMatchObject({ r: units(100.1), bid: units(100), ask: units(100.02) });
  });

  it('seeds frames before the first data from the pre-open print, else back-fills', () => {
    const seeded = builder();
    seeded.addTrade(trade(T(-60), 99.0, 100, ['@', 'T']));
    seeded.addTrade(trade(T(10.2), 99.5, 100));
    seeded.finish();
    expect(frame(seeded, 0)).toMatchObject({ r: units(99), flags: BarFlag.STALE });
    expect(frame(seeded, 1)).toMatchObject({ r: units(99), flags: BarFlag.STALE });
    expect(frame(seeded, 2)).toMatchObject({ r: units(99.5), flags: 0 });

    const cold = builder();
    cold.addTrade(trade(T(15), 42.0, 10));
    cold.finish();
    for (let i = 0; i < 3; i++)
      expect(frame(cold, i)).toMatchObject({ r: units(42), o: units(42), flags: BarFlag.STALE });
    expect(frame(cold, 3)).toMatchObject({ r: units(42), flags: 0 });
  });

  it('drops canceled prints and events for sealed frames', () => {
    const b = builder();
    b.addTrade(trade(T(1), 100, 100));
    b.addTrade(trade(T(2), 500, 100, ['@'], { u: 'canceled' }));
    b.advanceTo(T(10)); // seals frames 0 and 1
    expect(b.sealed).toBe(2);
    b.addTrade(trade(T(7), 90, 100)); // late
    b.finish();
    expect(frame(b, 0)).toMatchObject({ r: units(100), h: units(100), v: 100 });
    expect(frame(b, 1)).toMatchObject({ r: units(100), v: 0, flags: BarFlag.STALE });
    expect(b.stats).toMatchObject({ canceled: 1, late: 1 });
  });

  it('flags halts from status messages and from a halt list', () => {
    const b = builder({ halts: [{ fromMs: S.openMs + 40_000, toMs: S.openMs + 50_000 }] });
    b.addTrade(trade(T(1), 100, 100));
    b.addStatus({ t: T(12), sc: 'H' }); // UTP halt in frame 2
    b.addStatus({ t: T(21), sc: 'Q' }); // quotation resumption: still halted
    b.addStatus({ t: T(27), sc: 'T' }); // trading resumes in frame 5
    b.finish();
    const halted = Array.from({ length: 12 }, (_, i) => (b.cols.flags[i]! & BarFlag.HALT) !== 0);
    expect(halted).toEqual([false, false, true, true, true, true, false, false, true, true, false, false]);

    const pre = builder();
    pre.addStatus({ t: T(-100), sc: '2' }); // CTA halt before the open
    pre.addStatus({ t: T(7), sc: '3' });
    pre.finish();
    expect([0, 1, 2].map((i) => (pre.cols.flags[i]! & BarFlag.HALT) !== 0)).toEqual([true, true, false]);
  });

  it('flags the listing market opening print, and the closing cross after the bell', () => {
    const b = builder();
    b.addTrade(trade(T(0.2), 100, 500, ['@', 'O'], { x: 'V' })); // IEX opening print: not the listing market
    b.addTrade(trade(T(6), 100, 50_000, ['@', 'O'], { x: 'Q' }));
    b.addTrade(trade(T(23_400 + 0.4), 101, 900_000, ['@', '6'], { x: 'Q' }));
    b.finish();
    expect(b.cols.flags[0]! & BarFlag.OPEN).toBe(0);
    expect(b.cols.flags[1]! & BarFlag.OPEN).toBe(BarFlag.OPEN);
    expect(b.cols.flags[REGULAR_TICKS - 1]! & BarFlag.CLOSE).toBe(BarFlag.CLOSE);
    expect(b.cols.v[REGULAR_TICKS - 1]).toBe(0); // 'flag' does not fold the cross in

    const fold = builder({ closing: 'fold' });
    fold.addTrade(trade(T(23_399), 100, 100));
    fold.addTrade(trade(T(23_400 + 0.4), 101, 900_000, ['@', '6'], { x: 'Q' }));
    fold.addTrade(trade(T(23_401), 120, 100, ['@', 'T'])); // after-hours print: outside
    fold.finish();
    expect(fold.cols.v[REGULAR_TICKS - 1]).toBe(900_100);
    expect(fold.cols.c[REGULAR_TICKS - 1]).toBe(units(101));
    expect(fold.stats.outside).toBe(1);

    const none = builder({ closing: 'none' });
    none.addTrade(trade(T(23_400 + 0.4), 101, 900_000, ['@', '6'], { x: 'Q' }));
    none.finish();
    expect(none.cols.flags[REGULAR_TICKS - 1]! & BarFlag.CLOSE).toBe(0);
  });

  it('builds 2,520 frames on an early close', () => {
    const early = sessionFor('2026-11-27', '09:30', '13:00');
    const b = new FrameBuilder({ session: early });
    b.addTrade(trade(at(early.openMs, 1), 50, 10, ['@'], { z: 'A', x: 'N' }));
    b.addTrade(trade(at(early.openMs, 3 * 3_600 + 30 * 60 - 0.001), 51, 10, ['@'], { z: 'A', x: 'N' }));
    const cols = b.finish();
    expect(cols.r).toHaveLength(EARLY_CLOSE_TICKS);
    expect(cols.r[EARLY_CLOSE_TICKS - 1]).toBe(units(51));
  });

  it('keeps VWAP exact when price x size exceeds 2^53', () => {
    const b = builder();
    b.addTrade(trade(T(1), 600, 2_000_000_000));
    b.addTrade(trade(T(2), 600.0001, 2_000_000_000));
    b.addTrade(trade(T(3), 600.0001, 1));
    b.finish();
    // sum(p*s) = 24,000,002,006,000,001 (not a double) over 4,000,000,001 shares
    // = 6,000,000.50000000012..., so round-half-up gives 6,000,001; float math gives 6,000,000.
    expect(frame(b, 0).vwap).toBe(6_000_001);
    expect(frame(b, 0).r).toBe(6_000_001);
  });

  it('resumes from earlier sealed frames and windows them', () => {
    const a = builder();
    a.addTrade(trade(T(1), 100, 100));
    a.addTrade(trade(T(6), 101, 100));
    a.advanceTo(T(10));
    const saved = a.window(0, 2);
    const b = builder();
    b.resume(saved, 0, 2);
    b.addTrade(trade(T(21), 102, 100)); // frames 2, 3 sealed as an outage
    b.finish();
    expect(Array.from(b.cols.r.slice(0, 5))).toEqual([100, 101, 101, 101, 102].map(units));
    expect(Array.from(b.cols.flags.slice(0, 5))).toEqual([0, 0, BarFlag.STALE, BarFlag.STALE, 0]);
    expect(() => b.window(0, REGULAR_TICKS + 1)).toThrow();
  });
});

describe('buildSeries / rollup1m', () => {
  it('merges trades, quotes and statuses per symbol into a session series', () => {
    const series = buildSeries({
      session: S,
      source: 'sip',
      feeds: [
        {
          symbol: 'AAA',
          trades: [trade(T(1), 10, 5), trade(T(6), 11, 5)],
          quotes: [quote(T(0.5), 9.99, 10.01)],
          statuses: [{ t: T(5.5), sc: 'H' }],
        },
        { symbol: 'BBB', trades: [trade(T(2), 20, 5)], vs: 2 * 65_536 },
      ],
    });
    expect(series).toMatchObject({ date: '2026-03-09', source: 'sip', tick0: 0, ticks: REGULAR_TICKS });
    expect(series.symbols).toEqual(['AAA', 'BBB']);
    expect(series.cols[0]!.r[0]).toBe(units(10));
    expect(series.cols[0]!.flags[1]! & BarFlag.HALT).toBe(BarFlag.HALT);
    expect(series.cols[1]!.vs[0]).toBe(131_072);
    expect(series.cols[0]!.vs[0]).toBe(65_536);
  });

  it('rolls 12 frames into one minute bar from traded frames only', () => {
    const c = emptyColumns(24);
    const set = (i: number, o: number, h: number, l: number, cl: number, v: number, n: number, flags = 0) => {
      c.r[i] = cl;
      c.o[i] = o;
      c.h[i] = h;
      c.l[i] = l;
      c.c[i] = cl;
      c.vwap[i] = cl;
      c.v[i] = v;
      c.n[i] = n;
      c.flags[i] = flags;
    };
    set(0, 100, 105, 99, 104, 10, 2);
    set(1, 104, 104, 104, 104, 0, 0, BarFlag.STALE);
    set(5, 103, 110, 98, 101, 30, 3);
    set(11, 101, 102, 100, 100, 10, 1);
    set(13, 50, 50, 50, 50, 5, 1, BarFlag.STALE); // ineligible-only frame: volume, no OHLC
    const bars = rollup1m(c);
    expect(bars).toHaveLength(2);
    expect(bars[0]).toEqual({
      minute: 0,
      o: 100,
      h: 110,
      l: 98,
      c: 100,
      vwap: 101,
      v: 50,
      n: 6,
      tradedFrames: 3,
    });
    expect(bars[1]).toMatchObject({ minute: 1, o: 0, v: 5, n: 1, tradedFrames: 0 });
    expect(rollup1m(c, { tick0: 6, ticks: 12 }).map((b) => b.minute)).toEqual([0, 1]);
  });
});
