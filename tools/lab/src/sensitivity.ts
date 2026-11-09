/**
 * Rival sensitivity ("solitaire against noise" check). A fixed reference
 * playbook (Maya by default, or the format's best archetype) plays the same
 * windows and seeds against many different rival fields: random subsets of the
 * format's NPC rivals with their own jitter, plus 0–2 rival players drawn from
 * the archetype pool. Fields share prices and retail draws within a (window,
 * seed) cell, so the variance inside a cell is the field's doing; its share of
 * the reference player's total score variance must be at least 30%.
 */
import type { FormatDef } from '@tb/content';
import { classIn } from './entrants.ts';
import type { Overrides } from './overrides.ts';
import { runAll } from './pool.ts';
import type { WindowSpec } from './series.ts';
import type { MatchSpec } from './sim.ts';
import { hash32, mean, randInt, rng32, sample } from './stats.ts';
import { matchSeed } from './tournament.ts';
import { anova3, fieldShare } from './variance.ts';

export interface SensitivityOptions {
  format: FormatDef;
  /** Reference entrant id. */
  ref: string;
  /** Archetype pool that rival players are drawn from. */
  pool: string[];
  fields: number;
  windows: WindowSpec[];
  seeds: number;
  params: Overrides;
  workers: number;
  seed?: number;
  quiet?: boolean;
}

export interface FieldConfig {
  npcs: string[];
  players: string[];
  jitterSeed: number;
}

export interface SensitivityResult {
  kind: 'sensitivity';
  created: string;
  format: string;
  ref: string;
  fieldConfigs: FieldConfig[];
  windows: WindowSpec[];
  seeds: number;
  params: Overrides;
  /** score[f][w][k] of the reference player. */
  score: number[][][];
  /** Field share of the reference player's score variance (the gate number). */
  share: number;
  /** Only the reproducible part: field main effect + field × window. */
  systematic: number;
  components: Record<string, number>;
  /** Mean reference score per field. */
  fieldMeans: number[];
  elapsedMs: number;
}

export function fieldConfigs(o: Pick<SensitivityOptions, 'format' | 'ref' | 'pool' | 'fields' | 'seed'>) {
  const out: FieldConfig[] = [];
  const npcs = o.format.rivals;
  const k = npcs.length;
  const players = o.pool.filter((id) => id !== o.ref);
  for (let f = 0; f < o.fields; f++) {
    const r = rng32(hash32(o.seed ?? 7, f, 0xf1e1d));
    const size = Math.ceil(k / 2) + randInt(r, k - Math.ceil(k / 2) + 1);
    out.push({
      npcs: sample(r, npcs, size),
      // Players never share a lane in a house contest: only the house varies.
      players: o.format.contest === 'house' ? [] : sample(r, players, randInt(r, 3)),
      jitterSeed: hash32(o.seed ?? 7, f, 0x717),
    });
  }
  return out;
}

export async function runSensitivity(o: SensitivityOptions): Promise<SensitivityResult> {
  const t0 = performance.now();
  const configs = fieldConfigs(o);
  const specs: MatchSpec[] = [];
  for (const fc of configs) {
    for (const w of o.windows) {
      for (let k = 0; k < o.seeds; k++) {
        const entrants = [o.ref, ...fc.players];
        specs.push({
          window: w,
          seed: matchSeed(w, k),
          entrants,
          classes: entrants.map((id) => classIn(o.format, id)),
          field: fc.npcs,
          jitterSeed: fc.jitterSeed,
          capitalUsd: o.format.capitalUsd,
          params: { ...o.format.params, ...o.params },
        });
      }
    }
  }
  const out = await runAll(specs, {
    workers: o.workers,
    label: `sensitivity ${o.format.id}`,
    quiet: o.quiet ?? false,
  });
  const W = o.windows.length;
  const S = o.seeds;
  const score = configs.map((_, f) =>
    Array.from({ length: W }, (_, w) =>
      Array.from({ length: S }, (_, k) => out[(f * W + w) * S + k]!.funds[0]!.score),
    ),
  );
  const an = anova3(score);
  const fs = fieldShare(an);
  return {
    kind: 'sensitivity',
    created: new Date().toISOString(),
    format: o.format.id,
    ref: o.ref,
    fieldConfigs: configs,
    windows: o.windows,
    seeds: S,
    params: o.params,
    score,
    share: fs.share,
    systematic: fs.systematic,
    components: {
      field: an.var.a,
      window: an.var.b,
      seed: an.var.c,
      'field×window': an.var.ab,
      'field×seed': an.var.ac,
      'window×seed': an.var.bc,
      residual: an.var.abc,
    },
    fieldMeans: score.map((pl) => mean(pl.flat())),
    elapsedMs: performance.now() - t0,
  };
}
