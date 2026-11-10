/**
 * Balance lab CLI.  npm run lab -- <command> [options]
 *
 *   tournament  --format F --windows N [--seeds 2] [--ticks 720] [--workers 8] [--field] [--out file]
 *   meta        --in file
 *   skill       --format F [--windows 24] [--seeds 3]
 *   sensitivity --format F [--ref smart|maya|best|<id>] [--fields 16] [--windows 12] [--seeds 2]
 *   calibrate   [--format F] [--windows 16] [--seeds 2] [--gate]
 *   gates       --format F [--windows 24]          (exits non-zero on failure)
 *   report      [--out data/lab/report.html] [--fresh] [--fragment: no doc skeleton, for an Artifact]
 *   sweep       --format F --param street.kSigmaQ16 --values 32768,49152,65536 [--windows 16]
 *   bench       [--pits 1] [--runs 7] [--no-trace]
 *   news        [--days 120] [--seed 700000] [--sensitivity] [--llm provider:model,…] [--fixture 24] [--real]
 *               (the Newsroom fund on held-out news days; options in newsCli.ts)
 *
 * Common: --set path=value (engine params, repeatable or comma-separated),
 * --pool a,b,c (archetypes), --rivals a,b,c (replace the format's NPC field;
 * lab variants such as quinn~take are allowed, see VARIANTS in entrants.ts),
 * --source synth, --seed 1 (window draw), --workers 8 (0 = inline), --quiet.
 * Results go to data/lab/ (git-ignored).
 */
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { FormatDef } from '@tb/content';
import { benchMain } from './bench.ts';
import { type CalibrationResult, calibrationFrom } from './calibrate.ts';
import { format, poolFor } from './entrants.ts';
import { type GatesResult, runGates } from './gates.ts';
import { labPath, readJson, userPath, writeJson, writeText } from './io.ts';
import { analyzeGame } from './nash.ts';
import { describeOverrides, type Overrides, parseOverrides } from './overrides.ts';
import { closePool, DEFAULT_WORKERS } from './pool.ts';
import { buildReport } from './report.ts';
import { runSensitivity } from './sensitivity.ts';
import { makeSource, type WindowSpec } from './series.ts';
import { analyzeSkill, bestTrader, runSessions } from './sessions.ts';
import { usd } from './stats.ts';
import {
  calibrationSummary,
  gateTable,
  payoffSummary,
  sensitivitySummary,
  skillSummary,
  table,
} from './text.ts';
import { runTournament, type TournamentResult } from './tournament.ts';

const OPTIONS = {
  format: { type: 'string' },
  windows: { type: 'string' },
  seeds: { type: 'string' },
  ticks: { type: 'string', default: '720' },
  workers: { type: 'string', default: String(DEFAULT_WORKERS) },
  out: { type: 'string' },
  in: { type: 'string' },
  field: { type: 'boolean', default: false },
  pool: { type: 'string' },
  rivals: { type: 'string' },
  set: { type: 'string', multiple: true },
  source: { type: 'string', default: 'synth' },
  seed: { type: 'string', default: '1' },
  ref: { type: 'string' },
  fields: { type: 'string', default: '16' },
  gate: { type: 'boolean', default: false },
  fresh: { type: 'boolean', default: false },
  fragment: { type: 'boolean', default: false },
  param: { type: 'string' },
  values: { type: 'string' },
  quiet: { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
} as const;

type Values = ReturnType<typeof parse>['values'];

function parse(argv: string[]) {
  return parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
}

function int(v: string | undefined, def: number, name: string): number {
  if (v === undefined) return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`--${name} wants a non-negative integer, got "${v}"`);
  return n;
}

function rivalsOpt(v: Values): string[] | undefined {
  return v.rivals ? v.rivals.split(',').map((s) => s.trim()) : undefined;
}

function needFormat(v: Values): FormatDef {
  if (!v.format) throw new Error('--format is required (pit-fight | maker-cup)');
  return format(v.format, rivalsOpt(v));
}

function common(v: Values) {
  const params: Overrides = parseOverrides(v.set ?? []);
  const workers = int(v.workers, DEFAULT_WORKERS, 'workers');
  const pool = v.pool ? v.pool.split(',').map((s) => s.trim()) : undefined;
  return { params, workers, pool, quiet: v.quiet ?? false };
}

async function windows(v: Values, def: number): Promise<WindowSpec[]> {
  const n = int(v.windows, def, 'windows');
  if (n < 2) throw new Error('--windows must be at least 2');
  const ticks = int(v.ticks, 720, 'ticks');
  if (ticks < 130) throw new Error('--ticks must exceed the 120-tick end-of-window taper');
  return makeSource(v.source ?? 'synth', int(v.seed, 1, 'seed')).windows(n, ticks);
}

function header(cmd: string, params: Overrides): void {
  console.log(`lab ${cmd} · params: ${describeOverrides(params)}`);
}

async function cmdTournament(v: Values): Promise<number> {
  const fmt = needFormat(v);
  const c = common(v);
  header('tournament', c.params);
  const t = await runTournament({
    format: fmt,
    pool: poolFor(fmt, c.pool),
    windows: await windows(v, 24),
    seeds: int(v.seeds, 2, 'seeds'),
    field: v.field ?? false,
    params: c.params,
    workers: c.workers,
    quiet: c.quiet,
  });
  const out = v.out ? userPath(v.out) : labPath(`tournament-${fmt.id}.json`);
  writeJson(out, t);
  console.log(payoffSummary(t, analyzeGame(t.pool, t.payoff, t.se, t.winRate)));
  console.log(`saved ${out} (${(t.elapsedMs / 1000).toFixed(1)} s)`);
  return 0;
}

async function cmdMeta(v: Values): Promise<number> {
  if (!v.in) throw new Error('--in <tournament.json> is required');
  const raw = readJson<TournamentResult | GatesResult>(userPath(v.in));
  const t = raw.kind === 'gates' ? raw.tournament : raw;
  if (t?.kind !== 'tournament') throw new Error(`${v.in} is neither a tournament nor a gates result`);
  const meta = analyzeGame(t.pool, t.payoff, t.se, t.winRate);
  console.log(payoffSummary(t, meta));
  console.log('\nPayoff matrix ($ per match, row − column):');
  const short = t.pool.map((id) => id.slice(0, 7));
  console.log(
    table(
      [
        ['', ...short],
        ...t.pool.map((id, i) => [id, ...t.payoff[i]!.map((x, j) => (i === j ? '·' : usd(x)))]),
      ],
      ['l', ...t.pool.map(() => 'r' as const)],
    ),
  );
  return 0;
}

async function cmdSkill(v: Values): Promise<number> {
  const fmt = needFormat(v);
  const c = common(v);
  header('skill', c.params);
  const s = await runSessions({
    format: fmt,
    pool: poolFor(fmt, c.pool),
    windows: await windows(v, 24),
    seeds: int(v.seeds, 3, 'seeds'),
    params: c.params,
    workers: c.workers,
    quiet: c.quiet,
  });
  console.log(skillSummary(s, analyzeSkill(s)));
  return 0;
}

async function cmdSensitivity(v: Values): Promise<number> {
  const fmt = needFormat(v);
  const c = common(v);
  header('sensitivity', c.params);
  const pool = poolFor(fmt, c.pool);
  const ws = await windows(v, 12);
  let ref = v.ref ?? defaultRef(fmt);
  if (ref === 'best') {
    const s = await runSessions({
      format: fmt,
      pool,
      windows: ws,
      seeds: 2,
      params: c.params,
      workers: c.workers,
      quiet: c.quiet,
    });
    ref = bestTrader(s, analyzeSkill(s));
    console.log(`best archetype: ${ref}`);
  }
  const r = await runSensitivity({
    format: fmt,
    ref,
    pool,
    fields: int(v.fields, 16, 'fields'),
    windows: ws,
    seeds: int(v.seeds, 2, 'seeds'),
    params: c.params,
    workers: c.workers,
    quiet: c.quiet,
  });
  console.log(sensitivitySummary(r));
  return 0;
}

async function calibrate(v: Values, fmts: FormatDef[]): Promise<CalibrationResult> {
  const c = common(v);
  const ws = await windows(v, 16);
  const sessions = [];
  for (const fmt of fmts) {
    sessions.push(
      await runSessions({
        format: fmt,
        pool: poolFor(fmt, c.pool),
        windows: ws,
        seeds: int(v.seeds, 2, 'seeds'),
        params: c.params,
        workers: c.workers,
        stats: true,
        quiet: c.quiet,
      }),
    );
  }
  return calibrationFrom(sessions);
}

async function cmdCalibrate(v: Values): Promise<number> {
  const c = common(v);
  header('calibrate', c.params);
  const fmts = v.format
    ? [format(v.format, rivalsOpt(v))]
    : [format('maker-cup', rivalsOpt(v)), format('pit-fight', rivalsOpt(v))];
  const cal = await calibrate(v, fmts);
  const out = v.out ? userPath(v.out) : labPath('calibrate.json');
  writeJson(out, { ...cal, params: c.params });
  console.log(calibrationSummary(cal));
  console.log(`saved ${out}`);
  return v.gate && cal.violations > 0 ? 1 : 0;
}

/**
 * Reference playbook for the sensitivity experiment: Maya in field contests;
 * in a house contest Maya is part of the house, so the scripted skilled maker.
 */
function defaultRef(fmt: FormatDef): string {
  return fmt.contest === 'house' ? 'smart' : 'maya';
}

async function gates(v: Values, fmt: FormatDef, defWindows = 24): Promise<GatesResult> {
  const c = common(v);
  const ws = await windows(v, defWindows);
  // A house contest is judged on whole cards: at least two run-groups of seeds per window.
  const sessionSeeds = Math.max(int(v.seeds, 3, 'seeds'), fmt.card ? 2 * fmt.card.runs : 0);
  return runGates({
    format: fmt,
    pool: poolFor(fmt, c.pool),
    windows: ws,
    seeds: { tournament: 2, sessions: sessionSeeds, sensitivity: 2 },
    field: v.field ?? false,
    ref: v.ref ?? defaultRef(fmt),
    fields: int(v.fields, 16, 'fields'),
    sensitivityWindows: 12,
    params: c.params,
    workers: c.workers,
    quiet: c.quiet,
  });
}

async function cmdGates(v: Values): Promise<number> {
  const fmt = needFormat(v);
  const c = common(v);
  header('gates', c.params);
  const g = await gates(v, fmt);
  const out = v.out ? userPath(v.out) : labPath(`gates-${fmt.id}.json`);
  writeJson(out, { ...g, params: c.params });
  console.log(payoffSummary(g.tournament, g.meta));
  console.log();
  console.log(skillSummary(g.sessions, g.skill));
  console.log();
  console.log(sensitivitySummary(g.sensitivity));
  console.log();
  console.log(calibrationSummary(g.calibration));
  console.log();
  console.log(gateTable(fmt.id, g.rows));
  console.log(`\n${g.pass ? 'PASS' : 'FAIL'}: ${fmt.id} (saved ${out})`);
  return g.pass ? 0 : 1;
}

async function cmdReport(v: Values): Promise<number> {
  const c = common(v);
  const results: GatesResult[] = [];
  for (const id of ['maker-cup', 'pit-fight']) {
    const path = labPath(`gates-${id}.json`);
    if (!v.fresh && existsSync(path)) results.push(readJson<GatesResult>(path));
    else {
      console.log(`running gates for ${id}…`);
      const g = await gates(v, format(id));
      writeJson(path, { ...g, params: c.params });
      results.push(g);
    }
  }
  // Calibration from the gates' own sessions, so every number in the report shares one parameter set.
  const cal: CalibrationResult = {
    kind: 'calibration',
    created: new Date().toISOString(),
    formats: results.map((g) => g.format),
    market: Object.assign({}, ...results.map((g) => g.calibration.market)),
    checks: results.flatMap((g) => g.calibration.checks),
    violations: results.reduce((n, g) => n + g.calibration.violations, 0),
  };
  const out = v.out ? userPath(v.out) : labPath(v.fragment ? 'report.artifact.html' : 'report.html');
  writeText(out, buildReport(results, cal, { fragment: v.fragment ?? false }));
  for (const g of results) console.log(gateTable(g.format, g.rows), '\n');
  console.log(`wrote ${out}`);
  return 0;
}

async function cmdSweep(v: Values): Promise<number> {
  const fmt = needFormat(v);
  const c = common(v);
  if (!v.param || !v.values) throw new Error('sweep needs --param path and --values a,b,c');
  const vals = v.values.split(',').map((s) => s.trim());
  const rows: string[][] = [];
  for (const val of vals) {
    const params = { ...c.params, ...parseOverrides([`${v.param}=${val}`]) };
    console.log(`\n== ${v.param}=${val}`);
    const g = await gates({ ...v, set: Object.entries(params).map(([k, x]) => `${k}=${x}`) }, fmt, 16);
    const m = g.calibration.market[fmt.id]!;
    const mean = (id: string) => {
      const i = g.sessions.pool.indexOf(id);
      return i >= 0 ? usd(g.sessions.meanScore[i]!) : '';
    };
    const med = g.calibration.checks.find((k) => k.name.includes('median fund'))?.data?.mean ?? Number.NaN;
    rows.push([
      val,
      g.skill.icc.toFixed(2),
      `${(g.skill.topVsMedian.winRate * 100).toFixed(0)}%`,
      `${(g.sensitivity.share * 100).toFixed(0)}%`,
      `${g.meta.support.length} ${g.meta.support.map((x) => x.id).join('/')}`,
      `${m.halfBps.toFixed(1)}/${m.sigmaBps.toFixed(1)}`,
      `${m.devP50.toFixed(1)}/${m.devP95.toFixed(1)}`,
      mean('smart'),
      mean('maya'),
      mean('larry'),
      mean('wade'),
      mean('quinn'),
      mean('sniper'),
      mean('mo'),
      usd(med),
      g.pass ? 'PASS' : 'FAIL',
    ]);
  }
  console.log(`\nSweep ${v.param} (${fmt.id}, ${describeOverrides(c.params)} otherwise)`);
  console.log(
    table(
      [
        [
          'value',
          'ICC',
          'top>med',
          'field',
          'nash',
          'half/σ bps',
          '|px−R| p50/p95',
          'smart',
          'maya',
          'larry',
          'wade',
          'quinn',
          'sniper',
          'mo',
          'median fund',
          'gates',
        ],
        ...rows,
      ],
      ['r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'l'],
    ),
  );
  return 0;
}

const USAGE = `usage: npm run lab -- <tournament|meta|skill|sensitivity|calibrate|gates|report|sweep|bench|news> [options]
see tools/lab/src/cli.ts for the options of each command`;

export async function main(argv: string[]): Promise<number> {
  const cmd = argv[0];
  if (cmd === 'bench') return benchMain(argv.slice(1));
  // Loaded on demand: the news lab pulls in the server's model gateway, which no other command needs.
  if (cmd === 'news') return (await import('./newsCli.ts')).newsMain(argv.slice(1));
  const { values, positionals } = parse(argv.slice(1));
  if (!cmd || values.help || positionals.length) {
    console.log(USAGE);
    return cmd ? 0 : 1;
  }
  switch (cmd) {
    case 'tournament':
      return cmdTournament(values);
    case 'meta':
      return cmdMeta(values);
    case 'skill':
      return cmdSkill(values);
    case 'sensitivity':
      return cmdSensitivity(values);
    case 'calibrate':
      return cmdCalibrate(values);
    case 'gates':
      return cmdGates(values);
    case 'report':
      return cmdReport(values);
    case 'sweep':
      return cmdSweep(values);
    default:
      console.error(`unknown command "${cmd}"\n${USAGE}`);
      return 1;
  }
}

if (import.meta.main) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 2;
  } finally {
    await closePool();
  }
}
