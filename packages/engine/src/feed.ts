/**
 * The contract between market data and the engine: columnar 5-second frames.
 *
 * Tick k covers [09:30:00 + 5k s, +5 s) America/New_York. A regular session has
 * 4,680 ticks; a 13:00 early close has 2,520. The engine never reads clocks:
 * everything it knows about time is the tick index.
 */
import { divFloor, mulDivRound } from './det/fixed.ts';
import { Q16_ONE } from './det/math.ts';
import { Rng, Stream } from './det/rng.ts';

export const TICK_MS = 5_000;
export const REGULAR_TICKS = 4_680;
export const EARLY_CLOSE_TICKS = 2_520;
export const TICKS_PER_MINUTE = 12;

export const BarFlag = {
  /** No fresh data in this frame; r was carried forward. */
  STALE: 1,
  /** Trading halted (LULD pause or regulatory halt) during this frame. */
  HALT: 2,
  /** The frame contains the opening cross. */
  OPEN: 4,
  /** The frame contains the closing cross. */
  CLOSE: 8,
} as const;

export type FrameSource = 'sip' | 'iexsim' | 'live' | 'synth' | 'fake';

/** One symbol's columns. Prices are units (1/10,000 $), volumes are shares. */
export interface SymbolColumns {
  /** Reference price R: the price the virtual exchange is pinned to. */
  r: Float64Array;
  /** Eligible-trade OHLC; equal to r when the frame had no trades. */
  o: Float64Array;
  h: Float64Array;
  l: Float64Array;
  c: Float64Array;
  /** Eligible-trade VWAP; equal to r when the frame had no trades. */
  vwap: Float64Array;
  /** Observed eligible volume in shares (IEX-only feeds see a small slice of the market). */
  v: Float64Array;
  /** Observed trade count. */
  n: Float64Array;
  /** Volume scale, Q16: consolidated volume ≈ v * vs / 65536 (65536 for SIP). */
  vs: Float64Array;
  /** Last quote seen, units; 0 when unknown. */
  bid: Float64Array;
  ask: Float64Array;
  flags: Uint8Array;
}

export interface FrameSeries {
  /** Session date in America/New_York, e.g. "2025-04-09". */
  date: string;
  source: FrameSource;
  /** Tick index of the first frame (0 = the 09:30:00 frame). Windows start later. */
  tick0: number;
  /** Number of frames in this series. */
  ticks: number;
  /** Ticks in the whole session (4,680, or 2,520 on early-close days). */
  sessionTicks: number;
  symbols: string[];
  /** Parallel to `symbols`. */
  cols: SymbolColumns[];
}

export function emptyColumns(ticks: number): SymbolColumns {
  const f = () => new Float64Array(ticks);
  return {
    r: f(),
    o: f(),
    h: f(),
    l: f(),
    c: f(),
    vwap: f(),
    v: f(),
    n: f(),
    vs: f(),
    bid: f(),
    ask: f(),
    flags: new Uint8Array(ticks),
  };
}

/** Consolidated-volume estimate for one frame, in shares. */
export function scaledVolume(cols: SymbolColumns, i: number): number {
  return divFloor(cols.v[i]! * cols.vs[i]!, Q16_ONE);
}

/** A contiguous window [from, from + ticks) of a series, sharing no buffers with it. */
export function sliceSeries(s: FrameSeries, from: number, ticks: number): FrameSeries {
  const a = from - s.tick0;
  if (a < 0 || a + ticks > s.ticks) throw new Error(`window ${from}+${ticks} outside series`);
  const cut = (c: SymbolColumns): SymbolColumns => ({
    r: c.r.slice(a, a + ticks),
    o: c.o.slice(a, a + ticks),
    h: c.h.slice(a, a + ticks),
    l: c.l.slice(a, a + ticks),
    c: c.c.slice(a, a + ticks),
    vwap: c.vwap.slice(a, a + ticks),
    v: c.v.slice(a, a + ticks),
    n: c.n.slice(a, a + ticks),
    vs: c.vs.slice(a, a + ticks),
    bid: c.bid.slice(a, a + ticks),
    ask: c.ask.slice(a, a + ticks),
    flags: c.flags.slice(a, a + ticks),
  });
  return { ...s, tick0: from, ticks, cols: s.cols.map(cut) };
}

export interface SynthSymbol {
  symbol: string;
  /** Starting price in units. */
  price: number;
  /** Mean consolidated shares per 5 s tick. */
  volumePerTick: number;
  /** Per-tick return standard deviation in parts per million (e.g. 400 = 0.04%). */
  sigmaPpm: number;
  /** Deterministic drift per tick in ppm (default 0). */
  driftPpm?: number;
  /**
   * Scripted moves: `movePpm` starting at tick `at`, spread evenly over `ramp` ticks (1 = one jump),
   * then `sigmaMult`× volatility for `ticks` ticks.
   */
  events?: { at: number; movePpm: number; sigmaMult?: number; ticks?: number; ramp?: number }[];
}

/**
 * Deterministic synthetic session for tests, CI and offline development: a
 * random walk with volatility clustering, rare jumps and a U-shaped volume
 * curve. Integer math only, so it is identical in every JS engine.
 */
export function synthSeries(opts: {
  seed: number;
  symbols: SynthSymbol[];
  ticks?: number;
  date?: string;
}): FrameSeries {
  const ticks = opts.ticks ?? REGULAR_TICKS;
  const rng = new Rng(opts.seed, 0, 0x5e57);
  const cols = opts.symbols.map(() => emptyColumns(ticks));
  opts.symbols.forEach((spec, s) => {
    const col = cols[s]!;
    let r = spec.price;
    let volQ16 = Q16_ONE; // clustering multiplier
    for (let t = 0; t < ticks; t++) {
      const w = rng.words(t, s, Stream.TEST, 0);
      // Irwin-Hall(4) approximates a normal: sum of 4 uniforms in [0, 2^16), centred.
      const z = (w[0]! & 0xffff) + (w[0]! >>> 16) + (w[1]! & 0xffff) + (w[1]! >>> 16) - 131_070;
      // z has sd ≈ 37_837; scale to sigma ppm with clustering.
      let sigma = spec.sigmaPpm;
      let scripted = 0;
      for (const ev of spec.events ?? []) {
        const ramp = Math.max(1, ev.ramp ?? 1);
        if (t >= ev.at && t < ev.at + ramp) {
          const per = divFloor(ev.movePpm, ramp);
          scripted += per + (t === ev.at ? ev.movePpm - per * ramp : 0);
        }
        if (t >= ev.at && t < ev.at + (ev.ticks ?? 0)) sigma *= ev.sigmaMult ?? 1;
      }
      let ppm = divFloor(divFloor(z * sigma, 37_837) * volQ16, Q16_ONE);
      if (w[2]! % 4_000 === 0) ppm *= 8; // rare jump
      ppm += (spec.driftPpm ?? 0) + scripted;
      const prev = r;
      r = Math.max(100, r + mulDivRound(r, ppm, 1_000_000));
      r = mulDivRound(r, 1, 50) * 50; // half-cent grid
      // Clustering: decay toward 1.0, kick up after big moves.
      const shock = Math.abs(ppm) > 2 * spec.sigmaPpm ? 9_000 : 0;
      volQ16 = Math.min(4 * Q16_ONE, volQ16 + divFloor((Q16_ONE - volQ16) * 3, 100) + shock);
      // U-shaped intraday volume: heavier at the open and close.
      const x = divFloor((2 * t - ticks) * 1_000, ticks); // -1000..1000
      const shape = 600 + divFloor(x * x * 2, 1_000); // 600..2600 (per mille)
      const noise = 500 + (w[3]! % 1_000); // 500..1499 per mille
      const v = divFloor(divFloor(spec.volumePerTick * shape, 1_000) * noise, 1_000);
      const wiggle = mulDivRound(r, spec.sigmaPpm, 2_000_000);
      col.r[t] = r;
      col.o[t] = prev;
      col.c[t] = r;
      col.h[t] = Math.max(prev, r) + wiggle;
      col.l[t] = Math.min(prev, r) - wiggle;
      col.vwap[t] = mulDivRound(prev + r, 1, 2);
      col.v[t] = v;
      col.n[t] = divFloor(v, 120) + 1;
      col.vs[t] = Q16_ONE;
      col.bid[t] = r - 50;
      col.ask[t] = r + 50;
    }
  });
  return {
    date: opts.date ?? '2000-01-03',
    source: 'synth',
    tick0: 0,
    ticks,
    sessionTicks: ticks,
    symbols: opts.symbols.map((s) => s.symbol),
    cols,
  };
}
