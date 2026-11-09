/**
 * Skill vs luck. A balanced, fully crossed three-way random-effects ANOVA with
 * one observation per cell, y[a][b][c] (strategy × window × seed in the skill
 * experiment; field × window × seed in the rival-sensitivity experiment).
 * Variance components come from the expected mean squares (method of moments),
 * truncated at zero. With one observation per cell the three-way interaction
 * is confounded with pure noise, so `abc` holds both.
 */
import { median, randInt, rng32 } from './stats.ts';

export interface Components {
  a: number;
  b: number;
  c: number;
  ab: number;
  ac: number;
  bc: number;
  /** Three-way interaction plus residual noise. */
  abc: number;
}

export interface Anova3 {
  levels: [number, number, number];
  grandMean: number;
  /** Mean squares and degrees of freedom per term. */
  ms: Components;
  df: Components;
  /** Variance components (≥ 0). */
  var: Components;
  total: number;
}

export function anova3(y: readonly (readonly (readonly number[])[])[]): Anova3 {
  const a = y.length;
  const b = y[0]?.length ?? 0;
  const c = y[0]?.[0]?.length ?? 0;
  if (a < 2 || b < 2 || c < 2) throw new Error(`anova3 needs ≥ 2 levels per factor, got ${a}×${b}×${c}`);
  for (const plane of y) {
    if (plane.length !== b || plane.some((row) => row.length !== c)) throw new Error('anova3: ragged data');
  }
  let g = 0;
  const ma = new Array<number>(a).fill(0);
  const mb = new Array<number>(b).fill(0);
  const mc = new Array<number>(c).fill(0);
  const mab = Array.from({ length: a }, () => new Array<number>(b).fill(0));
  const mac = Array.from({ length: a }, () => new Array<number>(c).fill(0));
  const mbc = Array.from({ length: b }, () => new Array<number>(c).fill(0));
  for (let i = 0; i < a; i++) {
    for (let j = 0; j < b; j++) {
      for (let k = 0; k < c; k++) {
        const v = y[i]![j]![k]!;
        g += v;
        ma[i]! += v;
        mb[j]! += v;
        mc[k]! += v;
        mab[i]![j]! += v;
        mac[i]![k]! += v;
        mbc[j]![k]! += v;
      }
    }
  }
  g /= a * b * c;
  for (let i = 0; i < a; i++) ma[i]! /= b * c;
  for (let j = 0; j < b; j++) mb[j]! /= a * c;
  for (let k = 0; k < c; k++) mc[k]! /= a * b;
  for (let i = 0; i < a; i++) for (let j = 0; j < b; j++) mab[i]![j]! /= c;
  for (let i = 0; i < a; i++) for (let k = 0; k < c; k++) mac[i]![k]! /= b;
  for (let j = 0; j < b; j++) for (let k = 0; k < c; k++) mbc[j]![k]! /= a;

  const ss: Components = { a: 0, b: 0, c: 0, ab: 0, ac: 0, bc: 0, abc: 0 };
  for (let i = 0; i < a; i++) ss.a += (ma[i]! - g) ** 2;
  ss.a *= b * c;
  for (let j = 0; j < b; j++) ss.b += (mb[j]! - g) ** 2;
  ss.b *= a * c;
  for (let k = 0; k < c; k++) ss.c += (mc[k]! - g) ** 2;
  ss.c *= a * b;
  for (let i = 0; i < a; i++) for (let j = 0; j < b; j++) ss.ab += (mab[i]![j]! - ma[i]! - mb[j]! + g) ** 2;
  ss.ab *= c;
  for (let i = 0; i < a; i++) for (let k = 0; k < c; k++) ss.ac += (mac[i]![k]! - ma[i]! - mc[k]! + g) ** 2;
  ss.ac *= b;
  for (let j = 0; j < b; j++) for (let k = 0; k < c; k++) ss.bc += (mbc[j]![k]! - mb[j]! - mc[k]! + g) ** 2;
  ss.bc *= a;
  for (let i = 0; i < a; i++) {
    for (let j = 0; j < b; j++) {
      for (let k = 0; k < c; k++) {
        const r = y[i]![j]![k]! - mab[i]![j]! - mac[i]![k]! - mbc[j]![k]! + ma[i]! + mb[j]! + mc[k]! - g;
        ss.abc += r * r;
      }
    }
  }
  const df: Components = {
    a: a - 1,
    b: b - 1,
    c: c - 1,
    ab: (a - 1) * (b - 1),
    ac: (a - 1) * (c - 1),
    bc: (b - 1) * (c - 1),
    abc: (a - 1) * (b - 1) * (c - 1),
  };
  const ms: Components = {
    a: ss.a / df.a,
    b: ss.b / df.b,
    c: ss.c / df.c,
    ab: ss.ab / df.ab,
    ac: ss.ac / df.ac,
    bc: ss.bc / df.bc,
    abc: ss.abc / df.abc,
  };
  // E[MS] for the all-random crossed model with one observation per cell:
  //   abc: σ²abc;  ab: σ²abc + c·σ²ab;  ac: σ²abc + b·σ²ac;  bc: σ²abc + a·σ²bc
  //   a: σ²abc + c·σ²ab + b·σ²ac + bc·σ²a   (and symmetrically for b, c)
  const pos = (v: number) => Math.max(0, v);
  const v: Components = {
    abc: pos(ms.abc),
    ab: pos((ms.ab - ms.abc) / c),
    ac: pos((ms.ac - ms.abc) / b),
    bc: pos((ms.bc - ms.abc) / a),
    a: pos((ms.a - ms.ab - ms.ac + ms.abc) / (b * c)),
    b: pos((ms.b - ms.ab - ms.bc + ms.abc) / (a * c)),
    c: pos((ms.c - ms.ac - ms.bc + ms.abc) / (a * b)),
  };
  const total = v.a + v.b + v.c + v.ab + v.ac + v.bc + v.abc;
  return { levels: [a, b, c], grandMean: g, ms, df, var: v, total };
}

/**
 * Skill share for score[strategy][window][seed].
 *
 * - `icc`: the strategy's share of the variance that decides a session, i.e.
 *   with the window and seed main effects (and their interaction) removed.
 *   Every fund in a session trades the same prices and retail draws, so those
 *   terms shift everyone alike and never change who beats whom.
 * - `iccTotal`: share of all score variance, including the common shifts.
 */
export function skillShare(an: Anova3): { icc: number; iccTotal: number } {
  const v = an.var;
  const within = v.a + v.ab + v.ac + v.abc;
  return {
    icc: within > 0 ? v.a / within : 0,
    iccTotal: an.total > 0 ? v.a / an.total : 0,
  };
}

/**
 * The ICC if each session were scored as the mean over K retail seeds (the
 * design's fallback lever): seed-dependent terms shrink by 1/K, the strategy ×
 * window interaction does not.
 */
export function iccWithSeeds(an: Anova3, k: number): number {
  const v = an.var;
  const within = v.a + v.ab + (v.ac + v.abc) / k;
  return within > 0 ? v.a / within : 0;
}

/**
 * House-contest card projections (a generalizability "D study"): a card's
 * score is the mean over `runs` seeds of each of `rounds` windows, so effects
 * that interact with the window shrink by `rounds`, with the seed by `runs`,
 * and with both by their product.
 */
export function iccCard(an: Anova3, rounds: number, runs: number): number {
  const v = an.var;
  const within = v.a + v.ab / rounds + v.ac / runs + v.abc / (rounds * runs);
  return within > 0 ? v.a / within : 0;
}

/** Field share of a fixed playbook's card score (see `fieldShare` for one session). */
export function fieldShareCard(an: Anova3, rounds: number, runs: number): number {
  const v = an.var;
  const field = v.a + v.ab / rounds + v.ac / runs + v.abc / (rounds * runs);
  const total = field + v.b / rounds + v.c / runs + v.bc / (rounds * runs);
  return total > 0 ? field / total : 0;
}

/**
 * Card scores y[i][card][group] from session scores y[i][window][seed]:
 * consecutive windows grouped in `rounds`, seeds in `runs`; each round's runs
 * are averaged and the rounds added up. Leftover windows or seeds are dropped.
 */
export function cardScores(
  y: readonly (readonly (readonly number[])[])[],
  rounds: number,
  runs: number,
): number[][][] {
  const cards = Math.floor(y[0]!.length / rounds);
  const groups = Math.floor(y[0]![0]!.length / runs);
  if (cards < 1 || groups < 1)
    throw new Error(`need at least ${rounds} windows × ${runs} seeds for one card`);
  return y.map((pl) =>
    Array.from({ length: cards }, (_, j) =>
      Array.from({ length: groups }, (_, g) => {
        let total = 0;
        for (let w = j * rounds; w < (j + 1) * rounds; w++) {
          let sum = 0;
          for (let k = g * runs; k < (g + 1) * runs; k++) sum += pl[w]![k]!;
          total += sum / runs;
        }
        return total;
      }),
    ),
  );
}

/**
 * Field share for score[field][window][seed] of one fixed playbook. Fields
 * are run on common random numbers (same window, same seed), so all variation
 * inside a (window, seed) cell comes from who else is in the pit:
 *   share = (σ²f + σ²fw + σ²fs + σ²fws) / total.
 * `systematic` keeps only the field's main effect and its interaction with
 * the window (reproducible differences between fields).
 */
export function fieldShare(an: Anova3): { share: number; systematic: number } {
  const v = an.var;
  return {
    share: an.total > 0 ? (v.a + v.ab + v.ac + v.abc) / an.total : 0,
    systematic: an.total > 0 ? (v.a + v.ab) / an.total : 0,
  };
}

export interface TopVsMedian {
  top: string;
  /** Sessions in which the top archetype scored above the session's median archetype. */
  winRate: number;
  ci: [number, number];
  /** P(top wins at least 3 of 5 sessions against the median). */
  bestOf5: number;
  bestOf5Ci: [number, number];
  sessions: number;
  reps: number;
}

function binomAtLeast(p: number, n: number, k: number): number {
  let s = 0;
  let c = 1; // C(n, i)
  for (let i = 0; i <= n; i++) {
    if (i > 0) c = (c * (n - i + 1)) / i;
    if (i >= k) s += c * p ** i * (1 - p) ** (n - i);
  }
  return s;
}

/**
 * Bootstrap P(top archetype beats the median, one session) and P(it wins a
 * best-of-5). Windows are resampled as clusters (a window's seeds share its
 * prices). Deterministic for a given `seed`.
 */
export function topVsMedian(
  ids: string[],
  y: readonly (readonly (readonly number[])[])[],
  opts: { top?: number; reps?: number; seed?: number } = {},
): TopVsMedian {
  const a = y.length;
  const b = y[0]!.length;
  const c = y[0]![0]!.length;
  let top = opts.top ?? -1;
  if (top < 0) {
    let best = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < a; i++) {
      let s = 0;
      for (let j = 0; j < b; j++) for (let k = 0; k < c; k++) s += y[i]![j]![k]!;
      if (s > best) {
        best = s;
        top = i;
      }
    }
  }
  // wins[j][k] = 1 if the top archetype beat the session's median archetype score.
  const wins: number[][] = [];
  for (let j = 0; j < b; j++) {
    const row: number[] = [];
    for (let k = 0; k < c; k++) {
      const scores: number[] = [];
      for (let i = 0; i < a; i++) scores.push(y[i]![j]![k]!);
      row.push(y[top]![j]![k]! > median(scores) ? 1 : 0);
    }
    wins.push(row);
  }
  const reps = opts.reps ?? 2_000;
  const rand = rng32(opts.seed ?? 0xb007);
  const rates: number[] = [];
  const bo5: number[] = [];
  let bo5Wins = 0;
  for (let r = 0; r < reps; r++) {
    let w = 0;
    for (let t = 0; t < b; t++) {
      const row = wins[randInt(rand, b)]!;
      for (let k = 0; k < c; k++) w += row[k]!;
    }
    const p = w / (b * c);
    rates.push(p);
    bo5.push(binomAtLeast(p, 5, 3));
    // One simulated best-of-5: five sessions drawn from five random windows.
    let won = 0;
    for (let g = 0; g < 5; g++) won += wins[randInt(rand, b)]![randInt(rand, c)]!;
    if (won >= 3) bo5Wins += 1;
  }
  rates.sort((p, q) => p - q);
  bo5.sort((p, q) => p - q);
  const q = (xs: number[], f: number) => xs[Math.min(xs.length - 1, Math.floor(f * xs.length))]!;
  let total = 0;
  for (const row of wins) for (const v of row) total += v;
  return {
    top: ids[top]!,
    winRate: total / (b * c),
    ci: [q(rates, 0.025), q(rates, 0.975)],
    bestOf5: bo5Wins / reps,
    bestOf5Ci: [q(bo5, 0.025), q(bo5, 0.975)],
    sessions: b * c,
    reps,
  };
}
