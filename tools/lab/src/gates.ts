/**
 * Balance gates per format (docs/design.md, "Balance method"):
 *
 * | Target                                   | Maker Cup (house, per card) | Pit Fight (field, per session) |
 * | Strategy's share of score variance (ICC) | ≥ 0.6                       | 0.35–0.5                       |
 * | Top archetype beats the median           | ≥ 75%                       | ≥ 60%                          |
 * | Rival field's share of a fixed playbook  | ≥ 30%                       | ≥ 30%                          |
 * | No dominant strategy; Nash support       | (players never meet)        | ≥ 3                            |
 *
 * A house contest is measured on its whole card (rounds × runs, see FormatDef),
 * because that is what decides it; the head-to-head game is still reported.
 */
import type { FormatDef } from '@tb/content';
import { type CalibrationResult, calibrationFrom } from './calibrate.ts';
import { analyzeGame, type MetaAnalysis } from './nash.ts';
import type { Overrides } from './overrides.ts';
import { runSensitivity, type SensitivityResult } from './sensitivity.ts';
import type { WindowSpec } from './series.ts';
import {
  analyzeSkill,
  bestTrader,
  runSessions,
  type SessionsResult,
  type SkillAnalysis,
} from './sessions.ts';
import { usd } from './stats.ts';
import { runTournament, type TournamentResult } from './tournament.ts';
import { anova3, fieldShareCard } from './variance.ts';

export interface GateTargets {
  icc: [number, number];
  topBeatsMedian: number;
  rivalShare: number;
  nashSupport: number;
}

export const TARGETS: Record<string, GateTargets> = {
  'maker-cup': { icc: [0.6, 1], topBeatsMedian: 0.75, rivalShare: 0.3, nashSupport: 3 },
  'pit-fight': { icc: [0.35, 0.5], topBeatsMedian: 0.6, rivalShare: 0.3, nashSupport: 3 },
};

export interface GateRow {
  gate: string;
  value: string;
  target: string;
  pass: boolean;
  /** Informational rows never fail the run. */
  info?: boolean;
}

export interface GatesOptions {
  format: FormatDef;
  pool: string[];
  windows: WindowSpec[];
  /** Seeds per window: tournament / sessions / sensitivity. */
  seeds: { tournament: number; sessions: number; sensitivity: number };
  field: boolean;
  ref: string;
  fields: number;
  /** Windows for the sensitivity experiment (a prefix of `windows`). */
  sensitivityWindows: number;
  params: Overrides;
  workers: number;
  quiet?: boolean;
}

export interface GatesResult {
  kind: 'gates';
  created: string;
  format: string;
  pass: boolean;
  rows: GateRow[];
  tournament: TournamentResult;
  meta: MetaAnalysis;
  sessions: SessionsResult;
  skill: SkillAnalysis;
  sensitivity: SensitivityResult;
  calibration: CalibrationResult;
}

const pct = (x: number) => `${(x * 100).toFixed(0)}%`;

function calibrationRow(fmt: string, cal: CalibrationResult): GateRow {
  const mine = cal.checks.filter((c) => c.name.startsWith(`${fmt}:`));
  const bad = mine.filter((c) => !c.ok);
  return {
    gate: 'Calibration baselines',
    value: bad.length ? bad.map((c) => c.name.slice(fmt.length + 2)).join('; ') : `${mine.length} checks ok`,
    target: 'all ok',
    pass: bad.length === 0,
    info: true,
  };
}

/** Gates for a house contest: everything measured on a whole card; the head-to-head game is information. */
function houseRows(
  fmt: FormatDef,
  t: GateTargets,
  meta: MetaAnalysis,
  skill: SkillAnalysis,
  sessions: SessionsResult,
  sens: SensitivityResult,
): GateRow[] {
  const card = skill.card;
  if (!fmt.card || !card) throw new Error(`${fmt.id}: a house contest needs a card and a card analysis`);
  const { rounds, runs } = fmt.card;
  const [lo] = t.icc;
  const tv = card.topVsMedian;
  const fieldCard = fieldShareCard(anova3(sens.score), rounds, runs);
  const best = skill.ranking.find((r) => r.id !== 'idle')!;
  const house = Object.entries(sessions.npcScore).sort((a, b) => b[1] - a[1]);
  const top = house[0];
  const dominant = [...meta.strictlyDominant, ...meta.weaklyDominant];
  return [
    {
      gate: `Skill share of a card (${rounds} rounds × ${runs} runs, ICC)`,
      value: `${card.icc.toFixed(2)} (one session ${skill.icc.toFixed(2)})`,
      target: `≥ ${lo}`,
      pass: card.icc >= lo,
    },
    {
      gate: `Top archetype (${tv.top}) beats the median, one card`,
      value: `${pct(tv.winRate)} [${pct(tv.ci[0])}–${pct(tv.ci[1])}] over ${card.cards} cards`,
      target: `≥ ${pct(t.topBeatsMedian)}`,
      pass: tv.winRate >= t.topBeatsMedian,
    },
    {
      gate: `House sensitivity (${sens.ref}: the house's share of a card's variance)`,
      value: `${pct(fieldCard)} (one session ${pct(sens.share)})`,
      target: `≥ ${pct(t.rivalShare)}`,
      pass: fieldCard >= t.rivalShare,
    },
    {
      gate: 'Best archetype vs the house (mean per session)',
      value: top
        ? `${best.id} ${usd(best.mean)} vs ${top[0].replace('npc:', '')} ${usd(top[1])} (best house fund)`
        : 'no house funds',
      target: 'beats every house fund',
      pass: !top || best.mean > top[1],
      info: true,
    },
    {
      gate: 'If players met: no dominant strategy',
      value: dominant.length
        ? `dominant: ${dominant.join(', ')}`
        : meta.condorcet
          ? `${meta.condorcet} beats every rival head-to-head`
          : 'none',
      target: 'none (players never meet here)',
      pass: dominant.length === 0 && meta.condorcet === null,
      info: true,
    },
    {
      gate: 'If players met: Nash support (weight > 1%)',
      value: `${meta.support.length}: ${meta.support.map((s) => `${s.id} ${pct(s.p)}`).join(', ')}`,
      target: `≥ ${t.nashSupport} (players never meet here)`,
      pass: meta.support.length >= t.nashSupport,
      info: true,
    },
  ];
}

export function gateRows(
  format: FormatDef,
  meta: MetaAnalysis,
  skill: SkillAnalysis,
  sessions: SessionsResult,
  sens: SensitivityResult,
  cal: CalibrationResult | null,
): GateRow[] {
  const fmt = format.id;
  const t = TARGETS[fmt];
  if (!t) throw new Error(`no gate targets for format ${fmt}`);
  if (format.contest === 'house') {
    const rows = houseRows(format, t, meta, skill, sessions, sens);
    if (cal) rows.push(calibrationRow(fmt, cal));
    return rows;
  }
  const [lo, hi] = t.icc;
  const iccOk = skill.icc >= lo && skill.icc <= hi;
  const tv = skill.topVsMedian;
  const dominant = [...meta.strictlyDominant, ...meta.weaklyDominant];
  const rows: GateRow[] = [
    {
      gate: 'Strategy share of score variance (ICC)',
      value: `${skill.icc.toFixed(2)} (risk-scaled ${skill.iccScaled.toFixed(2)}, ranks ${skill.iccRank.toFixed(2)})`,
      target: hi >= 1 ? `≥ ${lo}` : `${lo}–${hi}`,
      pass: iccOk,
    },
    {
      gate: `Top archetype (${tv.top}) beats the median, 1 session`,
      value: `${pct(tv.winRate)} [${pct(tv.ci[0])}–${pct(tv.ci[1])}], best-of-5 ${pct(tv.bestOf5)}`,
      target: `≥ ${pct(t.topBeatsMedian)}`,
      pass: tv.winRate >= t.topBeatsMedian,
    },
    {
      gate: `Rival sensitivity (${sens.ref}: field's share of variance)`,
      value: `${pct(sens.share)} (systematic ${pct(sens.systematic)})`,
      target: `≥ ${pct(t.rivalShare)}`,
      pass: sens.share >= t.rivalShare,
    },
    {
      gate: 'No dominant strategy',
      value: dominant.length
        ? `dominant: ${dominant.join(', ')}`
        : meta.condorcet
          ? `${meta.condorcet} beats every rival head-to-head${meta.condorcetSignificant ? ' (all ≥ 2 SE)' : ''}`
          : 'none',
      target: 'none',
      pass: dominant.length === 0 && meta.condorcet === null,
    },
    {
      gate: 'Nash support (weight > 1%)',
      value: `${meta.support.length}: ${meta.support.map((s) => `${s.id} ${pct(s.p)}`).join(', ')}`,
      target: `≥ ${t.nashSupport}`,
      pass: meta.support.length >= t.nashSupport,
    },
    {
      gate: 'Nash support, robustness',
      value: `contenders within 2 SE: ${meta.contenders?.map((c) => c.id).join(', ') ?? '–'}; win-rate game support ${meta.winSupport?.length ?? '–'}`,
      target: `≥ ${t.nashSupport}`,
      pass: (meta.contenders?.length ?? 0) >= t.nashSupport,
      info: true,
    },
    {
      gate: 'Nash exploitability (solver check)',
      value: `${meta.exploitabilityRel.toExponential(1)} of max |payoff|`,
      target: '≈ 0',
      pass: meta.exploitabilityRel < 1e-6,
      info: true,
    },
    {
      gate: 'Intransitive 3-cycles',
      value: `${meta.cycles} (${meta.cyclesSignificant} with every edge ≥ 2 SE)`,
      target: 'some',
      pass: meta.cycles > 0,
      info: true,
    },
  ];
  if (cal) rows.push(calibrationRow(fmt, cal));
  return rows;
}

export async function runGates(o: GatesOptions): Promise<GatesResult> {
  const tournament = await runTournament({
    format: o.format,
    pool: o.pool,
    windows: o.windows,
    seeds: o.seeds.tournament,
    field: o.field,
    params: o.params,
    workers: o.workers,
    quiet: o.quiet ?? false,
  });
  const meta = analyzeGame(tournament.pool, tournament.payoff, tournament.se, tournament.winRate);
  const sessions = await runSessions({
    format: o.format,
    pool: o.pool,
    windows: o.windows,
    seeds: o.seeds.sessions,
    params: o.params,
    workers: o.workers,
    stats: true,
    quiet: o.quiet ?? false,
  });
  const skill = analyzeSkill(sessions, o.format.card ? { card: o.format.card } : {});
  const ref = o.ref === 'best' ? bestTrader(sessions, skill) : o.ref;
  const sensitivity = await runSensitivity({
    format: o.format,
    ref,
    pool: o.pool,
    fields: o.fields,
    windows: o.windows.slice(0, Math.max(2, Math.min(o.sensitivityWindows, o.windows.length))),
    seeds: o.seeds.sensitivity,
    params: o.params,
    workers: o.workers,
    quiet: o.quiet ?? false,
  });
  const calibration = calibrationFrom([sessions]);
  const rows = gateRows(o.format, meta, skill, sessions, sensitivity, calibration);
  return {
    kind: 'gates',
    created: new Date().toISOString(),
    format: o.format.id,
    pass: rows.every((r) => r.info || r.pass),
    rows,
    tournament,
    meta,
    sessions,
    skill,
    sensitivity,
    calibration,
  };
}
