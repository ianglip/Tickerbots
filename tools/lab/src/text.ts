/** Plain-text tables for the terminal. */
import type { CalibrationResult } from './calibrate.ts';
import type { GateRow } from './gates.ts';
import type { MetaAnalysis } from './nash.ts';
import type { SensitivityResult } from './sensitivity.ts';
import type { SessionsResult, SkillAnalysis } from './sessions.ts';
import { usd } from './stats.ts';
import type { TournamentResult } from './tournament.ts';

export function table(rows: string[][], align?: ('l' | 'r')[]): string {
  const widths: number[] = [];
  for (const r of rows) {
    for (let i = 0; i < r.length; i++) widths[i] = Math.max(widths[i] ?? 0, [...r[i]!].length);
  }
  return rows
    .map((r) =>
      r
        .map((c, i) => {
          const pad = ' '.repeat(Math.max(0, widths[i]! - [...c].length));
          return (align?.[i] ?? 'l') === 'r' ? pad + c : c + pad;
        })
        .join('  ')
        .trimEnd(),
    )
    .join('\n');
}

/** The same rows as a Markdown table; the first row is the header. */
export function mdTable(rows: string[][], align?: ('l' | 'r')[]): string {
  const cell = (c: string) => c.replaceAll('|', '\\|');
  const line = (r: string[]) => `| ${r.map(cell).join(' | ')} |`;
  const rule = rows[0]!.map((_, i) => ((align?.[i] ?? 'l') === 'r' ? '---:' : ':---'));
  return [line(rows[0]!), `| ${rule.join(' | ')} |`, ...rows.slice(1).map(line)].join('\n');
}

const pct = (x: number, d = 0) => `${(x * 100).toFixed(d)}%`;

export function gateTable(fmt: string, rows: GateRow[]): string {
  const body = rows.map((r) => [
    r.info ? (r.pass ? 'ok' : 'note') : r.pass ? 'PASS' : 'FAIL',
    r.gate,
    r.value,
    r.target,
  ]);
  return `Gates: ${fmt}\n${table([['', 'gate', 'value', 'target'], ...body])}`;
}

export function payoffSummary(t: TournamentResult, meta: MetaAnalysis): string {
  const out: string[] = [];
  out.push(
    `Tournament ${t.format}: ${t.pool.length} entrants, ${t.windows.length} windows × ${t.seeds} seeds = ${t.matches} matches per pair; background: ${t.field.length ? `Street, retail + ${t.field.join(', ')}` : 'Street + retail only'}`,
  );
  const idx = new Map(t.pool.map((id, i) => [id, i]));
  const rows = meta.ranking.map((r) => {
    const i = idx.get(r.id)!;
    const best = t.payoff[i]!.map((v, j) => ({ v, j })).filter((x) => x.j !== i);
    best.sort((a, b) => b.v - a.v);
    const prey = best[0]!;
    const pred = best[best.length - 1]!;
    return [
      r.id,
      pct(meta.mixture[i]!, 1),
      usd(r.vsNash),
      usd(r.meanPayoff),
      `${r.wins}/${t.pool.length - 1}`,
      usd(t.score[i]!),
      `${t.pool[prey.j]} ${usd(prey.v)}`,
      `${t.pool[pred.j]} ${usd(pred.v)}`,
    ];
  });
  out.push(
    table(
      [
        ['entrant', 'nash', 'vs nash', 'mean payoff', 'wins', 'h2h score', 'best matchup', 'worst matchup'],
        ...rows,
      ],
      ['l', 'r', 'r', 'r', 'r', 'r', 'l', 'l'],
    ),
  );
  out.push(
    `Nash support (>1%): ${meta.support.map((s) => `${s.id} ${pct(s.p, 1)}`).join(', ') || 'none'}; entropy ${meta.entropyBits.toFixed(2)} bits (effective ${meta.effectiveSupport.toFixed(1)}); exploitability ${meta.exploitability.toExponential(1)} (${meta.exploitabilityRel.toExponential(1)} of max |payoff|)`,
  );
  const sup = (xs?: { id: string; p: number }[]) =>
    xs ? xs.map((s) => `${s.id} ${pct(s.p, 0)}`).join(', ') || 'none' : 'n/a';
  out.push(
    `Robustness: contenders within 2 SE of the Nash value: ${meta.contenders?.map((c) => c.id).join(', ') ?? 'n/a'}; win-rate game support: ${sup(meta.winSupport)}`,
  );
  out.push(
    `Dominance: strictly dominant ${meta.strictlyDominant.join(', ') || 'none'}; weakly dominant ${meta.weaklyDominant.join(', ') || 'none'}; beats-all ${meta.condorcet ?? 'none'}; strictly dominated ${meta.dominated.map((d) => `${d.id}<${d.by}`).join(', ') || 'none'}`,
  );
  out.push(
    `Intransitive 3-cycles: ${meta.cycles} (${meta.cyclesSignificant} with all edges ≥ 2 SE)${
      meta.cycleExamples.length
        ? `, e.g. ${meta.cycleExamples
            .slice(0, 4)
            .map((c) => `${c[0]}>${c[1]}>${c[2]}>${c[0]}`)
            .join('; ')}`
        : ''
    }`,
  );
  return out.join('\n');
}

export function skillSummary(s: SessionsResult, k: SkillAnalysis): string {
  const out: string[] = [];
  out.push(
    `Skill vs luck ${s.format}: ${s.pool.length} archetypes × ${s.windows.length} windows × ${s.seeds} seeds vs field ${s.field.join(', ')}`,
  );
  const idx = new Map(s.pool.map((id, i) => [id, i]));
  out.push(
    table(
      [
        [
          'archetype',
          'mean score',
          'spread',
          'swept',
          'take',
          'weather',
          'fees-reb',
          'close',
          'risk',
          'oblig',
        ],
        ...k.ranking.map((r) => {
          const i = idx.get(r.id)!;
          const sp = s.split[i]!;
          return [
            r.id,
            usd(r.mean),
            usd(sp.spread),
            usd(sp.swept),
            usd(sp.take),
            usd(sp.weather),
            usd(sp.rebates - sp.fees),
            usd(-sp.closeFees),
            usd(-s.risk[i]!),
            s.obligationBps[i]! >= 0 ? pct(s.obligationBps[i]! / 10_000) : '',
          ];
        }),
      ],
      ['l', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r'],
    ),
  );
  const c = k.components;
  const tot = Object.values(c).reduce((a, b) => a + b, 0) || 1;
  out.push(
    `Variance shares: ${Object.entries(c)
      .map(([n, v]) => `${n} ${pct(v / tot)}`)
      .join(', ')}`,
  );
  const tv = k.topVsMedian;
  out.push(
    `ICC (strategy share within a session, $) ${k.icc.toFixed(3)}; incl. common window/seed shifts ${k.iccTotal.toFixed(3)}; risk-scaled ${k.iccScaled.toFixed(3)}; ranks ${k.iccRank.toFixed(3)}; scored over 8 retail seeds ${k.iccSeeds8.toFixed(3)}`,
  );
  out.push(
    `Top archetype ${tv.top} beats the session median ${pct(tv.winRate)} of ${tv.sessions} sessions [95% ${pct(tv.ci[0])}–${pct(tv.ci[1])}]; wins a best-of-5 ${pct(tv.bestOf5)} [${pct(tv.bestOf5Ci[0])}–${pct(tv.bestOf5Ci[1])}] (${tv.reps} bootstrap reps)`,
  );
  return out.join('\n');
}

export function sensitivitySummary(r: SensitivityResult): string {
  const c = r.components;
  const tot = Object.values(c).reduce((a, b) => a + b, 0) || 1;
  return [
    `Rival sensitivity ${r.format}: ref ${r.ref}, ${r.fieldConfigs.length} fields × ${r.windows.length} windows × ${r.seeds} seeds`,
    `Field share of ${r.ref}'s score variance: ${pct(r.share)} (systematic field + field×window ${pct(r.systematic)})`,
    `Components: ${Object.entries(c)
      .map(([n, v]) => `${n} ${pct(v / tot)}`)
      .join(', ')}`,
    `Mean score by field: ${r.fieldMeans.map((m, f) => `${f}:${usd(m)}`).join(' ')}`,
  ].join('\n');
}

export function calibrationSummary(c: CalibrationResult): string {
  const out: string[] = [];
  for (const [fmt, m] of Object.entries(c.market)) {
    out.push(
      table(
        [
          [`market (${fmt})`, ''],
          ['|fill px − R| p50 / p95, all fills', `${m.devP50.toFixed(2)} / ${m.devP95.toFixed(2)} bps`],
          [
            '|fill px − R| p50 / p95, player fills',
            `${m.devPlayerP50.toFixed(2)} / ${m.devPlayerP95.toFixed(2)} bps`,
          ],
          [
            '|fill px − R| p50 / p95 in half-spreads',
            `${m.devHalfP50.toFixed(2)} / ${m.devHalfP95.toFixed(2)}`,
          ],
          [
            'Street half-spread vs per-tick σ',
            `${m.halfBps.toFixed(2)} bps vs ${m.sigmaBps.toFixed(2)} bps (EMA; realised ${m.realizedSigmaBps.toFixed(2)}); half/σ ${m.halfOverSigma.toFixed(2)}; floor binds ${pct(m.floorShare)} of ticks`,
          ],
          [
            'Retail share of virtual volume',
            `${pct(m.retailShare)}; ${pct(m.retailParticipation, 2)} of real volume; ${pct(m.retailToPlayers)} of it filled by player quotes`,
          ],
          ['Bot takes share of virtual volume', pct(m.botTakeShare)],
          [
            'Arb sweep rate',
            `${pct(m.sweepShare, 1)} of player passive shares; ${m.sweepsPer100Ticks.toFixed(2)} sweeps / 100 ticks`,
          ],
        ],
        ['l', 'l'],
      ),
    );
  }
  out.push(
    table([
      ['', 'check', 'value', 'target'],
      ...c.checks.map((k) => [k.ok ? 'ok' : 'VIOLATION', k.name, k.value, k.target]),
    ]),
  );
  out.push(`${c.violations} violation(s)`);
  return out.join('\n\n');
}
