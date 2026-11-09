/**
 * Fixed-point money and price units.
 *
 * Every price and cash amount in the engine is an integer number of
 * 1/10,000 dollars ("units"), so $1 = 10_000 units and one cent = 100 units.
 * Share counts are plain integers. All arithmetic stays inside the safe-integer
 * range, which keeps results bit-identical across JS engines.
 */

export const UNITS_PER_DOLLAR = 10_000;
export const CENT = 100;

const MAX_SAFE = Number.MAX_SAFE_INTEGER;

export class DetError extends Error {
  override name = 'DetError';
}

export function assertSafe(n: number, what: string): number {
  if (!Number.isSafeInteger(n)) throw new DetError(`${what} is not a safe integer: ${n}`);
  return n;
}

/** floor(n / d) for safe integers, exact (never off by one from float rounding). */
export function divFloor(n: number, d: number): number {
  if (d === 0) throw new DetError('division by zero');
  const an = n < 0 ? -n : n;
  const ad = d < 0 ? -d : d;
  if (an > MAX_SAFE - 2 * ad) {
    // Near 2^53 the correction product q*d may not be exact; take the slow exact path.
    if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d)) throw new DetError(`divFloor(${n}, ${d})`);
    const bn = BigInt(n);
    const bd = BigInt(d);
    let bq = bn / bd;
    if (bn % bd !== 0n && bn < 0n !== bd < 0n) bq -= 1n;
    return Number(bq);
  }
  let q = Math.floor(n / d);
  // Correct the at-most-one-step error the float quotient can introduce.
  const r = n - q * d;
  if (d > 0) {
    if (r < 0) q -= 1;
    else if (r >= d) q += 1;
  } else if (r > 0) q -= 1;
  else if (r <= d) q += 1;
  return q;
}

/** Round-half-up division: the nearest integer to n / d, ties toward +infinity. */
export function divRound(n: number, d: number): number {
  if (d < 0) {
    n = -n;
    d = -d;
  }
  return divFloor(2 * n + d, 2 * d);
}

/** floor(a * b / c) with an exact intermediate product. Throws if a * b is not a safe integer. */
export function mulDiv(a: number, b: number, c: number): number {
  const p = a * b;
  if (p > MAX_SAFE || p < -MAX_SAFE) throw new DetError(`mulDiv overflow: ${a} * ${b}`);
  return divFloor(p, c);
}

/** Round-half-up of a * b / c with an exact intermediate product. */
export function mulDivRound(a: number, b: number, c: number): number {
  const p = a * b;
  if (p > MAX_SAFE || p < -MAX_SAFE) throw new DetError(`mulDivRound overflow: ${a} * ${b}`);
  return divRound(p, c);
}

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : Math.min(x, hi);
}

/**
 * Parse a decimal string ("123.45", "-0.0001") into units exactly,
 * without going through floating point.
 */
export function parseUnits(s: string): number {
  const m = /^(-?)(\d+)(?:\.(\d{1,4}))?$/.exec(s.trim());
  if (!m) throw new DetError(`not a decimal with <= 4 places: "${s}"`);
  const whole = Number(m[2]);
  const frac = Number((m[3] ?? '').padEnd(4, '0'));
  const v = whole * UNITS_PER_DOLLAR + frac;
  assertSafe(v, 'parsed units');
  return m[1] === '-' ? -v : v;
}

/** Format units as a fixed decimal string, e.g. 1234567 -> "123.4567". */
export function formatUnits(u: number, places = 4): string {
  const neg = u < 0;
  const a = neg ? -u : u;
  const whole = divFloor(a, UNITS_PER_DOLLAR);
  const frac = String(a - whole * UNITS_PER_DOLLAR)
    .padStart(4, '0')
    .slice(0, places);
  return `${neg ? '-' : ''}${whole}${places > 0 ? `.${frac}` : ''}`;
}

/** Round a price in units to the nearest cent grid point, toward -inf (bids) or +inf (asks). */
export function toCentFloor(u: number): number {
  return divFloor(u, CENT) * CENT;
}

export function toCentCeil(u: number): number {
  return -divFloor(-u, CENT) * CENT;
}
