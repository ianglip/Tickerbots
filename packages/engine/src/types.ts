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
  /** A reduce-only order: it is cut back to the position it would close, and pulled when there is none. */
  reduce?: boolean;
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
  /** A forced close: the unit's equity fell below what its account must keep behind the position. */
  LIQUIDATE: 4,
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
  | { k: 'post'; side: Side; qty: number; off: number; ttl: number; reduce?: boolean }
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

/** Something a unit says on its fund's radio. Teammates hear it from their next decision on. */
export interface RadioWrite {
  ch: number;
  v: number;
}

/** Channels on a fund's news desk and on its radio. */
export const SIGNAL_CHANNELS = 4;
export const RADIO_CHANNELS = 4;

/**
 * One reading from a fund's news desk: what a model made of a news item, and what reading it cost.
 * Models never run inside the engine. Their output arrives as plain recorded data, so a match
 * replays bit for bit whatever produced it.
 */
export interface SignalEvent {
  /** Session tick from which the fund's units can sense it. */
  tick: number;
  /** Channel 0..SIGNAL_CHANNELS-1, or -1 when the item was read and nothing came of it. */
  ch: number;
  /** -100 (very bad for the price) to 100 (very good). */
  score: number;
  /** 0 to 100: how sure the model is. */
  conf: number;
  /** What reading the item cost (units), billed to the fund's first unit. */
  cost?: number;
}

/**
 * How a unit's positions are financed: shares, margin, futures and so on. The engine only knows
 * these numbers. A unit with no account trades the classic way: 1×, no carrying costs, never
 * force-closed.
 */
export interface AccountSpec {
  /** Position cap as a multiple of what the unit is worth, in basis points (10_000 = 1×). */
  leverageBps: number;
  /** Whether the unit may sell shares it does not hold (go short). */
  shorts: boolean;
  /** Charged every tick on the value of a short position, in parts per billion. */
  borrowPpb: number;
  /** Charged every tick on the money borrowed to hold a long position, in parts per billion. */
  financePpb: number;
  /** Forced close when the unit is worth less than this share of its position's value. 0 = never. */
  maintBps: number;
  /** Fee on a forced close, in basis points of the position's value. */
  liqFeeBps: number;
  /** Ticks a unit sits out after a forced close. */
  benchTicks: number;
  /**
   * A perpetual contract: the position pays or is paid the market's funding rate every
   * `rules.fundingEvery` ticks. A long pays a positive rate and a short is paid it.
   */
  perp?: boolean;
  /**
   * Isolated margin: only the money set aside for the position (its cost over the leverage) stands
   * behind it. The forced close comes when that money, less the position's loss, falls under
   * `maintBps` of the position's value, however much else the unit has. Left out, everything the unit
   * is worth stands behind the position (cross margin).
   */
  isolated?: boolean;
}
