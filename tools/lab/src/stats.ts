/**
 * Small numeric helpers for the lab. Lab code is not engine code: floats are
 * fine here, but every random draw comes from a seeded generator so reruns of
 * the same command produce the same numbers.
 */

/** 32-bit integer hash of a few numbers (murmur3 finaliser over a running mix). */
export function hash32(...xs: number[]): number {
  let h = 0x9e3779b9;
  for (const x of xs) {
    let k = Math.imul(x >>> 0, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, 0x1b873593);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) | 0;
    // Mix in the high bits of numbers above 2^32 too.
    const hi = Math.floor(x / 4_294_967_296) >>> 0;
    if (hi) h ^= Math.imul(hi, 0x85ebca6b);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** 32-bit hash of a string (FNV-1a). */
export function strHash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Seeded uniform generator in [0, 1) (mulberry32). */
export function rng32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Uniform integer in [0, n). */
export function randInt(rand: () => number, n: number): number {
  return Math.min(n - 1, Math.floor(rand() * n));
}

/** Standard normal draw (Box-Muller). */
export function randNormal(rand: () => number): number {
  const u = Math.max(rand(), 1e-12);
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Deterministic Fisher-Yates sample of k distinct items. */
export function sample<T>(rand: () => number, xs: readonly T[], k: number): T[] {
  const a = xs.slice();
  for (let i = 0; i < Math.min(k, a.length); i++) {
    const j = i + randInt(rand, a.length - i);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a.slice(0, Math.min(k, a.length));
}

export function sum(xs: readonly number[]): number {
  let s = 0;
  for (const x of xs) s += x;
  return s;
}

export function mean(xs: readonly number[]): number {
  return xs.length ? sum(xs) / xs.length : Number.NaN;
}

/** Sample variance (n - 1 denominator). */
export function variance(xs: readonly number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  let s = 0;
  for (const x of xs) s += (x - m) * (x - m);
  return s / (xs.length - 1);
}

export function sd(xs: readonly number[]): number {
  return Math.sqrt(variance(xs));
}

/** Standard error of the mean. */
export function se(xs: readonly number[]): number {
  return xs.length > 1 ? sd(xs) / Math.sqrt(xs.length) : 0;
}

/** Linear-interpolated quantile of unsorted data (q in [0, 1]). */
export function quantile(xs: readonly number[], q: number): number {
  if (!xs.length) return Number.NaN;
  const a = xs.slice().sort((x, y) => x - y);
  const pos = (a.length - 1) * Math.min(1, Math.max(0, q));
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return a[lo]! + (a[hi]! - a[lo]!) * (pos - lo);
}

export function median(xs: readonly number[]): number {
  return quantile(xs, 0.5);
}

/** Pearson correlation. */
export function corr(xs: readonly number[], ys: readonly number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return Number.NaN;
  const mx = mean(xs.slice(0, n));
  const my = mean(ys.slice(0, n));
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i]! - mx;
    const dy = ys[i]! - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : Number.NaN;
}

/**
 * A share-weighted histogram with fixed-width bins, mergeable across matches
 * and workers (plain arrays, so it survives structured cloning and JSON).
 */
export interface Histogram {
  width: number;
  counts: number[];
  /** Weight beyond the last bin. */
  over: number;
  total: number;
}

export function histogram(width: number, bins: number): Histogram {
  return { width, counts: new Array<number>(bins).fill(0), over: 0, total: 0 };
}

export function histAdd(h: Histogram, x: number, w = 1): void {
  const i = Math.floor(Math.abs(x) / h.width);
  if (i < h.counts.length) h.counts[i] = h.counts[i]! + w;
  else h.over += w;
  h.total += w;
}

export function histMerge(into: Histogram, from: Histogram): void {
  for (let i = 0; i < into.counts.length; i++) into.counts[i] = into.counts[i]! + (from.counts[i] ?? 0);
  into.over += from.over;
  into.total += from.total;
}

/** Quantile of a histogram, interpolated inside the bin. Infinity if it lies in the overflow. */
export function histQuantile(h: Histogram, q: number): number {
  if (h.total <= 0) return Number.NaN;
  const target = q * h.total;
  let acc = 0;
  for (let i = 0; i < h.counts.length; i++) {
    const c = h.counts[i]!;
    if (acc + c >= target && c > 0) return (i + (target - acc) / c) * h.width;
    acc += c;
  }
  return Number.POSITIVE_INFINITY;
}

/** Round for display. */
export function round(x: number, places = 2): number {
  const f = 10 ** places;
  return Math.round(x * f) / f;
}

/** Format dollars compactly: $1,234 / -$56.7 / $0.42. */
export function usd(x: number): string {
  if (!Number.isFinite(x)) return String(x);
  const a = Math.abs(x);
  const s = a >= 100 ? Math.round(a).toLocaleString('en-US') : a >= 10 ? a.toFixed(1) : a.toFixed(2);
  return `${x < 0 ? '-' : ''}$${s}`;
}

export function pct(x: number, places = 0): string {
  return Number.isFinite(x) ? `${(x * 100).toFixed(places)}%` : String(x);
}
