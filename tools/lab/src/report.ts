/**
 * Static HTML report with inline SVG: gate tables, payoff heatmaps, Nash
 * mixtures, P&L splits per archetype, skill/luck and calibration numbers.
 * Self-contained (no network), light and dark themes, a table view behind
 * every chart, and a tiny tooltip script for hover/focus.
 */
import type { CalibrationResult, Check } from './calibrate.ts';
import type { GateRow, GatesResult } from './gates.ts';
import { describeOverrides } from './overrides.ts';
import { describeWindow } from './series.ts';

// ── Colour ──────────────────────────────────────────────────────────────────

type Lab = [number, number, number];

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(c: number): number {
  const v = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  return Math.min(1, Math.max(0, v));
}

function hexToOklab(hex: string): Lab {
  const n = Number.parseInt(hex.slice(1), 16);
  const r = srgbToLinear(((n >> 16) & 255) / 255);
  const g = srgbToLinear(((n >> 8) & 255) / 255);
  const b = srgbToLinear((n & 255) / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToHex([L, a, b]: Lab): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return `#${rgb
    .map((c) =>
      Math.round(linearToSrgb(c) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/** `steps` colours from the neutral midpoint (exclusive) to the pole (inclusive), mixed in OKLab. */
function arm(mid: string, pole: string, steps: number): string[] {
  const a = hexToOklab(mid);
  const b = hexToOklab(pole);
  return Array.from({ length: steps }, (_, i) => {
    const t = (i + 1) / steps;
    return oklabToHex([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
  });
}

const ARM = 5;
/** Diverging blue (row ahead) ↔ red (row behind) around a neutral gray; reference palette poles. */
const DIVERGING = {
  light: { mid: '#f0efec', pos: arm('#f0efec', '#256abf', ARM), neg: arm('#f0efec', '#c8322f', ARM) },
  dark: { mid: '#383835', pos: arm('#383835', '#5598e7', ARM), neg: arm('#383835', '#e66767', ARM) },
};

/** Categorical slots 1–6 of the reference palette (validated adjacent, both modes). */
const SERIES = {
  light: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300'],
  dark: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300'],
};

function tokens(mode: 'light' | 'dark'): string {
  const d = DIVERGING[mode];
  const L = mode === 'light';
  const v: Record<string, string> = {
    'color-scheme': mode,
    '--page': L ? '#f9f9f7' : '#0d0d0d',
    '--surface': L ? '#fcfcfb' : '#1a1a19',
    '--ink': L ? '#0b0b0b' : '#f0efec',
    '--ink-2': L ? '#52514e' : '#c3c2b7',
    '--muted': '#898781',
    '--grid': L ? '#e1e0d9' : '#2c2c2a',
    '--axis': L ? '#c3c2b7' : '#383835',
    '--border': L ? 'rgba(11,11,11,0.10)' : 'rgba(255,255,255,0.10)',
    '--good': '#0ca30c',
    '--good-text': L ? '#006300' : '#0ca30c',
    '--critical': '#d03b3b',
    '--warning': '#fab219',
    '--d-0': d.mid,
  };
  SERIES[mode].forEach((c, i) => {
    v[`--s${i + 1}`] = c;
  });
  d.pos.forEach((c, i) => {
    v[`--d-p${i + 1}`] = c;
  });
  d.neg.forEach((c, i) => {
    v[`--d-n${i + 1}`] = c;
  });
  return Object.entries(v)
    .map(([k, x]) => `${k}: ${x};`)
    .join(' ');
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Compact dollars: $812, -$4.2K, $1.3M. */
function money(x: number): string {
  if (!Number.isFinite(x)) return '–';
  const a = Math.abs(x);
  const sign = x < 0 ? '−' : '';
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${sign}$${(a / 1e3).toFixed(0)}K`;
  if (a >= 1e3) return `${sign}$${(a / 1e3).toFixed(1)}K`;
  return `${sign}$${a.toFixed(0)}`;
}

const pct = (x: number, d = 0) => (Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : '–');
/** Two decimals, tolerating fields missing from older result files. */
const f2 = (x: number | undefined) => (x !== undefined && Number.isFinite(x) ? x.toFixed(2) : '–');

/** Round a positive span up to 1, 2 or 5 × 10^k. */
function niceCeil(x: number): number {
  if (x <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(x));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= x) return m * p;
  return 10 * p;
}

function ticks(lo: number, hi: number, n = 5): number[] {
  const step = niceCeil((hi - lo) / n);
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.abs(v) < 1e-9 ? 0 : v);
  return out;
}

function status(pass: boolean, info = false): string {
  if (info) return `<span class="st ${pass ? 'st-ok' : 'st-note'}">${pass ? '✓ ok' : 'ⓘ note'}</span>`;
  return `<span class="st ${pass ? 'st-pass' : 'st-fail'}">${pass ? '✓ PASS' : '✕ FAIL'}</span>`;
}

// ── Sections ────────────────────────────────────────────────────────────────

function gateTable(rows: GateRow[]): string {
  return `<table class="data gates"><thead><tr><th></th><th>Gate</th><th>Value</th><th>Target</th></tr></thead><tbody>${rows
    .map(
      (r) =>
        `<tr${r.info ? ' class="info"' : ''}><td>${status(r.pass, r.info)}</td><td>${esc(r.gate)}</td><td>${esc(r.value)}</td><td class="nowrap">${esc(r.target)}</td></tr>`,
    )
    .join('')}</tbody></table>`;
}

function heatmap(g: GatesResult): string {
  const t = g.tournament;
  const order = g.meta.ranking.map((r) => t.pool.indexOf(r.id));
  const n = order.length;
  const cell = 28;
  const left = 92;
  const longest = Math.max(...t.pool.map((id) => id.length));
  // Column labels are rotated 60°: they need about sin(60°) × their length of headroom.
  const top = 16 + Math.ceil(longest * 6.2 * 0.87);
  const W = left + n * cell + 8;
  const H = top + n * cell + 8;
  const off = t.payoff.flatMap((row, i) => row.filter((_, j) => j !== i).map(Math.abs)).sort((a, b) => a - b);
  const cap = niceCeil(off[Math.floor(0.9 * (off.length - 1))] ?? 1);
  const cls = (v: number) => {
    const k = Math.min(ARM, Math.ceil((Math.abs(v) / cap) * ARM - 1e-9));
    return k <= 0 ? 'd-0' : `${v > 0 ? 'd-p' : 'd-n'}${k}`;
  };
  const parts: string[] = [];
  order.forEach((i, r) => {
    parts.push(
      `<text class="lbl" x="${left - 6}" y="${top + r * cell + cell / 2 + 4}" text-anchor="end">${esc(t.pool[i]!)}</text>`,
    );
    parts.push(
      `<text class="lbl" transform="translate(${left + r * cell + cell / 2 + 4},${top - 6}) rotate(-60)">${esc(t.pool[i]!)}</text>`,
    );
  });
  order.forEach((i, r) => {
    order.forEach((j, c) => {
      const x = left + c * cell + 1;
      const y = top + r * cell + 1;
      if (i === j) {
        parts.push(`<rect class="diag" x="${x}" y="${y}" width="${cell - 2}" height="${cell - 2}" rx="2"/>`);
        return;
      }
      const v = t.payoff[i]![j]!;
      const se = t.se[i]![j]!;
      const sig = Math.abs(v) >= 2 * se;
      const tip = `${t.pool[i]} vs ${t.pool[j]}: ${money(v)} ± ${money(se)} per match; ${t.pool[i]} wins ${pct(t.winRate[i]![j]!)}`;
      parts.push(
        `<rect class="cell ${cls(v)}" x="${x}" y="${y}" width="${cell - 2}" height="${cell - 2}" rx="2" tabindex="0" data-tip="${esc(tip)}"/>`,
      );
      if (!sig)
        parts.push(`<circle class="ns" cx="${x + (cell - 2) / 2}" cy="${y + (cell - 2) / 2}" r="2"/>`);
    });
  });
  const legend = [
    ...Array.from({ length: ARM }, (_, k) => `d-n${ARM - k}`),
    'd-0',
    ...Array.from({ length: ARM }, (_, k) => `d-p${k + 1}`),
  ]
    .map((c) => `<span class="sw ${c}"></span>`)
    .join('');
  return `<figure class="chart">
<figcaption><b>Head-to-head payoff</b> · row score − column score per match, ordered by payoff against the Nash mixture. Blue: row ahead, red: row behind; a dot marks a cell within 2 SE of zero.</figcaption>
<svg viewBox="0 0 ${W} ${H}" style="max-width:${W}px" role="img" aria-label="Payoff heatmap for ${esc(t.format)}">${parts.join('')}</svg>
<div class="legend scale"><span>row behind ${money(-cap)}</span>${legend}<span>${money(cap)} row ahead</span></div>
</figure>`;
}

function hbars(
  title: string,
  caption: string,
  items: { label: string; value: number; tip: string; text: string }[],
  max: number,
): string {
  const rowH = 22;
  const left = 96;
  const right = 64;
  const plot = 300;
  const W = left + plot + right;
  const H = items.length * rowH + 8;
  const parts = items.map((it, k) => {
    const y = 4 + k * rowH;
    const w = max > 0 ? Math.max(0, (it.value / max) * plot) : 0;
    const bar =
      w > 0
        ? `<path class="bar s1" d="${barPath(left, y + 5, w, 12)}" tabindex="0" data-tip="${esc(it.tip)}"/>`
        : '';
    return `<text class="lbl" x="${left - 6}" y="${y + 15}" text-anchor="end">${esc(it.label)}</text><line class="base" x1="${left}" x2="${left}" y1="${y + 2}" y2="${y + rowH - 2}"/>${bar}<text class="val" x="${left + w + 6}" y="${y + 15}">${esc(it.text)}</text>`;
  });
  return `<figure class="chart"><figcaption><b>${esc(title)}</b> · ${esc(caption)}</figcaption>
<svg viewBox="0 0 ${W} ${H}" style="max-width:${W}px" role="img" aria-label="${esc(title)}">${parts.join('')}</svg></figure>`;
}

/** A horizontal bar from x0 with a 4px rounded data end (square at the baseline). */
function barPath(x0: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w, h / 2);
  return `M${x0},${y}h${w - r}q${r},0 ${r},${r}v${h - 2 * r}q0,${r} ${-r},${r}h${-(w - r)}z`;
}

const SPLIT_PARTS = [
  { key: 'spread', label: 'Spread' },
  { key: 'swept', label: 'Swept' },
  { key: 'take', label: 'Take' },
  { key: 'weather', label: 'Weather' },
  { key: 'fees', label: 'Fees net of rebates' },
  { key: 'risk', label: 'Risk charge' },
] as const;

function splitChart(g: GatesResult): string {
  const s = g.sessions;
  const order = g.skill.ranking.map((r) => s.pool.indexOf(r.id));
  const rows = order.map((i) => {
    const sp = s.split[i]!;
    return {
      id: s.pool[i]!,
      score: s.meanScore[i]!,
      parts: [sp.spread, sp.swept, sp.take, sp.weather, sp.rebates - sp.fees - sp.closeFees, -s.risk[i]!],
    };
  });
  let lo = 0;
  let hi = 0;
  for (const r of rows) {
    lo = Math.min(
      lo,
      r.parts.filter((v) => v < 0).reduce((a, b) => a + b, 0),
      r.score,
    );
    hi = Math.max(
      hi,
      r.parts.filter((v) => v > 0).reduce((a, b) => a + b, 0),
      r.score,
    );
  }
  const tk = ticks(lo, hi, 6);
  lo = Math.min(lo, tk[0]!);
  hi = Math.max(hi, tk[tk.length - 1]!);
  const left = 96;
  const plot = 560;
  const rowH = 24;
  const top = 8;
  const W = left + plot + 16;
  const H = top + rows.length * rowH + 28;
  const x = (v: number) => left + ((v - lo) / (hi - lo)) * plot;
  const parts: string[] = [];
  for (const v of tk) {
    parts.push(`<line class="grid" x1="${x(v)}" x2="${x(v)}" y1="${top}" y2="${top + rows.length * rowH}"/>`);
    parts.push(
      `<text class="tick" x="${x(v)}" y="${top + rows.length * rowH + 16}" text-anchor="middle">${money(v)}</text>`,
    );
  }
  parts.push(`<line class="axis" x1="${x(0)}" x2="${x(0)}" y1="${top}" y2="${top + rows.length * rowH}"/>`);
  rows.forEach((r, k) => {
    const y = top + k * rowH + 5;
    parts.push(`<text class="lbl" x="${left - 6}" y="${y + 11}" text-anchor="end">${esc(r.id)}</text>`);
    let pos = 0;
    let neg = 0;
    r.parts.forEach((v, c) => {
      if (Math.abs(v) < 1e-9) return;
      const a = v > 0 ? pos : neg;
      const b = a + v;
      if (v > 0) pos = b;
      else neg = b;
      const x0 = Math.min(x(a), x(b));
      const w = Math.abs(x(b) - x(a));
      // 2px surface gap between touching segments: trim 1px off each end.
      const gx = x0 + 1;
      const gw = Math.max(0, w - 2);
      if (gw <= 0) return;
      const tip = `${r.id} · ${SPLIT_PARTS[c]!.label}: ${money(v)} per session`;
      parts.push(
        `<rect class="seg s${c + 1}" x="${gx}" y="${y}" width="${gw}" height="14" rx="1.5" tabindex="0" data-tip="${esc(tip)}"/>`,
      );
    });
    parts.push(
      `<circle class="score" cx="${x(r.score)}" cy="${y + 7}" r="4.5" tabindex="0" data-tip="${esc(`${r.id} · score ${money(r.score)} per session`)}"/>`,
    );
  });
  const legend = SPLIT_PARTS.map(
    (p, c) => `<span class="key"><span class="sw s${c + 1}"></span>${esc(p.label)}</span>`,
  ).join('');
  return `<figure class="chart wide"><figcaption><b>Where the money comes from</b> · mean P&amp;L split per session in the format's own rival field; ● = score (P&amp;L − risk charge)</figcaption>
<div class="legend">${legend}<span class="key"><span class="dot"></span>Score</span></div>
<svg viewBox="0 0 ${W} ${H}" style="max-width:${W}px" role="img" aria-label="P&amp;L split per archetype">${parts.join('')}</svg></figure>`;
}

function splitTable(g: GatesResult): string {
  const s = g.sessions;
  const head = ['Archetype', 'Score', ...SPLIT_PARTS.map((p) => p.label), 'Obligation'];
  const body = g.skill.ranking.map((r) => {
    const i = s.pool.indexOf(r.id);
    const sp = s.split[i]!;
    const cells = [
      money(s.meanScore[i]!),
      money(sp.spread),
      money(sp.swept),
      money(sp.take),
      money(sp.weather),
      money(sp.rebates - sp.fees - sp.closeFees),
      money(-s.risk[i]!),
      s.obligationBps[i]! >= 0 ? pct(s.obligationBps[i]! / 10_000) : '',
    ];
    return `<tr><td>${esc(r.id)}</td>${cells.map((c) => `<td class="num">${c}</td>`).join('')}</tr>`;
  });
  return `<details><summary>Table: P&amp;L split per archetype</summary><table class="data"><thead><tr>${head
    .map((h) => `<th>${esc(h)}</th>`)
    .join('')}</tr></thead><tbody>${body.join('')}</tbody></table></details>`;
}

function payoffTable(g: GatesResult): string {
  const t = g.tournament;
  const order = g.meta.ranking.map((r) => t.pool.indexOf(r.id));
  const head = `<tr><th></th>${order.map((j) => `<th>${esc(t.pool[j]!)}</th>`).join('')}</tr>`;
  const body = order
    .map(
      (i) =>
        `<tr><td>${esc(t.pool[i]!)}</td>${order
          .map((j) => `<td class="num">${i === j ? '·' : money(t.payoff[i]![j]!)}</td>`)
          .join('')}</tr>`,
    )
    .join('');
  return `<details><summary>Table: payoff matrix ($ per match, row − column)</summary><div class="scroll"><table class="data">${head}${body}</table></div></details>`;
}

function tiles(g: GatesResult): string {
  const k = g.skill;
  const tv = k.topVsMedian;
  const sens = g.sensitivity;
  const tile = (label: string, value: string, sub: string) =>
    `<div class="tile"><div class="tl">${esc(label)}</div><div class="tv">${esc(value)}</div><div class="ts">${esc(sub)}</div></div>`;
  return `<div class="tiles">${[
    tile(
      'Strategy share (ICC)',
      k.icc.toFixed(2),
      `risk-scaled ${f2(k.iccScaled)} · ranks ${f2(k.iccRank)} · 8 seeds ${f2(k.iccSeeds8)}`,
    ),
    tile(
      `${tv.top} beats the median`,
      pct(tv.winRate),
      `95% ${pct(tv.ci[0])}–${pct(tv.ci[1])} · ${tv.sessions} sessions`,
    ),
    tile('Wins a best-of-5', pct(tv.bestOf5), `vs the session median`),
    tile(`Field share (${sens.ref})`, pct(sens.share), `systematic ${pct(sens.systematic)}`),
    tile('Nash support', String(g.meta.support.length), `entropy ${g.meta.entropyBits.toFixed(2)} bits`),
    tile('3-cycles', String(g.meta.cycles), `${g.meta.cyclesSignificant} at ≥ 2 SE`),
  ].join('')}</div>`;
}

function varianceChart(title: string, comps: Record<string, number>): string {
  const total = Object.values(comps).reduce((a, b) => a + b, 0) || 1;
  const items = Object.entries(comps).map(([k, v]) => ({
    label: k,
    value: v / total,
    tip: `${k}: ${pct(v / total, 1)} of variance`,
    text: pct(v / total),
  }));
  return hbars(title, 'share of score variance by source', items, 1);
}

function formatSection(g: GatesResult): string {
  const t = g.tournament;
  const nashItems = g.meta.ranking.map((r) => {
    const i = t.pool.indexOf(r.id);
    const p = g.meta.mixture[i]!;
    return {
      label: r.id,
      value: p,
      tip: `${r.id}: Nash weight ${pct(p, 1)}; vs the mixture ${money(r.vsNash)} per match`,
      text: p > 0.0005 ? pct(p, p < 0.1 ? 1 : 0) : '0',
    };
  });
  const bg = t.field.length ? `Street, retail + ${t.field.join(', ')}` : 'Street and retail only';
  const windows = t.windows.slice(0, 4).map(describeWindow).join('; ');
  return `<section class="fmt">
<h2>${esc(g.format)} ${status(g.pass)}</h2>
<p class="meta">${t.pool.length} archetypes · head-to-head: ${t.windows.length} windows × ${t.seeds} seeds per pair (${esc(bg)}) · sessions: ${g.sessions.windows.length} windows × ${g.sessions.seeds} seeds vs ${esc(g.sessions.field.join(', '))} · sensitivity: ${g.sensitivity.fieldConfigs.length} fields × ${g.sensitivity.windows.length} windows × ${g.sensitivity.seeds} seeds</p>
${gateTable(g.rows)}
${tiles(g)}
<div class="grid2">${heatmap(g)}${hbars('Nash mixture', 'equilibrium weight of each archetype in the head-to-head game', nashItems, 1)}</div>
${payoffTable(g)}
${splitChart(g)}
${splitTable(g)}
<div class="grid2">${varianceChart('Skill vs luck', g.skill.components)}${varianceChart(`Rival sensitivity (${g.sensitivity.ref})`, g.sensitivity.components)}</div>
<p class="meta">Windows (first 4): ${esc(windows)}…</p>
</section>`;
}

function checkRows(checks: Check[]): string {
  return checks
    .map(
      (c) =>
        `<tr><td>${c.ok ? '<span class="st st-pass">✓ ok</span>' : '<span class="st st-fail">✕ violation</span>'}</td><td>${esc(c.name)}</td><td>${esc(c.value)}</td><td>${esc(c.target)}</td></tr>`,
    )
    .join('');
}

function calibrationSection(cal: CalibrationResult): string {
  const fmts = Object.keys(cal.market);
  const row = (label: string, f: (m: CalibrationResult['market'][string]) => string) =>
    `<tr><td>${esc(label)}</td>${fmts.map((k) => `<td class="num">${esc(f(cal.market[k]!))}</td>`).join('')}</tr>`;
  return `<section><h2>Calibration</h2>
<table class="data"><thead><tr><th>Market</th>${fmts.map((f) => `<th>${esc(f)}</th>`).join('')}</tr></thead><tbody>
${row('|fill − R| p50 / p95 (bps)', (m) => `${m.devP50.toFixed(2)} / ${m.devP95.toFixed(2)}`)}
${row('|fill − R| p50 / p95 (half-spreads)', (m) => `${m.devHalfP50.toFixed(2)} / ${m.devHalfP95.toFixed(2)}`)}
${row('Street half-spread (bps)', (m) => m.halfBps.toFixed(2))}
${row('Per-tick σ, EMA / realised (bps)', (m) => `${m.sigmaBps.toFixed(2)} / ${m.realizedSigmaBps.toFixed(2)}`)}
${row('Half-spread ÷ σ', (m) => m.halfOverSigma.toFixed(2))}
${row('Ticks on the half-spread floor', (m) => pct(m.floorShare, 1))}
${row('Retail share of virtual volume', (m) => pct(m.retailShare))}
${row('Retail share of real volume', (m) => pct(m.retailParticipation, 2))}
${row('Retail filled by player quotes', (m) => pct(m.retailToPlayers))}
${row('Bot takes, share of virtual volume', (m) => pct(m.botTakeShare))}
${row('Player passive shares swept by the arb', (m) => pct(m.sweepShare, 1))}
${row('Sweeps per 100 ticks', (m) => m.sweepsPer100Ticks.toFixed(2))}
</tbody></table>
<h3>Baselines and checks</h3>
<table class="data"><thead><tr><th></th><th>Check</th><th>Value</th><th>Target</th></tr></thead><tbody>${checkRows(cal.checks)}</tbody></table>
</section>`;
}

const CSS = `
:root { ${tokens('light')} }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${tokens('dark')} } }
:root[data-theme="dark"] { ${tokens('dark')} }
* { box-sizing: border-box; }
body { margin: 0; background: var(--page); color: var(--ink); font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 1160px; margin: 0 auto; padding-block: 24px 64px; padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); }
h1 { font-size: 24px; margin: 0 0 4px; } h2 { font-size: 19px; margin: 40px 0 8px; display: flex; gap: 12px; align-items: center; }
h3 { font-size: 15px; margin: 24px 0 8px; }
.meta, figcaption { color: var(--ink-2); font-size: 13px; }
section.fmt, section { border-top: 1px solid var(--grid); }
table.data { border-collapse: collapse; width: 100%; background: var(--surface); border: 1px solid var(--border); border-radius: 8px; margin: 8px 0; font-size: 13px; }
table.data th, table.data td { text-align: left; padding: 6px 10px; border-bottom: 1px solid var(--grid); vertical-align: top; }
table.data th { color: var(--ink-2); font-weight: 600; }
table.data td.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
table.data tr.info td { color: var(--ink-2); }
.nowrap { white-space: nowrap; }
.st { font-weight: 600; font-size: 12px; white-space: nowrap; }
.st-pass, .st-ok { color: var(--good-text); } .st-fail { color: var(--critical); } .st-note { color: var(--ink-2); }
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; margin: 16px 0; }
.tile { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; }
.tl { color: var(--ink-2); font-size: 12px; } .tv { font-size: 24px; font-weight: 600; } .ts { color: var(--muted); font-size: 12px; }
.grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr)); gap: 16px; align-items: start; }
figure.chart { margin: 16px 0; background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 12px; overflow: hidden; }
figure.chart svg { width: 100%; height: auto; display: block; margin-top: 8px; }
.lbl, .val, .tick { font-size: 11px; fill: var(--ink-2); } .val { fill: var(--ink); font-variant-numeric: tabular-nums; } .tick { fill: var(--muted); }
.grid { stroke: var(--grid); stroke-width: 1; } .axis, .base { stroke: var(--axis); stroke-width: 1; }
.cell:hover, .cell:focus, .seg:hover, .seg:focus, .bar:hover, .bar:focus { opacity: .8; outline: none; }
.diag { fill: var(--surface); stroke: var(--grid); }
.ns { fill: var(--ink-2); opacity: .55; pointer-events: none; }
.score { fill: var(--ink); stroke: var(--surface); stroke-width: 2; }
.legend { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center; font-size: 12px; color: var(--ink-2); margin-top: 8px; }
.legend.scale { gap: 2px; } .legend.scale span:first-child { margin-right: 8px; } .legend.scale span:last-child { margin-left: 8px; }
.key { display: inline-flex; gap: 6px; align-items: center; }
.sw { display: inline-block; width: 14px; height: 10px; border-radius: 2px; }
.dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; background: var(--ink); }
${[1, 2, 3, 4, 5, 6].map((i) => `.s${i} { fill: var(--s${i}); } span.s${i} { background: var(--s${i}); }`).join('\n')}
.d-0 { fill: var(--d-0); } span.d-0 { background: var(--d-0); }
${Array.from({ length: ARM }, (_, k) => `.d-p${k + 1} { fill: var(--d-p${k + 1}); } span.d-p${k + 1} { background: var(--d-p${k + 1}); } .d-n${k + 1} { fill: var(--d-n${k + 1}); } span.d-n${k + 1} { background: var(--d-n${k + 1}); }`).join('\n')}
details { margin: 8px 0 16px; } summary { cursor: pointer; color: var(--ink-2); font-size: 13px; }
.scroll { overflow-x: auto; }
#tip { position: fixed; pointer-events: none; background: var(--surface); color: var(--ink); border: 1px solid var(--border); border-radius: 6px; padding: 6px 8px; font-size: 12px; box-shadow: 0 2px 8px rgba(0,0,0,.15); max-width: 320px; z-index: 10; }
`;

const SCRIPT = `
const tip = document.getElementById('tip');
function show(el, x, y) { tip.textContent = el.getAttribute('data-tip'); tip.hidden = false;
  const r = tip.getBoundingClientRect(); tip.style.left = Math.min(x + 12, innerWidth - r.width - 8) + 'px'; tip.style.top = Math.max(8, y - r.height - 10) + 'px'; }
document.addEventListener('pointermove', (e) => { const el = e.target.closest && e.target.closest('[data-tip]'); if (el) show(el, e.clientX, e.clientY); else tip.hidden = true; });
document.addEventListener('focusin', (e) => { const el = e.target.closest && e.target.closest('[data-tip]'); if (!el) return; const b = el.getBoundingClientRect(); show(el, b.right, b.top); });
document.addEventListener('focusout', () => { tip.hidden = true; });
`;

/**
 * The report page. `fragment` leaves out the document skeleton (doctype, html,
 * head, body) for hosts that add their own, such as a published Artifact.
 */
export function buildReport(
  results: GatesResult[],
  cal: CalibrationResult,
  opts: { fragment?: boolean } = {},
): string {
  const created = new Date().toISOString().replace('T', ' ').slice(0, 16);
  const params = results.map((g) => describeOverrides(g.tournament.params));
  const summary = results.map((g) => {
    const fails = g.rows.filter((r) => !r.info && !r.pass).length;
    return `<li><b>${esc(g.format)}</b>: ${status(g.pass)} ${fails ? `${fails} gate(s) failing` : 'every gate passes'}</li>`;
  });
  const head = `<title>Tickerbots balance lab</title>
<meta name="claude:viewport-fit-sides" content="cover">
<style>${CSS}</style>`;
  const page = `<main>
<h1>Tickerbots balance lab</h1>
<p class="meta">Generated ${esc(created)} UTC · engine params: ${esc([...new Set(params)].join(' / '))} · synthetic windows (prices $50–$800, σ 120–500 ppm/tick) · calibration: ${cal.violations} violation(s)</p>
<ul>${summary.join('')}</ul>
<p class="meta">ICC is the strategy's share of the score variance that decides a session (window and seed effects shared by every fund are removed); risk-scaled divides scores by capital × σ × √ticks per window; ranks uses within-session ranks. Top-beats-median compares the best archetype with the median archetype score of the same session (same prices, retail draws and NPC jitter). Field share: variance of a fixed playbook's score across rival fields on identical prices and retail draws, over its total score variance.</p>
${results.map(formatSection).join('\n')}
${calibrationSection(cal)}
</main>
<div id="tip" role="tooltip" hidden></div>
<script>${SCRIPT}</script>`;
  if (opts.fragment) return `${head}\n${page}\n`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
${head}
</head>
<body>
${page}
</body>
</html>
`;
}
