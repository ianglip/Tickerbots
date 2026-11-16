/**
 * Tunable rule parameters. Everything balance-relevant lives here as data so the
 * lab can sweep it without code changes. Q16 values: 65536 = 1.0.
 */
import type { UnitClass } from './types.ts';

export interface StreetParams {
  /** Minimum half-spread (units). 50 = half a cent, so a half-cent R quotes 1¢ wide. */
  minHalf: number;
  /** Half-spread multiplier on per-tick volatility, Q16. */
  kSigmaQ16: number;
  /** Depth of the first level as a fraction of the per-tick volume EMA, Q16. */
  depthAlphaQ16: number;
  /** Extra depth per level, Q16 (32768 = each level is 50% deeper than the first). */
  slopeQ16: number;
  /** Number of Street levels per side. */
  levels: number;
  /** Price step between Street levels (units). */
  step: number;
  /** Consumed-depth decay per tick, Q16 (resilience). */
  resilienceQ16: number;
  /** Half-spread widening per consecutive stale tick, Q16. */
  staleWidenQ16: number;
  /** A pit freezes after this many consecutive stale ticks. */
  freezeAfterStale: number;
  /** Minimum first-level depth in shares, so thin feeds still have a book. */
  minDepth: number;
}

export interface RetailParams {
  /** Expected retail shares per tick as parts-per-million of consolidated volume. */
  participationPpm: number;
  /** Bernoulli slots per side per tick (max retail orders per side). */
  slots: number;
  /** Retail never fills beyond R ± this many half-spreads. */
  maxSlipHalves: number;
  /** Share lot multiplier for the size table. */
  lot: number;
}

export interface FeeParams {
  /** Charged per share to the aggressor. */
  takerPerShare: number;
  /** Paid per share to the passive side. Must stay below the taker fee (no rebate loops). */
  rebatePerShare: number;
  /** Charged per share when positions are flattened at the end. */
  flattenPerShare: number;
  /**
   * The same three as a share of the trade's value, in parts per million (100 = 0.01%), on top of the
   * per-share fees. A coin market charges this way. A negative `makerPpm` is a fee the passive side pays.
   */
  takerPpm: number;
  makerPpm: number;
  flattenPpm: number;
}

export interface RulesParams {
  /** Max resting orders per unit per side. */
  maxOrdersPerSide: number;
  /** Orders priced beyond R ± this many half-spreads are rejected. */
  maxOffsetHalves: number;
  /** Exposure caps taper to zero over the final ticks of the window. */
  taperTicks: number;
  /** EMA lengths (ticks). */
  sigmaEmaTicks: number;
  volEmaTicks: number;
  /** Risk charge per tick = (exposure·σ)² / riskDenom, units. */
  riskDenom: number;
  /** Maker quoting obligation: both sides within this many half-spreads of R... */
  obligationHalves: number;
  /** ...on at least this share of ticks (bps). */
  obligationBps: number;
  /** Score penalty per percentage point a maker falls short of the obligation (units; 0 = not enforced). */
  obligationPenaltyPerPt: number;
  /**
   * Ticks between funding payments on perpetual contracts (0 = none). On the last tick of each such
   * stretch every unit on a perpetual account pays or is paid the frame's funding rate on its position.
   */
  fundingEvery: number;
  /**
   * How a position still open at the end of the window is closed. 0: at the closing price, as in a
   * stock's closing auction. 1: at the Street's price on the far side, as a taker would have closed it,
   * for a market that has no close.
   */
  flattenAtTouch: number;
}

export interface ClassStats {
  /** Decides every `cadence` ticks. */
  cadence: number;
  /** Max order size as bps of the unit's position cap. */
  clipBps: number;
  /** Ticks to move between pits (later). */
  switchTicks: number;
}

export interface Params {
  street: StreetParams;
  retail: RetailParams;
  fees: FeeParams;
  rules: RulesParams;
  classes: Record<UnitClass, ClassStats>;
}

export const DEFAULT_PARAMS: Params = {
  street: {
    minHalf: 50,
    kSigmaQ16: 65_536,
    depthAlphaQ16: 16_384,
    slopeQ16: 32_768,
    levels: 24,
    step: 100,
    resilienceQ16: 45_875,
    staleWidenQ16: 16_384,
    freezeAfterStale: 12,
    minDepth: 200,
  },
  retail: {
    participationPpm: 20_000,
    slots: 16,
    maxSlipHalves: 2,
    lot: 100,
  },
  fees: {
    takerPerShare: 30,
    rebatePerShare: 20,
    flattenPerShare: 50,
    takerPpm: 0,
    makerPpm: 0,
    flattenPpm: 0,
  },
  rules: {
    maxOrdersPerSide: 2,
    maxOffsetHalves: 4,
    taperTicks: 120,
    sigmaEmaTicks: 60,
    volEmaTicks: 60,
    riskDenom: 2_000_000_000,
    obligationHalves: 2,
    obligationBps: 7_000,
    obligationPenaltyPerPt: 0,
    fundingEvery: 0,
    flattenAtTouch: 0,
  },
  classes: {
    scalper: { cadence: 1, clipBps: 2_500, switchTicks: 1 },
    maker: { cadence: 1, clipBps: 2_500, switchTicks: 3 },
    executor: { cadence: 3, clipBps: 1_000, switchTicks: 3 },
    strategist: { cadence: 6, clipBps: 5_000, switchTicks: 6 },
  },
};

/** Integer overrides addressed by path, e.g. { "street.kSigmaQ16": 81920 }. */
export type ParamOverrides = Record<string, number>;

/** A deep copy of `base` with overrides applied. Unknown paths throw. */
export function withOverrides(over?: ParamOverrides | null, base: Params = DEFAULT_PARAMS): Params {
  const p = JSON.parse(JSON.stringify(base)) as Params;
  for (const [path, v] of Object.entries(over ?? {})) {
    const parts = path.split('.');
    let node = p as unknown as Record<string, unknown>;
    for (let i = 0; i < parts.length - 1; i++) {
      const next = node[parts[i]!];
      if (next === null || typeof next !== 'object') throw new Error(`unknown param "${path}"`);
      node = next as Record<string, unknown>;
    }
    const key = parts[parts.length - 1]!;
    if (typeof node[key] !== 'number' || !Number.isSafeInteger(v)) throw new Error(`bad param "${path}"`);
    node[key] = v;
  }
  assertNoRebateLoop(p);
  return p;
}

/**
 * What the passive side is paid must stay below what the aggressor is charged, or two bots could pass
 * shares back and forth for money. Each way of charging is held to that, and the two together.
 */
export function assertNoRebateLoop(p: Params): void {
  const f = p.fees;
  const perShare = f.rebatePerShare - f.takerPerShare;
  const ppm = f.makerPpm - f.takerPpm;
  if (perShare > 0 || ppm > 0 || (perShare === 0 && ppm === 0)) {
    throw new Error('the rebate must stay below the taker fee (no rebate loops)');
  }
}
