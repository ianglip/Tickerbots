/**
 * Deterministic integer math helpers. Engine code must not use Math.sqrt,
 * Math.exp, Math.log, Math.pow or `**`: their results are implementation-
 * approximated by the JS spec and can differ between engines. Everything here
 * either avoids them or corrects their output to an exact integer result.
 */
import { DetError, divFloor } from './fixed.ts';

/** Exact floor(sqrt(n)) for a non-negative safe integer. */
export function isqrt(n: number): number {
  if (n < 0 || !Number.isSafeInteger(n)) throw new DetError(`isqrt of ${n}`);
  if (n < 2) return n;
  // The float sqrt is only a starting guess; the loops make the result exact.
  let r = Math.floor(Math.sqrt(n));
  while (r * r > n) r -= 1;
  while ((r + 1) * (r + 1) <= n) r += 1;
  return r;
}

/** Q16 fixed point: 65536 = 1.0. */
export const Q16_ONE = 65_536;

/** floor(x * q / 65536) for a Q16 factor q in [0, 65536]. */
export function q16mul(x: number, q: number): number {
  return divFloor(x * q, Q16_ONE);
}

/** Q16 factor for a ratio num/den, rounded down. */
export function q16(num: number, den: number): number {
  return divFloor(num * Q16_ONE, den);
}

/**
 * One EMA step with smoothing alpha = 2 / (n + 1), kept rational:
 * ema + (x - ema) * 2 / (n + 1), floored. Inputs are integers.
 */
export function emaStep(ema: number, x: number, n: number): number {
  return ema + divFloor((x - ema) * 2, n + 1);
}

export function iabs(x: number): number {
  return x < 0 ? -x : x;
}

export function isign(x: number): number {
  return x > 0 ? 1 : x < 0 ? -1 : 0;
}

export function imin(a: number, b: number): number {
  return Math.min(a, b);
}

export function imax(a: number, b: number): number {
  return Math.max(a, b);
}

/** Stable comparator for numeric sorts (engine code must always pass a comparator). */
export function byNumber(a: number, b: number): number {
  return a - b;
}
