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

/** A mean with its standard error, their ratio, and the degrees of freedom the error rests on. */
export interface Effect {
  mean: number;
  se: number;
  t: number;
  df: number;
}

/** The mean of independent draws (one a day, say) with its error. */
export function effect(xs: readonly number[]): Effect {
  const err = se(xs);
  const m = mean(xs);
  return { mean: m, se: err, t: err > 0 ? m / err : 0, df: Math.max(0, xs.length - 1) };
}

/**
 * The mean of observations that come in clusters (calls on one day), from each cluster's sum and
 * count. A cluster counts as one draw, so observations that move together inside it do not pass for
 * independent ones: this is the cluster-robust error of a ratio, with the usual small-sample factor.
 * Empty clusters are ignored.
 */
export function clusterMean(sums: readonly number[], counts: readonly number[]): Effect {
  let total = 0;
  let n = 0;
  let g = 0;
  for (let i = 0; i < counts.length; i++) {
    if (counts[i]! <= 0) continue;
    total += sums[i]!;
    n += counts[i]!;
    g += 1;
  }
  if (n === 0) return { mean: Number.NaN, se: 0, t: 0, df: 0 };
  const m = total / n;
  if (g < 2) return { mean: m, se: 0, t: 0, df: 0 };
  let ss = 0;
  for (let i = 0; i < counts.length; i++) {
    if (counts[i]! <= 0) continue;
    const e = sums[i]! - m * counts[i]!;
    ss += e * e;
  }
  const err = Math.sqrt((g / (g - 1)) * ss) / n;
  return { mean: m, se: err, t: err > 0 ? m / err : 0, df: g - 1 };
}

/**
 * What telling up from down was worth, for calls that come in clusters. Each call has a direction s
 * (+1 or -1) and is followed by a move d. The mean of s x d also pays a reader that leans one way
 * while prices drift that way; mean(s x d) - mean(s) x mean(d) takes that out, and is what the same
 * calls beat a shuffle of their own directions by. Per cluster: the sums of s x d, of s and of d, and
 * the count. The error is cluster-robust, by the delta method.
 */
export function clusterSkill(
  sd: readonly number[],
  s: readonly number[],
  d: readonly number[],
  counts: readonly number[],
): Effect {
  let a = 0;
  let b = 0;
  let c = 0;
  let n = 0;
  let g = 0;
  for (let i = 0; i < counts.length; i++) {
    if (counts[i]! <= 0) continue;
    a += sd[i]!;
    b += s[i]!;
    c += d[i]!;
    n += counts[i]!;
    g += 1;
  }
  if (n === 0) return { mean: Number.NaN, se: 0, t: 0, df: 0 };
  const lean = b / n;
  const drift = c / n;
  const m = a / n - lean * drift;
  if (g < 2) return { mean: m, se: 0, t: 0, df: 0 };
  let ss = 0;
  for (let i = 0; i < counts.length; i++) {
    const k = counts[i]!;
    if (k <= 0) continue;
    const e = sd[i]! - (a / n) * k - drift * (s[i]! - lean * k) - lean * (d[i]! - drift * k);
    ss += e * e;
  }
  const err = Math.sqrt((g / (g - 1)) * ss) / n;
  return { mean: m, se: err, t: err > 0 ? m / err : 0, df: g - 1 };
}

/** ln Γ(x) for x > 0 (Lanczos). */
function lnGamma(x: number): number {
  const c = [
    76.18009172947146, -86.50532032941678, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2,
    -0.5395239384953e-5,
  ];
  let y = x;
  let ser = 1.000000000190015;
  for (const cj of c) ser += cj / ++y;
  const tmp = x + 5.5;
  return -(tmp - (x + 0.5) * Math.log(tmp)) + Math.log((Math.sqrt(2 * Math.PI) * ser) / x);
}

/** The regularised incomplete beta function I_x(a, b), by its continued fraction. */
function incompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  // The fraction converges fast on one side of the peak; the other side is its mirror image.
  if (x > (a + 1) / (a + b + 2)) return 1 - incompleteBeta(1 - x, b, a);
  const front = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  const tiny = 1e-300;
  let c = 1;
  let d = 1 - ((a + b) * x) / (a + 1);
  d = 1 / (Math.abs(d) < tiny ? tiny : d);
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const even = (m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m));
    d = 1 + even * d;
    d = 1 / (Math.abs(d) < tiny ? tiny : d);
    c = 1 + even / c;
    if (Math.abs(c) < tiny) c = tiny;
    h *= d * c;
    const odd = (-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1));
    d = 1 + odd * d;
    d = 1 / (Math.abs(d) < tiny ? tiny : d);
    c = 1 + odd / c;
    if (Math.abs(c) < tiny) c = tiny;
    const step = d * c;
    h *= step;
    if (Math.abs(step - 1) < 1e-14) break;
  }
  return (front * h) / a;
}

/**
 * The chance that Student's t with `df` degrees of freedom comes out above `t`: how often a mean
 * with no true effect behind it would look at least this good. One-sided. With no degrees of freedom
 * there is nothing to judge by, and the answer is one half.
 */
export function studentTail(t: number, df: number): number {
  if (!(df > 0) || !Number.isFinite(t)) return 0.5;
  const p = 0.5 * incompleteBeta(df / (df + t * t), df / 2, 0.5);
  return t >= 0 ? p : 1 - p;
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
