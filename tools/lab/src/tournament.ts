/**
 * Head-to-head tournaments. For every pair (A, B) of the archetype pool, A and
 * B share one pit on every window × seed, with only the Street and retail flow
 * as background (optionally a neutral NPC field). The payoff is
 * mean(score_A − score_B), so the matrix is antisymmetric by construction; the
 * batch matching treats both funds alike, so no seat swap is needed.
 */
import type { FormatDef } from '@tb/content';
import { classIn, entrant } from './entrants.ts';
import type { Overrides } from './overrides.ts';
import { runAll } from './pool.ts';
import type { WindowSpec } from './series.ts';
import { type MatchSpec, SPLIT_KEYS, type Split } from './sim.ts';
import { hash32, mean, sd, strHash } from './stats.ts';

/**
 * Seed of session k on a window. Every archetype in a skill or sensitivity
 * experiment uses it (common random numbers: same retail draws, same NPC jitter).
 */
export function matchSeed(w: WindowSpec, k: number): number {
  return hash32(w.seed, k, 0x5eed);
}

/**
 * Seed of a head-to-head match. It also depends on the pair: with one seed per
 * window, an entrant's own random draws (a random taker's sides, Chance nodes)
 * would repeat in every pairing, and one lucky streak would lift its whole
 * payoff row and drag the Nash mixture towards it.
 */
export function pairSeed(w: WindowSpec, k: number, a: string, b: string): number {
  return hash32(w.seed, k, strHash(a), strHash(b));
}

export interface TournamentOptions {
  format: FormatDef;
  pool: string[];
  windows: WindowSpec[];
  seeds: number;
  /** Add the format's NPC rivals (jittered per match) as a neutral background. */
  field: boolean;
  params: Overrides;
  workers: number;
  quiet?: boolean;
}

export interface TournamentResult {
  kind: 'tournament';
  version: 1;
  created: string;
  format: string;
  pool: string[];
  names: string[];
  windows: WindowSpec[];
  seeds: number;
  /** Background NPC rivals (empty: Street and retail only). */
  field: string[];
  params: Overrides;
  /** payoff[i][j] = mean(score_i − score_j), dollars per match. */
  payoff: number[][];
  /** Standard error of payoff[i][j], from per-window means (windows are the clusters). */
  se: number[][];
  /** Share of matches in which i outscored j (ties count half). */
  winRate: number[][];
  /** Matches per pair. */
  matches: number;
  /** Mean score and P&L split of each entrant over all its head-to-head matches. */
  score: number[];
  split: Split[];
  risk: number[];
  elapsedMs: number;
}

export function pairs(n: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) out.push([i, j]);
  return out;
}

export async function runTournament(o: TournamentOptions): Promise<TournamentResult> {
  const t0 = performance.now();
  const n = o.pool.length;
  if (n < 2) throw new Error('a tournament needs at least 2 entrants');
  const field = o.field ? o.format.rivals.slice() : [];
  const ps = pairs(n);
  const specs: MatchSpec[] = [];
  for (const [i, j] of ps) {
    for (const w of o.windows) {
      for (let k = 0; k < o.seeds; k++) {
        const seed = pairSeed(w, k, o.pool[i]!, o.pool[j]!);
        specs.push({
          window: w,
          seed,
          entrants: [o.pool[i]!, o.pool[j]!],
          classes: [classIn(o.format, o.pool[i]!), classIn(o.format, o.pool[j]!)],
          field,
          jitterSeed: seed,
          capitalUsd: o.format.capitalUsd,
          params: { ...o.format.params, ...o.params },
        });
      }
    }
  }
  const out = await runAll(specs, {
    workers: o.workers,
    label: `tournament ${o.format.id}`,
    quiet: o.quiet ?? false,
  });

  const payoff = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const se = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const winRate = Array.from({ length: n }, () => new Array<number>(n).fill(0.5));
  const scoreSum = new Array<number>(n).fill(0);
  const riskSum = new Array<number>(n).fill(0);
  const splitSum: Split[] = Array.from({ length: n }, () => zeroSplit());
  const count = new Array<number>(n).fill(0);
  const perPair = o.windows.length * o.seeds;
  ps.forEach(([i, j], p) => {
    const diffs: number[] = [];
    const windowMeans: number[] = [];
    let wins = 0;
    for (let w = 0; w < o.windows.length; w++) {
      const wd: number[] = [];
      for (let k = 0; k < o.seeds; k++) {
        const res = out[p * perPair + w * o.seeds + k]!;
        const a = res.funds[0]!;
        const b = res.funds[1]!;
        const d = a.score - b.score;
        diffs.push(d);
        wd.push(d);
        wins += d > 0 ? 1 : d === 0 ? 0.5 : 0;
        for (const [idx, f] of [
          [i, a],
          [j, b],
        ] as const) {
          scoreSum[idx]! += f.score;
          riskSum[idx]! += f.risk;
          addSplit(splitSum[idx]!, f.split);
          count[idx]! += 1;
        }
      }
      windowMeans.push(mean(wd));
    }
    const m = mean(diffs);
    const e = windowMeans.length > 1 ? sd(windowMeans) / Math.sqrt(windowMeans.length) : 0;
    payoff[i]![j] = m;
    payoff[j]![i] = -m;
    se[i]![j] = e;
    se[j]![i] = e;
    winRate[i]![j] = wins / diffs.length;
    winRate[j]![i] = 1 - wins / diffs.length;
  });
  return {
    kind: 'tournament',
    version: 1,
    created: new Date().toISOString(),
    format: o.format.id,
    pool: o.pool,
    names: o.pool.map((id) => entrant(id).name),
    windows: o.windows,
    seeds: o.seeds,
    field,
    params: o.params,
    payoff,
    se,
    winRate,
    matches: perPair,
    score: scoreSum.map((s, i) => s / Math.max(1, count[i]!)),
    split: splitSum.map((s, i) => scaleSplit(s, 1 / Math.max(1, count[i]!))),
    risk: riskSum.map((s, i) => s / Math.max(1, count[i]!)),
    elapsedMs: performance.now() - t0,
  };
}

export function zeroSplit(): Split {
  return { spread: 0, swept: 0, take: 0, weather: 0, fees: 0, rebates: 0, closeFees: 0 };
}

export function addSplit(into: Split, s: Split): void {
  for (const k of SPLIT_KEYS) into[k] += s[k];
}

export function scaleSplit(s: Split, f: number): Split {
  const out = zeroSplit();
  for (const k of SPLIT_KEYS) out[k] = s[k] * f;
  return out;
}
