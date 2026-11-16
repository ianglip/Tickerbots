/**
 * The contract between market data and the engine: columnar 5-second frames.
 *
 * Tick k covers [09:30:00 + 5k s, +5 s) America/New_York. A regular session has
 * 4,680 ticks; a 13:00 early close has 2,520. The engine never reads clocks:
 * everything it knows about time is the tick index.
 */
import { clamp, divFloor, divRound, mulDivRound } from './det/fixed.ts';
import { emaStep, Q16_ONE } from './det/math.ts';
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
  /**
   * A perpetual contract's funding rate in each frame, in parts per million of a position's value for
   * one payment (100 = 0.01%). Above zero, longs pay shorts. Absent for a market with no perpetual.
   */
  fund?: Float64Array;
  /**
   * Shares other traders were made to trade in this frame because their accounts closed them by force:
   * above zero is forced buying (shorts closed), below zero forced selling (longs closed).
   */
  liq?: Float64Array;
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
    ...(c.fund ? { fund: c.fund.slice(a, a + ticks) } : {}),
    ...(c.liq ? { liq: c.liq.slice(a, a + ticks) } : {}),
  });
  return { ...s, tick0: from, ticks, cols: s.cols.map(cut) };
}

export interface SynthEvent {
  at: number;
  movePpm: number;
  sigmaMult?: number;
  ticks?: number;
  ramp?: number;
  /**
   * The move is other traders being closed by force: while it lasts, this share of a normal tick's
   * volume (in percent) is forced selling on a fall, or forced buying on a rise. It tails off over the
   * few ticks after the move.
   */
  forcedPct?: number;
  /** Once the move is over the price gives back `pct` percent of it, evenly over `ticks` ticks. */
  rebound?: { pct: number; ticks: number };
}

/** A perpetual contract's funding rate through a synthetic session, in parts per million a payment. */
export interface SynthFunding {
  /** The rate when nothing else is said. */
  basePpm: number;
  /** Scripted levels of the rate; it moves in a straight line from one to the next. */
  steps?: { at: number; ppm: number }[];
  /**
   * How far the rate leans the way the price has been going: parts per million of rate for each part
   * per million a tick of the recent trend. A rising market fills with longs, who then pay to stay.
   */
  chase?: number;
  /** The rate is held within this either way (default 3,000 = 0.3%). */
  capPpm?: number;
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
  events?: SynthEvent[];
  /** Volume through the session: heavier at the open and the close ('u', the default), or the same all through ('flat'). */
  volume?: 'u' | 'flat';
  /** A perpetual contract trades this market: the series carries its funding rate. */
  funding?: SynthFunding;
}

/** Ticks over which forced closes tail off once the move that caused them is over. */
const FORCED_TAIL = 4;
/** Length, in ticks, of the trend a funding rate leans on. */
const FUNDING_TREND_TICKS = 96;

/** The scripted funding rate at tick `t`: the base, or a straight line between the steps around it. */
function fundingAt(f: SynthFunding, t: number): number {
  const steps = f.steps ?? [];
  let prevAt = 0;
  let prev = f.basePpm;
  for (const st of steps) {
    if (t < st.at) {
      const span = Math.max(1, st.at - prevAt);
      return prev + divFloor((st.ppm - prev) * (t - prevAt), span);
    }
    prevAt = st.at;
    prev = st.ppm;
  }
  return prev;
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
    const forcedAny = (spec.events ?? []).some((ev) => (ev.forcedPct ?? 0) > 0);
    if (spec.funding) col.fund = new Float64Array(ticks);
    if (forcedAny) col.liq = new Float64Array(ticks);
    let r = spec.price;
    let volQ16 = Q16_ONE; // clustering multiplier
    let trend = 0; // recent return per tick, ppm × 16
    for (let t = 0; t < ticks; t++) {
      const w = rng.words(t, s, Stream.TEST, 0);
      // Irwin-Hall(4) approximates a normal: sum of 4 uniforms in [0, 2^16), centred.
      const z = (w[0]! & 0xffff) + (w[0]! >>> 16) + (w[1]! & 0xffff) + (w[1]! >>> 16) - 131_070;
      // z has sd ≈ 37_837; scale to sigma ppm with clustering.
      let sigma = spec.sigmaPpm;
      let scripted = 0;
      let forced = 0;
      for (const ev of spec.events ?? []) {
        const ramp = Math.max(1, ev.ramp ?? 1);
        if (t >= ev.at && t < ev.at + ramp) {
          const per = divFloor(ev.movePpm, ramp);
          scripted += per + (t === ev.at ? ev.movePpm - per * ramp : 0);
        }
        if (t >= ev.at && t < ev.at + (ev.ticks ?? 0)) sigma *= ev.sigmaMult ?? 1;
        const over = ev.at + ramp;
        if (ev.forcedPct && ev.movePpm !== 0 && t >= ev.at && t < over + FORCED_TAIL) {
          const full = divFloor(spec.volumePerTick * ev.forcedPct, 100);
          const size = t < over ? full : divFloor(full, 2 * (t - over + 1));
          forced += ev.movePpm > 0 ? size : -size;
        }
        if (ev.rebound && t >= over && t < over + ev.rebound.ticks) {
          const back = -divFloor(ev.movePpm * ev.rebound.pct, 100);
          const per = divFloor(back, ev.rebound.ticks);
          scripted += per + (t === over ? back - per * ev.rebound.ticks : 0);
        }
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
      // U-shaped intraday volume: heavier at the open and close. A market that never shuts has no such shape.
      const x = divFloor((2 * t - ticks) * 1_000, ticks); // -1000..1000
      const shape = spec.volume === 'flat' ? 1_000 : 600 + divFloor(x * x * 2, 1_000); // 600..2600 (per mille)
      const noise = 500 + (w[3]! % 1_000); // 500..1499 per mille
      // Forced closes are trades too.
      const v = divFloor(divFloor(spec.volumePerTick * shape, 1_000) * noise, 1_000) + Math.abs(forced);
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
      if (col.liq) col.liq[t] = forced;
      if (col.fund && spec.funding) {
        const f = spec.funding;
        trend = emaStep(trend, ppm * 16, FUNDING_TREND_TICKS);
        const cap = f.capPpm ?? 3_000;
        const lean = divFloor(trend * (f.chase ?? 0), 16);
        // Rates are quoted to a tenth of a basis point.
        col.fund[t] = clamp(divRound(fundingAt(f, t) + lean, 10) * 10, -cap, cap);
      }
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
