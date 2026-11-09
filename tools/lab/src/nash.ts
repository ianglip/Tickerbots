/**
 * Zero-sum game solving for payoff matrices (n ≤ 64), with a hand-rolled dense
 * simplex, plus the meta-game diagnostics the balance gates need: Nash support,
 * entropy, exploitability, dominance and intransitive 3-cycles.
 *
 * LP. With B = A/s + 2 (all entries in [1, 3], so the value is positive), the
 * row player's optimal mixture x and value v solve
 *
 *   maximise v  s.t.  Σi xi·A[i][j] ≥ v for every column j,  Σ x = 1,  x ≥ 0,
 *
 * which after substituting u = x / vB is: min Σu s.t. Bᵀu ≥ 1, u ≥ 0. Its dual,
 * max Σw s.t. Bw ≤ 1, w ≥ 0, starts feasible at w = 0 (no phase 1). The final
 * tableau's slack reduced costs are u (row strategy) and the basic w the
 * column strategy. Bland's rule guarantees termination on degenerate games.
 */

export interface GameSolution {
  /** Row (maximiser) mixture. */
  x: number[];
  /** Column (minimiser) mixture. */
  y: number[];
  /** Value of the game to the row player, in A's units. */
  value: number;
  pivots: number;
}

const EPS = 1e-11;

export function solveZeroSum(A: readonly (readonly number[])[]): GameSolution {
  const m = A.length;
  const k = m ? A[0]!.length : 0;
  if (!m || !k) throw new Error('empty game');
  if (m > 64 || k > 64) throw new Error('solveZeroSum: n ≤ 64');
  let scale = 0;
  for (const row of A) for (const a of row) scale = Math.max(scale, Math.abs(a));
  if (scale === 0) {
    return { x: new Array(m).fill(1 / m), y: new Array(k).fill(1 / k), value: 0, pivots: 0 };
  }
  const shift = 2;
  const cols = k + m + 1; // w (k), slacks (m), rhs
  const rhs = k + m;
  const T: Float64Array[] = [];
  for (let i = 0; i < m; i++) {
    const r = new Float64Array(cols);
    for (let j = 0; j < k; j++) r[j] = A[i]![j]! / scale + shift;
    r[k + i] = 1;
    r[rhs] = 1;
    T.push(r);
  }
  const obj = new Float64Array(cols);
  for (let j = 0; j < k; j++) obj[j] = -1;
  const basis = Array.from({ length: m }, (_, i) => k + i);

  let pivots = 0;
  for (;;) {
    // Bland: lowest-index column with a negative reduced cost enters.
    let e = -1;
    for (let j = 0; j < k + m; j++) {
      if (obj[j]! < -EPS) {
        e = j;
        break;
      }
    }
    if (e < 0) break;
    // Ratio test; ties go to the lowest basic variable index (Bland).
    let leave = -1;
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < m; i++) {
      const a = T[i]![e]!;
      if (a <= EPS) continue;
      const ratio = T[i]![rhs]! / a;
      if (ratio < best - EPS || (Math.abs(ratio - best) <= EPS && basis[i]! < basis[leave]!)) {
        best = ratio;
        leave = i;
      }
    }
    if (leave < 0) throw new Error('solveZeroSum: unbounded LP (cannot happen for B > 0)');
    const pr = T[leave]!;
    const pv = pr[e]!;
    for (let j = 0; j < cols; j++) pr[j] = pr[j]! / pv;
    for (let i = 0; i < m; i++) {
      if (i === leave) continue;
      const r = T[i]!;
      const f = r[e]!;
      if (f === 0) continue;
      for (let j = 0; j < cols; j++) r[j] = r[j]! - f * pr[j]!;
    }
    const f = obj[e]!;
    for (let j = 0; j < cols; j++) obj[j] = obj[j]! - f * pr[j]!;
    basis[leave] = e;
    pivots += 1;
    if (pivots > 100_000) throw new Error('solveZeroSum: pivot limit');
  }
  const z = obj[rhs]!;
  const w = new Array<number>(k).fill(0);
  basis.forEach((b, i) => {
    if (b < k) w[b] = Math.max(0, T[i]![rhs]!);
  });
  const u = Array.from({ length: m }, (_, i) => Math.max(0, obj[k + i]!));
  const su = u.reduce((s, x) => s + x, 0);
  const sw = w.reduce((s, x) => s + x, 0);
  return {
    x: u.map((v) => v / su),
    y: w.map((v) => v / sw),
    value: (1 / z - shift) * scale,
    pivots,
  };
}

/** (xᵀA)_j: the row mixture's payoff against each pure column. */
export function payoffVsColumns(A: readonly (readonly number[])[], x: readonly number[]): number[] {
  const k = A[0]!.length;
  const out = new Array<number>(k).fill(0);
  A.forEach((row, i) => {
    for (let j = 0; j < k; j++) out[j] = out[j]! + x[i]! * row[j]!;
  });
  return out;
}

/** (A y)_i: each pure row's payoff against a column mixture. */
export function payoffVsMixture(A: readonly (readonly number[])[], y: readonly number[]): number[] {
  return A.map((row) => row.reduce((s, a, j) => s + a * y[j]!, 0));
}

/** How much a best-responding opponent gains against x beyond the game value (≥ 0; 0 at a Nash). */
export function exploitability(
  A: readonly (readonly number[])[],
  x: readonly number[],
  value: number,
): number {
  return Math.max(0, value - Math.min(...payoffVsColumns(A, x)));
}

export function entropyBits(p: readonly number[]): number {
  let h = 0;
  for (const v of p) if (v > 0) h -= v * Math.log2(v);
  return h;
}

function dominates(A: readonly (readonly number[])[], i: number, k: number, strict: boolean): boolean {
  let some = false;
  for (let j = 0; j < A[i]!.length; j++) {
    const d = A[i]![j]! - A[k]![j]!;
    if (d < 0 || (strict && d === 0)) return false;
    if (d > 0) some = true;
  }
  return some;
}

export interface MetaAnalysis {
  ids: string[];
  value: number;
  mixture: number[];
  /** Strategies with more than 1% weight, heaviest first. */
  support: { id: string; p: number }[];
  entropyBits: number;
  /** 2^entropy: how many strategies the mixture is "worth". */
  effectiveSupport: number;
  /** Best-response gain against the Nash mixture, payoff units (≈ 0). */
  exploitability: number;
  /** Same, relative to max |A|. */
  exploitabilityRel: number;
  strictlyDominant: string[];
  weaklyDominant: string[];
  /** Beats every other strategy head-to-head (then the Nash is that pure strategy). */
  condorcet: string | null;
  /** ...and every one of those wins is at least 2 standard errors. */
  condorcetSignificant: boolean;
  /** Strategies strictly dominated by another one. */
  dominated: { id: string; by: string }[];
  /** Intransitive triples A>B>C>A on point estimates, and with every edge |t| ≥ 2. */
  cycles: number;
  cyclesSignificant: number;
  cycleExamples: string[][];
  ranking: { id: string; vsNash: number; meanPayoff: number; wins: number }[];
  /**
   * Strategies not significantly worse than the Nash mixture: payoff against it
   * within 2 SE of the value. A noise-aware upper bound on the support.
   */
  contenders?: { id: string; vsNash: number; se: number }[];
  /** Nash support of the win-rate game (P(win) − ½): what rank points care about. */
  winSupport?: { id: string; p: number }[];
}

function supportOf(ids: string[], x: readonly number[]): { id: string; p: number }[] {
  return ids
    .map((id, i) => ({ id, p: x[i]! }))
    .filter((s) => s.p > 0.01)
    .sort((a, b) => b.p - a.p);
}

/**
 * Analyse an antisymmetric payoff matrix A[i][j] = E[score_i − score_j].
 * `se` (same shape) enables the significance-filtered counts.
 */
export function analyzeGame(
  ids: string[],
  A: readonly (readonly number[])[],
  se?: readonly (readonly number[])[],
  winRate?: readonly (readonly number[])[],
): MetaAnalysis {
  const n = ids.length;
  const sol = solveZeroSum(A);
  const x = sol.x;
  const scale = Math.max(1e-12, ...A.flat().map(Math.abs));
  const expl = exploitability(A, x, sol.value);
  const H = entropyBits(x);
  const strictlyDominant: string[] = [];
  const weaklyDominant: string[] = [];
  const dominated: { id: string; by: string }[] = [];
  for (let i = 0; i < n; i++) {
    let allStrict = true;
    let allWeak = true;
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      if (!dominates(A, i, k, true)) allStrict = false;
      if (!dominates(A, i, k, false)) allWeak = false;
    }
    if (allStrict) strictlyDominant.push(ids[i]!);
    else if (allWeak) weaklyDominant.push(ids[i]!);
  }
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < n; i++) {
      if (i !== k && dominates(A, i, k, true)) {
        dominated.push({ id: ids[k]!, by: ids[i]! });
        break;
      }
    }
  }
  const sig = (i: number, j: number) => !se || Math.abs(A[i]![j]!) >= 2 * se[i]![j]!;
  let condorcet: string | null = null;
  let condorcetSignificant = false;
  for (let i = 0; i < n; i++) {
    let all = true;
    let allSig = true;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      if (!(A[i]![j]! > 0)) all = false;
      if (!sig(i, j)) allSig = false;
    }
    if (all) {
      condorcet = ids[i]!;
      condorcetSignificant = allSig;
    }
  }
  let cycles = 0;
  let cyclesSignificant = 0;
  const cycleExamples: string[][] = [];
  const beats = (i: number, j: number) => A[i]![j]! > 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      for (let k = j + 1; k < n; k++) {
        let cyc: number[] | null = null;
        if (beats(i, j) && beats(j, k) && beats(k, i)) cyc = [i, j, k];
        else if (beats(i, k) && beats(k, j) && beats(j, i)) cyc = [i, k, j];
        if (!cyc) continue;
        cycles += 1;
        const [a, b, c] = cyc as [number, number, number];
        const s = sig(a, b) && sig(b, c) && sig(c, a);
        if (s) cyclesSignificant += 1;
        if (cycleExamples.length < 8 && (s || cycleExamples.length < 4)) {
          cycleExamples.push([ids[a]!, ids[b]!, ids[c]!]);
        }
      }
    }
  }
  const vsNash = payoffVsMixture(A, x);
  const ranking = ids
    .map((id, i) => ({
      id,
      vsNash: vsNash[i]!,
      meanPayoff: n > 1 ? A[i]!.reduce((s, a, j) => (j === i ? s : s + a), 0) / (n - 1) : 0,
      wins: A[i]!.filter((a, j) => j !== i && a > 0).length,
    }))
    .sort((a, b) => b.vsNash - a.vsNash || b.meanPayoff - a.meanPayoff);
  const contenders = se
    ? ids
        .map((id, j) => {
          let v = 0;
          for (let i = 0; i < n; i++) v += (x[i]! * se[j]![i]!) ** 2;
          return { id, vsNash: vsNash[j]!, se: Math.sqrt(v) };
        })
        .filter((c) => c.vsNash - sol.value + 2 * c.se >= 0)
        .sort((a, b) => b.vsNash - a.vsNash)
    : undefined;
  const winSupport = winRate
    ? supportOf(ids, solveZeroSum(winRate.map((row, i) => row.map((w, j) => (i === j ? 0 : w - 0.5)))).x)
    : undefined;
  return {
    ids,
    value: sol.value,
    mixture: x,
    support: supportOf(ids, x),
    entropyBits: H,
    effectiveSupport: 2 ** H,
    exploitability: expl,
    exploitabilityRel: expl / scale,
    strictlyDominant,
    weaklyDominant,
    condorcet,
    condorcetSignificant,
    dominated,
    cycles,
    cyclesSignificant,
    cycleExamples,
    ranking,
    ...(contenders ? { contenders } : {}),
    ...(winSupport ? { winSupport } : {}),
  };
}
