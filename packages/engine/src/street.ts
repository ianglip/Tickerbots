/**
 * The Street: a parametric NPC depth ladder pinned to the real reference price.
 *
 * Each side is a ladder of `levels` price points starting at `best` and moving
 * away from R in `step` increments. Depth grows with distance. Shares that
 * players take are tracked as a `deficit` eaten from the best level outward;
 * the deficit decays every tick (resilience), so large or crowded orders pay a
 * temporary impact that fades. There is no permanent impact: R is real.
 */
import { divFloor, mulDiv } from './det/fixed.ts';
import { Q16_ONE, q16mul } from './det/math.ts';
import type { StreetParams } from './params.ts';

export interface StreetSide {
  /** +1 for the ask ladder (prices rise away from R), -1 for the bid ladder. */
  dir: 1 | -1;
  best: number;
  step: number;
  /** Full depth per level before consumption. */
  depth: number[];
  /** Depth still available this tick. */
  avail: number[];
  /** Shares consumed and not yet refilled, eaten from the best level outward. */
  deficit: number;
}

export function newStreetSide(dir: 1 | -1, levels: number): StreetSide {
  return {
    dir,
    best: 0,
    step: 100,
    depth: new Array(levels).fill(0),
    avail: new Array(levels).fill(0),
    deficit: 0,
  };
}

/** Re-centre the ladder for a new tick: decay the deficit, set prices and available depth. */
export function recenter(side: StreetSide, best: number, baseDepth: number, p: StreetParams): void {
  side.deficit = q16mul(side.deficit, p.resilienceQ16);
  side.best = best;
  side.step = p.step;
  let eat = side.deficit;
  for (let i = 0; i < side.depth.length; i++) {
    const d = baseDepth + mulDiv(baseDepth, p.slopeQ16 * i, Q16_ONE);
    side.depth[i] = d;
    const take = Math.min(d, eat);
    side.avail[i] = d - take;
    eat -= take;
  }
}

export function streetPx(side: StreetSide, level: number): number {
  return side.best + side.dir * level * side.step;
}

/** Level index for a price, or -1 when the price is not on this ladder. */
export function streetLevel(side: StreetSide, px: number): number {
  const off = (px - side.best) * side.dir;
  if (off < 0) return -1;
  const i = divFloor(off, side.step);
  if (i * side.step !== off || i >= side.depth.length) return -1;
  return i;
}

export function consume(side: StreetSide, level: number, qty: number): void {
  side.avail[level] = side.avail[level]! - qty;
  side.deficit += qty;
}

/** First level with available depth at or after `from`, or -1. */
export function nextLevel(side: StreetSide, from: number): number {
  for (let i = from; i < side.avail.length; i++) if (side.avail[i]! > 0) return i;
  return -1;
}
