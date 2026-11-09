/** Core engine types. Prices/cash are integer units (1/10,000 $); quantities are shares. */

export type Side = 1 | -1;
export const BUY: Side = 1;
export const SELL: Side = -1;

export type UnitClass = 'scalper' | 'maker' | 'executor' | 'strategist';

/** Pseudo-participant ids. Real units have ids >= 0. */
export const RETAIL = -1;
export const ARB = -2;
export const STREET = -3;
export const CLOSER = -4;
export const FEE_SINK = -5;

export interface Order {
  id: number;
  unit: number;
  fund: number;
  pit: number;
  side: Side;
  px: number;
  /** Remaining shares. */
  qty: number;
  /** Tick at which the order started resting (age priority). */
  born: number;
  /** Removed during the makers phase of this tick; -1 = good till the end. */
  expires: number;
}

export const FillKind = {
  /** A taker (bot or retail) hit resting liquidity. */
  TAKE: 0,
  /** The arb swept a quote that was through the Street. */
  SWEEP: 1,
  /** Two new posts crossed in the mini single-price cross. */
  CROSS: 2,
  /** End-of-session flatten at the closing reference price. */
  FLATTEN: 3,
} as const;

export interface Fill {
  tick: number;
  pit: number;
  /** Aggressor: unit id, RETAIL, ARB or CLOSER. */
  taker: number;
  /** Passive side: unit id or STREET. */
  maker: number;
  makerOrder: number;
  /** Aggressor's side. */
  side: Side;
  px: number;
  qty: number;
  kind: number;
  /** Reference price R at the fill, for edge accounting. */
  r: number;
}

/** What a controller (scripted bot or compiled playbook) can ask for in one decision. */
/**
 * take.limitOff: limit price as an offset from R in the taker's favour-giving direction
 *   (buy limit = R + limitOff, sell limit = R − limitOff); negative = only fill better than R.
 * post.off / quote offsets: distance behind R (bid = R − off, ask = R + off).
 */
export type Intent =
  | { k: 'take'; side: Side; qty: number; limitOff: number }
  | { k: 'post'; side: Side; qty: number; off: number; ttl: number }
  | { k: 'quote'; bidOff: number; askOff: number; bidQty: number; askQty: number; ttl: number }
  | { k: 'cancel'; side: Side | 0 }
  | { k: 'close'; pctBps: number; mode: 'take' | 'post' }
  | { k: 'hold' };

export interface MemWrite {
  scope: 'unit' | 'fund';
  slot: number;
  op: 'set' | 'add';
  v: number;
}
