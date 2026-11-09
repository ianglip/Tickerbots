/**
 * Format sessions: each archetype of the pool plays as a single-unit fund
 * against the format's own NPC rival field (jittered per session) on every
 * window × seed. Every archetype sees the same prices, retail draws and NPC
 * jitter in a given (window, seed) cell (common random numbers), so the table
 * score[strategy][window][seed] separates skill from luck cleanly. The same
 * runs feed calibration (fill statistics and baselines).
 */
import type { FormatDef } from '@tb/content';
import { classIn, entrant } from './entrants.ts';
import type { Overrides } from './overrides.ts';
import { runAll } from './pool.ts';
import type { WindowSpec } from './series.ts';
import type { MatchOutcome, MatchSpec, MatchStats, Split } from './sim.ts';
import { histMerge, median } from './stats.ts';
import { addSplit, matchSeed, scaleSplit, zeroSplit } from './tournament.ts';
import {
  anova3,
  cardScores,
  iccCard,
  iccWithSeeds,
  skillShare,
  type TopVsMedian,
  topVsMedian,
} from './variance.ts';

export interface SessionOptions {
  format: FormatDef;
  pool: string[];
  windows: WindowSpec[];
  seeds: number;
  params: Overrides;
  workers: number;
  /** Collect fill/Street statistics for calibration. */
  stats?: boolean;
  quiet?: boolean;
}

/** Per-session record of one baseline, for calibration checks. */
export interface SessionDetail {
  window: number;
  seed: number;
  score: number;
  pnl: number;
  risk: number;
  split: Split;
  takenQty: number;
  r0: number;
  rEnd: number;
}

export interface SessionsResult {
  kind: 'sessions';
  created: string;
  format: string;
  pool: string[];
  names: string[];
  windows: WindowSpec[];
  seeds: number;
  field: string[];
  params: Overrides;
  /** score[i][w][k]: archetype i in session (window w, seed k), dollars. */
  score: number[][][];
  capitalUsd: number;
  /** Realised per-tick volatility of each window, ppm. */
  windowSigmaPpm: number[];
  /** Mean per session. */
  meanScore: number[];
  split: Split[];
  risk: number[];
  obligationBps: number[];
  /** Median fund score (archetype + NPCs) of every session played (pool × windows × seeds). */
  medianFund: number[];
  /** Mean score of each field NPC across all sessions. */
  npcScore: Record<string, number>;
  /** Per-session details of the calibration baselines present in the pool. */
  details: Record<string, SessionDetail[]>;
  stats: MatchStats | null;
  elapsedMs: number;
}

export const DETAIL_IDS = ['idle', 'buyhold', 'momentum', 'mo', 'smart', 'maya'];

export async function runSessions(o: SessionOptions): Promise<SessionsResult> {
  const t0 = performance.now();
  const field = o.format.rivals.slice();
  const specs: MatchSpec[] = [];
  for (const id of o.pool) {
    for (const w of o.windows) {
      for (let k = 0; k < o.seeds; k++) {
        const seed = matchSeed(w, k);
        specs.push({
          window: w,
          seed,
          entrants: [id],
          classes: [classIn(o.format, id)],
          field,
          jitterSeed: seed,
          capitalUsd: o.format.capitalUsd,
          params: { ...o.format.params, ...o.params },
          stats: o.stats ?? false,
        });
      }
    }
  }
  const out = await runAll(specs, {
    workers: o.workers,
    label: `sessions ${o.format.id}`,
    quiet: o.quiet ?? false,
  });
  return aggregateSessions(o, field, out, performance.now() - t0);
}

function aggregateSessions(
  o: SessionOptions,
  field: string[],
  out: MatchOutcome[],
  elapsedMs: number,
): SessionsResult {
  const W = o.windows.length;
  const S = o.seeds;
  const n = o.pool.length;
  const score = o.pool.map(() => Array.from({ length: W }, () => new Array<number>(S).fill(0)));
  const medianFund: number[] = [];
  const splits = o.pool.map(() => zeroSplit());
  const risk = new Array<number>(n).fill(0);
  const oblig = new Array<number>(n).fill(0);
  const npcSum: Record<string, number> = {};
  const npcCount: Record<string, number> = {};
  const details: Record<string, SessionDetail[]> = {};
  const windowSigmaPpm = new Array<number>(W).fill(0);
  let stats: MatchStats | null = null;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    const id = o.pool[i]!;
    for (let w = 0; w < W; w++) {
      for (let k = 0; k < S; k++) {
        const res = out[idx++]!;
        const me = res.funds[0]!;
        score[i]![w]![k] = me.score;
        windowSigmaPpm[w] = res.sigmaPpm;
        addSplit(splits[i]!, me.split);
        risk[i]! += me.risk;
        oblig[i]! += Math.max(0, me.obligationBps);
        for (const f of res.funds.slice(1)) {
          npcSum[f.key] = (npcSum[f.key] ?? 0) + f.score;
          npcCount[f.key] = (npcCount[f.key] ?? 0) + 1;
        }
        if (DETAIL_IDS.includes(id)) {
          let list = details[id];
          if (!list) {
            list = [];
            details[id] = list;
          }
          list.push({
            window: w,
            seed: k,
            score: me.score,
            pnl: me.pnl,
            risk: me.risk,
            split: me.split,
            takenQty: me.takenQty,
            r0: res.r0,
            rEnd: res.rEnd,
          });
        }
        if (res.stats) stats = mergeStats(stats, res.stats);
      }
    }
  }
  const per = W * S;
  // Median player fund per (window, seed), across the archetype pool minus the zero line. NPCs are
  // left out: several are designed to lose (they are the prey), so they would drag any median down.
  const players = o.pool.map((id, i) => ({ id, i })).filter((p) => p.id !== 'idle');
  for (let w = 0; w < W; w++) {
    for (let k = 0; k < S; k++) medianFund.push(median(players.map((p) => score[p.i]![w]![k]!)));
  }
  return {
    kind: 'sessions',
    created: new Date().toISOString(),
    format: o.format.id,
    pool: o.pool,
    names: o.pool.map((id) => entrant(id).name),
    windows: o.windows,
    seeds: S,
    field,
    params: o.params,
    score,
    capitalUsd: o.format.capitalUsd,
    windowSigmaPpm,
    meanScore: score.map((pl) => pl.flat().reduce((s, v) => s + v, 0) / per),
    split: splits.map((s) => scaleSplit(s, 1 / per)),
    risk: risk.map((r) => r / per),
    obligationBps: oblig.map((v, i) => (classIn(o.format, o.pool[i]!) === 'maker' ? v / per : -1)),
    medianFund,
    npcScore: Object.fromEntries(Object.keys(npcSum).map((k) => [k, npcSum[k]! / npcCount[k]!])),
    details,
    stats,
    elapsedMs,
  };
}

export function mergeStats(into: MatchStats | null, s: MatchStats): MatchStats {
  if (!into) return structuredClone(s);
  into.ticks += s.ticks;
  into.realVolume += s.realVolume;
  histMerge(into.dev, s.dev);
  histMerge(into.devPlayer, s.devPlayer);
  histMerge(into.devHalf, s.devHalf);
  for (const k of Object.keys(into.qty) as (keyof MatchStats['qty'])[]) into.qty[k] += s.qty[k];
  into.sweeps += s.sweeps;
  into.halfBps += s.halfBps;
  into.sigmaBps += s.sigmaBps;
  into.halfOverSigma += s.halfOverSigma;
  into.sigmaTicks += s.sigmaTicks;
  into.floorTicks += s.floorTicks;
  into.realizedVarBps2 += s.realizedVarBps2;
  into.returnBps += s.returnBps;
  return into;
}

export interface SkillAnalysis {
  /** Strategy share of within-session score variance (dollars): the gate number. */
  icc: number;
  /** Strategy share of all score variance, including window/seed shifts common to every fund. */
  iccTotal: number;
  /** Same ANOVA on scores divided by each window's risk scale (capital × σ × √ticks). */
  iccScaled: number;
  /** Same ANOVA on within-session ranks (what rank points see). */
  iccRank: number;
  /** ICC if live scores were the mean over 8 retail seeds (the design's Maker Cup fallback). */
  iccSeeds8: number;
  /** Variance components (dollars²): a strategy, b window, c seed, interactions. */
  components: Record<string, number>;
  ranking: { id: string; mean: number }[];
  topVsMedian: TopVsMedian;
  /** House contests: the same measures for a whole card (rounds × runs). */
  card?: { rounds: number; runs: number; icc: number; cards: number; topVsMedian: TopVsMedian };
}

/** Scores divided by each window's risk scale: capital × per-tick σ × √ticks (dollars of 1σ weather on a full book). */
export function scaledScores(s: SessionsResult): number[][][] {
  const scale = s.windows.map(
    (w, j) => s.capitalUsd * Math.max(1e-6, s.windowSigmaPpm[j]! / 1e6) * Math.sqrt(w.ticks),
  );
  return s.score.map((pl) => pl.map((row, j) => row.map((v) => v / scale[j]!)));
}

/** Within-session ranks (1 = worst; ties share the average rank). */
export function rankScores(y: readonly (readonly (readonly number[])[])[]): number[][][] {
  const a = y.length;
  const out = y.map((pl) => pl.map((row) => row.map(() => 0)));
  for (let j = 0; j < y[0]!.length; j++) {
    for (let k = 0; k < y[0]![0]!.length; k++) {
      const idx = Array.from({ length: a }, (_, i) => i).sort((p, q) => y[p]![j]![k]! - y[q]![j]![k]!);
      let r = 0;
      while (r < a) {
        let e = r;
        while (e + 1 < a && y[idx[e + 1]!]![j]![k] === y[idx[r]!]![j]![k]) e += 1;
        for (let t = r; t <= e; t++) out[idx[t]!]![j]![k] = (r + e) / 2 + 1;
        r = e + 1;
      }
    }
  }
  return out;
}

/** The best archetype that actually trades (a never-trading idler has no variance to study). */
export function bestTrader(s: SessionsResult, k: SkillAnalysis): string {
  for (const r of k.ranking) {
    const i = s.pool.indexOf(r.id);
    if (s.score[i]!.some((row) => row.some((v) => v !== 0))) return r.id;
  }
  return k.ranking[0]!.id;
}

export function analyzeSkill(
  s: SessionsResult,
  opts: { reps?: number; seed?: number; card?: { rounds: number; runs: number } } = {},
): SkillAnalysis {
  const an = anova3(s.score);
  const share = skillShare(an);
  const ranking = s.pool.map((id, i) => ({ id, mean: s.meanScore[i]! })).sort((a, b) => b.mean - a.mean);
  const reps = opts.reps ?? 2_000;
  const seed = opts.seed ?? 0xb007;
  let card: SkillAnalysis['card'];
  if (opts.card) {
    const { rounds, runs } = opts.card;
    const y = cardScores(s.score, rounds, runs);
    card = {
      rounds,
      runs,
      icc: iccCard(an, rounds, runs),
      cards: y[0]!.length * y[0]![0]!.length,
      topVsMedian: topVsMedian(s.pool, y, { reps, seed }),
    };
  }
  return {
    icc: share.icc,
    iccTotal: share.iccTotal,
    iccScaled: skillShare(anova3(scaledScores(s))).icc,
    iccRank: skillShare(anova3(rankScores(s.score))).icc,
    iccSeeds8: iccWithSeeds(an, 8),
    components: {
      strategy: an.var.a,
      window: an.var.b,
      seed: an.var.c,
      'strategy×window': an.var.ab,
      'strategy×seed': an.var.ac,
      'window×seed': an.var.bc,
      residual: an.var.abc,
    },
    ranking,
    topVsMedian: topVsMedian(s.pool, s.score, { reps, seed }),
    ...(card ? { card } : {}),
  };
}
