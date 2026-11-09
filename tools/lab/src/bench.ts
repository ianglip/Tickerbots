/**
 * Engine benchmark: a full 4,680-tick session with 8 funds × 2 units (a
 * Scalper and a Maker each, all compiled NPC playbooks recording decision
 * traces, as the live league will) per pit. Budget: ≤ 150 ms per pit in Node
 * (docs/design.md, M3). Prints the timing and exits non-zero over budget.
 *
 *   npm run bench [-- --pits 1 --runs 9 --no-trace]
 */
import { parseArgs } from 'node:util';
import { RIVALS } from '@tb/content';
import {
  type FundConfig,
  Match,
  REGULAR_TICKS,
  results,
  type SynthSymbol,
  synthSeries,
  UNITS_PER_DOLLAR,
} from '@tb/engine';
import { compile, controllerFor } from '@tb/playbook';

export const BUDGET_MS_PER_PIT = 150;

export interface BenchResult {
  pits: number;
  funds: number;
  units: number;
  ticks: number;
  runs: number[];
  minMs: number;
  medianMs: number;
  perPitMs: number;
  usPerTick: number;
  pass: boolean;
}

export function benchMatch(pits: number, trace: boolean): Match {
  const symbols: SynthSymbol[] = Array.from({ length: pits }, (_, p) => ({
    symbol: `P${p}`,
    price: 2_000_000 + p * 1_370_000,
    volumePerTick: 12_000 + p * 3_000,
    sigmaPpm: 250 + (p % 4) * 50,
  }));
  const series = synthSeries({ seed: 4_680, ticks: REGULAR_TICKS, symbols });
  const scalpers = RIVALS.filter((r) => r.cls === 'scalper').map((r) => compile(r.playbook));
  const makers = RIVALS.filter((r) => r.cls === 'maker').map((r) => compile(r.playbook));
  const capital = 1_000_000 * UNITS_PER_DOLLAR;
  const funds: FundConfig[] = [];
  for (let p = 0; p < pits; p++) {
    for (let f = 0; f < 8; f++) {
      funds.push({
        name: `p${p}f${f}`,
        units: [
          {
            name: `p${p}f${f} scalper`,
            cls: 'scalper',
            pit: p,
            capital,
            controller: controllerFor(scalpers[f % scalpers.length]!, trace),
          },
          {
            name: `p${p}f${f} maker`,
            cls: 'maker',
            pit: p,
            capital,
            controller: controllerFor(makers[f % makers.length]!, trace),
          },
        ],
      });
    }
  }
  return new Match({ seed: 4_680, series, pits: symbols.map((s) => ({ symbol: s.symbol })), funds });
}

export function runBench(
  opts: { pits?: number; runs?: number; warmup?: number; trace?: boolean } = {},
): BenchResult {
  const pits = opts.pits ?? 1;
  const trace = opts.trace ?? true;
  const runs: number[] = [];
  const total = (opts.warmup ?? 2) + (opts.runs ?? 7);
  let hash = -1;
  for (let k = 0; k < total; k++) {
    const m = benchMatch(pits, trace);
    const t0 = performance.now();
    m.run();
    results(m);
    const ms = performance.now() - t0;
    if (hash >= 0 && m.hash !== hash) throw new Error('bench: non-deterministic session hash');
    hash = m.hash;
    if (k >= (opts.warmup ?? 2)) runs.push(ms);
  }
  const sorted = runs.slice().sort((a, b) => a - b);
  const medianMs = sorted[Math.floor(sorted.length / 2)]!;
  return {
    pits,
    funds: 8 * pits,
    units: 16 * pits,
    ticks: REGULAR_TICKS,
    runs,
    minMs: sorted[0]!,
    medianMs,
    perPitMs: medianMs / pits,
    usPerTick: (medianMs * 1000) / REGULAR_TICKS,
    pass: medianMs / pits <= BUDGET_MS_PER_PIT,
  };
}

export function benchMain(argv: string[]): number {
  const { values } = parseArgs({
    args: argv,
    options: {
      pits: { type: 'string', default: '1' },
      runs: { type: 'string', default: '7' },
      'no-trace': { type: 'boolean', default: false },
    },
  });
  const r = runBench({ pits: Number(values.pits), runs: Number(values.runs), trace: !values['no-trace'] });
  console.log(
    `bench: ${r.ticks}-tick session, ${r.pits} pit(s) × 8 funds × 2 units (compiled NPC playbooks, traces ${values['no-trace'] ? 'off' : 'on'})`,
  );
  console.log(
    `  median ${r.medianMs.toFixed(1)} ms, min ${r.minMs.toFixed(1)} ms over ${r.runs.length} runs (${r.usPerTick.toFixed(1)} µs/tick)`,
  );
  console.log(
    `  ${r.perPitMs.toFixed(1)} ms per pit vs budget ${BUDGET_MS_PER_PIT} ms: ${r.pass ? 'PASS' : 'FAIL'}`,
  );
  return r.pass ? 0 : 1;
}

if (import.meta.main) process.exitCode = benchMain(process.argv.slice(2));
