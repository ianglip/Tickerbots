/**
 * Volume scaling for IEX-only frames. IEX prints are a few percent of the
 * consolidated tape, so an IEX frame carries vs (Q16) with
 *   consolidated volume ~= v * vs / 65536.
 * The prior S(symbol, 30-minute bucket) is the median over backfilled days of
 * SIP volume / IEX-venue volume, else the same day's ratio. Pure (no node:).
 */
import { Q16_ONE } from '@tb/engine';
import { classifyTrade } from './conditions.ts';
import type { Trade } from './frames.ts';
import { type SessionInfo, TICK_US } from './session.ts';

/** 30 minutes of 5-second ticks. */
export const VOLSCALE_BUCKET_TICKS = 360;
/** Fallback when no backfill exists yet: IEX ~2.5% of consolidated volume. */
export const DEFAULT_IEX_VS_Q16 = 40 * Q16_ONE;
export const IEX_VENUE = 'V';

export interface VolBuckets {
  /** Consolidated volume-eligible shares per bucket. */
  sip: number[];
  /** IEX-venue (x = 'V') volume-eligible shares per bucket. */
  iex: number[];
}

export interface VolStatsDay {
  date: string;
  sessionTicks: number;
  symbols: Record<string, VolBuckets>;
}

export function bucketCount(sessionTicks: number): number {
  return Math.ceil(sessionTicks / VOLSCALE_BUCKET_TICKS);
}

export function bucketOfTick(tick: number): number {
  return Math.floor(tick / VOLSCALE_BUCKET_TICKS);
}

/** Accumulates per-bucket SIP and IEX-venue volume from consolidated trades. */
export class VolumeAccumulator {
  readonly buckets: VolBuckets;
  private readonly openUs: number;
  private readonly ticks: number;

  constructor(session: SessionInfo) {
    const nb = bucketCount(session.sessionTicks);
    this.buckets = { sip: new Array<number>(nb).fill(0), iex: new Array<number>(nb).fill(0) };
    this.openUs = session.openMs * 1_000;
    this.ticks = session.sessionTicks;
  }

  add(tr: Trade): void {
    if (tr.u === 'canceled' || tr.u === 'incorrect') return;
    const tick = Math.floor((tr.t - this.openUs) / TICK_US);
    if (tick < 0 || tick >= this.ticks) return;
    if (!classifyTrade(tr.c, tr.z).vol) return;
    const b = bucketOfTick(tick);
    this.buckets.sip[b]! += tr.s;
    if (tr.x === IEX_VENUE) this.buckets.iex[b]! += tr.s;
  }
}

/** Per-bucket SIP and IEX-venue volume from one day of consolidated trades. */
export function accumulateVolume(trades: Iterable<Trade>, session: SessionInfo): VolBuckets {
  const acc = new VolumeAccumulator(session);
  for (const tr of trades) acc.add(tr);
  return acc.buckets;
}

export function median(xs: readonly number[]): number {
  if (xs.length === 0) return Number.NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function ratio(b: VolBuckets | undefined, i: number): number | null {
  if (!b) return null;
  const sip = b.sip[i] ?? 0;
  const iex = b.iex[i] ?? 0;
  return iex > 0 && sip > 0 ? sip / iex : null;
}

function dayRatio(b: VolBuckets | undefined): number | null {
  if (!b) return null;
  const sip = b.sip.reduce((a, x) => a + x, 0);
  const iex = b.iex.reduce((a, x) => a + x, 0);
  return iex > 0 && sip > 0 ? sip / iex : null;
}

/**
 * Q16 volume scale per 30-minute bucket for a symbol: median of per-day ratios
 * across `days`, else `sameDay`'s ratio, else the median whole-day ratio, else
 * DEFAULT_IEX_VS_Q16. Bucket b means the same clock time on every day.
 */
export function scaleBuckets(
  symbol: string,
  sessionTicks: number,
  days: readonly VolStatsDay[],
  sameDay?: VolStatsDay,
): number[] {
  const nb = bucketCount(sessionTicks);
  const dayRatios = days.map((d) => dayRatio(d.symbols[symbol])).filter((x): x is number => x !== null);
  const fallback = dayRatios.length > 0 ? median(dayRatios) : (dayRatio(sameDay?.symbols[symbol]) ?? null);
  const out: number[] = [];
  for (let b = 0; b < nb; b++) {
    const rs = days.map((d) => ratio(d.symbols[symbol], b)).filter((x): x is number => x !== null);
    const r = rs.length > 0 ? median(rs) : (ratio(sameDay?.symbols[symbol], b) ?? fallback);
    out.push(r === null ? DEFAULT_IEX_VS_Q16 : Math.max(Q16_ONE, Math.round(r * Q16_ONE)));
  }
  return out;
}

/** Turn bucket scales into the per-tick function FrameBuilder takes. */
export function vsByTick(buckets: readonly number[]): (tick: number) => number {
  const last = buckets.length - 1;
  return (tick) => buckets[Math.min(last, bucketOfTick(tick))] ?? DEFAULT_IEX_VS_Q16;
}
