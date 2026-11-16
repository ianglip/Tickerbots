/**
 * The analyst: a toolset that reads your bot's measured days and explains, in
 * plain English, what is working, what is costing you, and what to try next.
 *
 * Each tool is a pure function from measurements to a Reading (a status light, a
 * one-sentence headline, an optional chart and a suggestion), so the same tools
 * run live in the workshop (on 20 hidden days per edit) and in the debrief (on
 * the level's shown day plus its hidden star days). Deterministic: no model
 * calls, so every sentence can be traced to a number on screen.
 */
import { type LevelDef, levelBots, lotsToCoins, type RunMetrics, type StarDef } from '@tb/content';
import { type Node, nodeCount, type Playbook } from '@tb/playbook';
import { describe } from '../editor/describe.ts';
import type { DayStats, TicketUse } from '../sim/types.ts';
import { dollars, mean, plural, signedDollars } from '../ui/format.ts';
import { marketWords, sizeText, sizeWithUnit } from '../ui/market.ts';
import type { TermKey } from './glossary.ts';

export type Status = 'good' | 'fix' | 'note' | 'idle';

/**
 * Said beside any number that shows what a bot earned from funding or from a wave's rebound, as
 * AGENTS.md has it for news: the practice days promise both, and a real market does not.
 */
export const COIN_PRACTICE =
  'On practice days the funding rate follows the day’s script and a wave of forced closes gives back about half its move; a real market makes no such promise.';

export type ToolId =
  | 'impact'
  | 'goals'
  | 'outlook'
  | 'worst'
  | 'sources'
  | 'pickoffs'
  | 'inventory'
  | 'style'
  | 'tickets'
  | 'rivals'
  | 'desk'
  | 'borrowing'
  | 'funding'
  | 'team';

export type Chart =
  | {
      kind: 'days';
      values: number[];
      base?: number[] | null;
      threshold?: number | null;
      tone?: 'signed' | 'you';
      label: string;
      caption: string;
    }
  | {
      kind: 'split';
      rows: { key: string; label: string; term?: TermKey; value: number; base: number | null }[];
    }
  | {
      kind: 'meter';
      value: number;
      max: number;
      mark: number | null;
      tone: 'you' | 'up' | 'down';
      label: string;
      caption: string;
    }
  | {
      kind: 'tickets';
      rows: { id: string; label: string; kind: 'check' | 'action' | 'logic'; share: number; dead: boolean }[];
    }
  | {
      kind: 'bars';
      rows: { key: string; label: string; value: number; tone?: 'up' | 'down' | 'you' }[];
      /** What the values are: dollars (the default) or a plain count. */
      unit?: 'usd' | 'count';
      caption: string;
    }
  | { kind: 'goals'; rows: { label: string; status: Status; detail: string }[] };

export interface Reading {
  id: ToolId;
  /** The tool's name, as on its card. */
  name: string;
  /** The question the tool answers. */
  question: string;
  status: Status;
  /** One plain sentence: the answer. */
  headline: string;
  /** The number the card leads with. */
  value?: string;
  /** Change against the comparison version (raw units; `better` says which direction helps). */
  delta?: { value: number; better: 'up' | 'down'; unit: 'usd' | 'count' | 'pct' | 'shares' } | null;
  chart?: Chart;
  /** What the tool measures, for its info card. */
  about: string;
  /** What the practice days promise that a real market does not, said beside the number it is about. */
  note?: string;
  /** One concrete next move. */
  try?: string;
}

/** A bot measured over some days: a worker Profile, or a debrief's shown day plus hidden star days. */
export interface Measured {
  /** Fingerprint: equal keys mean identical behavior. */
  key?: string;
  /** Seeds of `days`, in order; two measurements pair day by day when these match. */
  variants?: number[];
  days: DayStats[];
  /** The level's shown day, when it was measured. */
  shown?: DayStats | null;
  /** The exact metrics the star checks use for the shown day. */
  shownMetrics?: RunMetrics | null;
  usage?: Record<string, TicketUse> | null;
  /** Total decisions behind `usage` (all days together). */
  decisions?: number;
}

export interface ToolInput {
  level: LevelDef;
  /** The playbook of the bot on the board: the one `usage` is about. */
  pb: Playbook;
  /** The bot as it is now. Null while the first measurement is running. */
  draft: Measured | null;
  /** The version to compare against (measured on the same days), if any. */
  base: Measured | null;
  /** How to name the comparison version in sentences, e.g. "your last run". */
  baseName: string;
}

export interface Paired {
  n: number;
  diffs: number[];
  mean: number;
  /** Half-width of the 95% range of the mean difference. */
  ci: number;
  wins: number;
  losses: number;
}

/** Student-t 97.5% quantiles for small samples (df 1–30), then the normal value. */
const T975 = [
  12.71, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131,
  2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042,
];

function tCrit(df: number): number {
  return df >= 1 && df <= T975.length ? T975[df - 1]! : 1.96;
}

/** Paired comparison of scores, day by day. Null when the two were not measured on the same days. */
export function paired(draft: Measured, base: Measured): Paired | null {
  const n = draft.days.length;
  if (n === 0 || base.days.length !== n) return null;
  if (draft.variants && base.variants && draft.variants.join() !== base.variants.join()) return null;
  const diffs = draft.days.map((d, k) => d.scoreUsd - base.days[k]!.scoreUsd);
  const m = mean(diffs);
  const sd = n > 1 ? Math.sqrt(diffs.reduce((s, d) => s + (d - m) ** 2, 0) / (n - 1)) : 0;
  return {
    n,
    diffs,
    mean: m,
    ci: n > 1 ? (tCrit(n - 1) * sd) / Math.sqrt(n) : 0,
    wins: diffs.filter((d) => d > 0).length,
    losses: diffs.filter((d) => d < 0).length,
  };
}

const sameBot = (a: Measured | null, b: Measured | null) => !!a?.key && a.key === b?.key;

function waiting(id: ToolId, name: string, question: string, about: string): Reading {
  return { id, name, question, about, status: 'idle', headline: 'Measuring your bot on hidden days…' };
}

function walk(pb: Playbook, fn: (id: string, node: Node, ancestors: Node[]) => void): void {
  const go = (id: string, anc: Node[]) => {
    const n = pb.nodes[id];
    if (!n) return;
    fn(id, n, anc);
    if ('ch' in n) for (const c of n.ch) go(c, [...anc, n]);
  };
  go(pb.root, []);
}

/** Does the playbook ever post or quote (leave orders waiting for others)? */
export function restsOrders(pb: Playbook): boolean {
  let yes = false;
  walk(pb, (_, n) => {
    if (n.kind === 'act' && (n.a === 'post' || n.a === 'quote')) yes = true;
  });
  return yes;
}

/** Is there a stop: a Close under a check on open or session P&L? */
export function hasStop(pb: Playbook): boolean {
  let yes = false;
  walk(pb, (_, n, anc) => {
    if (
      n.kind === 'act' &&
      n.a === 'close' &&
      anc.some((a) => a.kind === 'if' && /^(upnl|pnl)$/.test(a.s.id))
    )
      yes = true;
  });
  return yes;
}

/** Average times per day the busiest Take ticket ran (0 without usage data). */
export function entriesPerDay(pb: Playbook, m: Measured): number {
  if (!m.usage || !m.decisions || !m.days.length) return 0;
  let most = 0;
  walk(pb, (id, n) => {
    if (n.kind === 'act' && n.a === 'take')
      most = Math.max(most, ((m.usage?.[id]?.ran ?? 0) * m.decisions!) / m.days.length);
  });
  return most;
}

/* ── The tools ───────────────────────────────────────────────── */

function impact({ draft, base, baseName }: ToolInput): Reading {
  const r = {
    id: 'impact' as const,
    name: 'Impact',
    question: 'Did your last change help?',
    about: `Runs this draft and ${baseName} on the same hidden days and compares their scores day by day. Blue bars are days the change won, vermilion bars days it lost.`,
  };
  if (!draft) return { ...r, status: 'idle', headline: 'Measuring your draft on hidden days…' };
  if (!base || sameBot(draft, base))
    return {
      ...r,
      status: 'idle',
      headline: 'Change a ticket to see what it does, day by day.',
      try: 'Every edit is measured on the same 20 hidden days, so you see its effect right away.',
    };
  const p = paired(draft, base);
  if (!p)
    return { ...r, status: 'idle', headline: 'The comparison is still being measured on the same days…' };
  const chart: Chart = {
    kind: 'days',
    values: p.diffs,
    label: `Change in score on each of ${p.n} hidden days: better on ${p.wins}, worse on ${p.losses}.`,
    caption: `Change per hidden day vs ${baseName}`,
  };
  const delta = { value: p.mean, better: 'up' as const, unit: 'usd' as const };
  if (p.wins === 0 && p.losses === 0)
    return {
      ...r,
      status: 'note',
      value: '$0',
      headline: 'No effect on any day: this change never altered a single trade.',
      try: 'Check that the edited ticket is reachable and its test can pass (see Ticket usage).',
      chart,
    };
  if (p.mean - p.ci > 0)
    return {
      ...r,
      status: 'good',
      value: `${signedDollars(p.mean)}/day`,
      delta,
      headline: `Better by ${dollars(p.mean)} a day, winning ${p.wins} of ${p.n} days.`,
      try: 'Keep it. Run the session to watch it trade: a run saves this version of the bot.',
      chart,
    };
  if (p.mean + p.ci < 0)
    return {
      ...r,
      status: 'fix',
      value: `${signedDollars(p.mean)}/day`,
      delta,
      headline: `Worse by ${dollars(-p.mean)} a day, losing ${p.losses} of ${p.n} days.`,
      try: 'Change it back, or try the opposite direction.',
      chart,
    };
  return {
    ...r,
    status: 'note',
    value: `${signedDollars(p.mean)}/day`,
    delta,
    headline: `No clear difference: ${signedDollars(p.mean)} ± ${dollars(p.ci)} a day.`,
    try: 'The ± range includes $0, so this could be luck. Make a bolder change, or keep it only if it is simpler.',
    chart,
  };
}

/** Check one star against the measured numbers. Shown-day stars are exact; hidden-day stars are a forecast. */
export function forecastStar(
  def: StarDef,
  level: LevelDef,
  pb: Playbook,
  m: Measured,
): { status: Status; detail: string } {
  const shown = m.shownMetrics;
  const days = m.days;
  const need = (ok: boolean, detail: string) => ({
    status: ok ? ('good' as const) : ('fix' as const),
    detail,
  });
  switch (def.kind) {
    case 'nodesAtMost': {
      const n = nodeCount(pb);
      return need(n <= def.value, `${n} slots used`);
    }
    case 'hiddenMinPnlUsd': {
      if (!days.length) return { status: 'idle', detail: 'measuring…' };
      const worst = Math.min(...days.map((d) => d.pnlUsd));
      return need(worst >= def.value, `worst of ${days.length} practice days ${dollars(worst)}`);
    }
    case 'hiddenMeanAtLeast': {
      if (!days.length) return { status: 'idle', detail: 'measuring…' };
      const avg = mean(days.map((d) => d.pnlUsd));
      return need(avg >= def.value, `practice-day average ${dollars(avg)}`);
    }
    case 'hiddenWinsAtLeast': {
      if (!days.length) return { status: 'idle', detail: 'measuring…' };
      const wins = days.filter((d) => d.pnlUsd > 0).length;
      const ok = wins / days.length >= def.value / level.hiddenWindows;
      return need(ok, `profit on ${wins} of ${days.length} practice days`);
    }
    case 'hiddenEveryBotWinsAtLeast': {
      if (!days.length) return { status: 'idle', detail: 'measuring…' };
      const wins = days.filter((d) => d.botPnlUsd.every((v) => v > 0)).length;
      const ok = wins / days.length >= def.value / level.hiddenWindows;
      return need(ok, `every bot profits on ${wins} of ${days.length} practice days`);
    }
    case 'hiddenNoForcedClose': {
      if (!days.length) return { status: 'idle', detail: 'measuring…' };
      const wins = days.filter((d) => d.pnlUsd > 0).length;
      const closes = days.reduce((sum, d) => sum + d.liquidations, 0);
      const ok = closes === 0 && wins / days.length >= def.value / level.hiddenWindows;
      return need(ok, `profit on ${wins} of ${days.length} practice days, ${plural(closes, 'forced close')}`);
    }
    default:
      break;
  }
  if (!shown) return { status: 'idle', detail: 'run the session to check' };
  switch (def.kind) {
    case 'profit':
      return need(shown.pnlUsd > def.value, `P&L ${dollars(shown.pnlUsd)}`);
    case 'pnlAtLeast':
      return need(shown.pnlUsd >= def.value, `P&L ${dollars(shown.pnlUsd)}`);
    case 'passiveAtLeastPct':
      return need(shown.passivePct >= def.value, `${shown.passivePct}% passive`);
    case 'inventoryWithin':
      return need(shown.maxAbsPos <= def.value, `max ${shown.maxAbsPos.toLocaleString('en-US')} shares`);
    case 'noLosingSnipes':
      return need(shown.losingSnipes === 0 && shown.fills > 0, plural(shown.losingSnipes, 'losing snipe'));
    case 'snipedAtMost':
      return need(shown.sniped <= def.value, `sniped ${plural(shown.sniped, 'time')}`);
    case 'cleanPnlAtLeast':
      return need(
        shown.pnlUsd >= def.value && shown.liquidations === 0,
        `P&L ${dollars(shown.pnlUsd)}, ${plural(shown.liquidations, 'forced close')}`,
      );
    case 'deskCleanCalls':
      return need(
        shown.rightCalls >= def.value && shown.wrongCalls + shown.falseAlarms === 0,
        `${shown.rightCalls} right, ${shown.wrongCalls} wrong, ${plural(shown.falseAlarms, 'false alarm')}`,
      );
    case 'everyBotProfits': {
      const seats = levelBots(level);
      return need(
        shown.botPnlUsd.every((v) => v > 0),
        shown.botPnlUsd.map((v, k) => `${seats[k]?.name ?? `Bot ${k + 1}`} ${dollars(v)}`).join(', '),
      );
    }
    case 'fundingAtLeast':
      return need(
        shown.fundingUsd >= def.value && shown.liquidations === 0,
        `funding ${signedDollars(shown.fundingUsd)}, ${plural(shown.liquidations, 'forced close')}`,
      );
    default:
      return { status: 'idle', detail: '' };
  }
}

function goals({ level, pb, draft }: ToolInput): Reading {
  const r = {
    id: 'goals' as const,
    name: 'Stars',
    question: 'Are you on track for each star?',
    about:
      'Checks each star against your draft. Stars judged on the shown day use that exact day. Stars judged on hidden days are a forecast from 20 practice days like them, so the real result can differ a little.',
  };
  if (!draft) return { ...r, status: 'idle', headline: 'Measuring your draft…' };
  const rows = level.stars.map((def) => ({ label: def.label, ...forecastStar(def, level, pb, draft) }));
  const on = rows.filter((x) => x.status === 'good').length;
  const missing = rows.find((x) => x.status === 'fix');
  return {
    ...r,
    status: on === rows.length ? 'good' : missing ? 'fix' : 'idle',
    value: `${on} of ${rows.length}`,
    headline:
      on === rows.length
        ? 'On track for every star. Run the session to earn them.'
        : missing
          ? `Off track: ${missing.label.charAt(0).toLowerCase()}${missing.label.slice(1)} (${missing.detail}).`
          : 'Checking…',
    chart: { kind: 'goals', rows },
  };
}

function outlook({ draft, base, baseName }: ToolInput): Reading {
  const r = {
    id: 'outlook' as const,
    name: 'Typical day',
    question: 'What does your bot score on a normal day?',
    about:
      'Your score on each hidden day: profit minus the risk charge. Grey ticks show the comparison version on the same day.',
  };
  if (!draft?.days.length) return waiting(r.id, r.name, r.question, r.about);
  const scores = draft.days.map((d) => d.scoreUsd);
  const avg = mean(scores);
  const wins = scores.filter((s) => s > 0).length;
  const baseScores =
    base && !sameBot(draft, base) && paired(draft, base) ? base.days.map((d) => d.scoreUsd) : null;
  return {
    ...r,
    status: avg > 0 && wins * 2 >= scores.length ? 'good' : avg > 0 ? 'note' : 'fix',
    value: `${dollars(avg)}/day`,
    delta: baseScores ? { value: avg - mean(baseScores), better: 'up', unit: 'usd' } : null,
    headline: `Averages ${dollars(avg)} a day and finishes ahead on ${wins} of ${scores.length} days.`,
    try: avg > 0 ? undefined : 'Find the biggest cost under “Skill or luck” and cut that first.',
    chart: {
      kind: 'days',
      values: scores,
      base: baseScores,
      label: `Score on each of ${scores.length} hidden days, averaging ${dollars(avg)}.`,
      caption: baseScores ? `Score per hidden day (grey: ${baseName})` : 'Score per hidden day',
    },
  };
}

function worst({ level, pb, draft, base }: ToolInput): Reading {
  const r = {
    id: 'worst' as const,
    name: 'Worst day',
    question: 'How bad can a day get?',
    about:
      'Your hidden days from worst to best, by profit. One very bad day can undo a week of good ones, and some stars cap the worst day.',
  };
  if (!draft?.days.length) return waiting(r.id, r.name, r.question, r.about);
  const pnls = draft.days.map((d) => d.pnlUsd).sort((a, b) => a - b);
  const low = pnls[0]!;
  const star = level.stars.find((s) => s.kind === 'hiddenMinPnlUsd');
  const limit = star ? star.value : -level.capitalUsd * 0.005;
  const basePnls =
    base && !sameBot(draft, base) && paired(draft, base)
      ? base.days.map((d) => d.pnlUsd).sort((a, b) => a - b)
      : null;
  const stop = hasStop(pb);
  const entries = entriesPerDay(pb, draft);
  const churn = stop && entries > 3;
  // A star that asks for a profit on every day is missed by a thin day, not only by a losing one.
  if (star && star.value > 0) {
    const made = low >= 0 ? `made ${dollars(low)}` : `lost ${dollars(-low)}`;
    return {
      ...r,
      status: low >= star.value ? 'good' : 'fix',
      value: dollars(low),
      delta: basePnls ? { value: low - basePnls[0]!, better: 'up', unit: 'usd' } : null,
      headline:
        low >= star.value
          ? `Even the worst day ${made}, above the ${dollars(star.value)} the star needs on every day.`
          : `The worst day ${made}. The star needs ${dollars(star.value)} or better on every day.`,
      try:
        low >= star.value
          ? undefined
          : 'A thin day is usually a story that was missed or called late. Check the news desk note, and what each bot made.',
      chart: {
        kind: 'days',
        values: pnls,
        base: basePnls,
        threshold: star.value,
        label: `P&L on ${pnls.length} hidden days, worst first: ${pnls.map((p) => dollars(p)).join(', ')}.`,
        caption: 'Hidden days, worst first (dashed: what the star needs)',
      },
    };
  }
  return {
    ...r,
    status: low >= 0 ? 'good' : low >= limit ? 'note' : 'fix',
    value: dollars(low),
    delta: basePnls ? { value: low - basePnls[0]!, better: 'up', unit: 'usd' } : null,
    headline:
      low >= 0
        ? 'Not one losing day.'
        : `The worst day lost ${dollars(-low)}${star && star.value < 0 ? ` (the star allows ${dollars(-star.value)})` : ''}.`,
    try:
      low >= limit
        ? undefined
        : churn
          ? `Your stop fires, then your bot buys straight back in (about ${Math.round(entries)} buys a day). Only buy ${level.coin ? 'early in the session' : 'near the open'} (put If Clock < 3 above the Take) and trade a smaller size.`
          : stop
            ? 'Your stop is too loose or too slow: tighten it, or trade a smaller size so a gap hurts less.'
            : 'Add a stop: If Open P&L is below −20 bp, Close 100%.',
    chart: {
      kind: 'days',
      values: pnls,
      base: basePnls,
      threshold: star ? star.value : null,
      label: `Profit on each hidden day, worst first. Worst ${dollars(low)}.`,
      caption: star ? 'Hidden days, worst first (dashed: the star’s limit)' : 'Hidden days, worst first',
    },
  };
}

const SPLIT_ROWS: { key: keyof DayStats['split']; label: string; term: TermKey }[] = [
  { key: 'spread', label: 'Spread earned', term: 'spread' },
  { key: 'swept', label: 'Picked off', term: 'pickedOff' },
  { key: 'take', label: 'Taking', term: 'taking' },
  { key: 'weather', label: 'Market moves', term: 'weather' },
  { key: 'fees', label: 'Fees', term: 'fees' },
  { key: 'carry', label: 'Borrowing', term: 'carry' },
  { key: 'funding', label: 'Funding', term: 'funding' },
  { key: 'desk', label: 'News desk', term: 'deskBill' },
  { key: 'risk', label: 'Risk charge', term: 'risk' },
  { key: 'penalty', label: 'Quoting penalty', term: 'score' },
];

/** Rows that only some levels have: left out when they are zero. */
const SOMETIMES: ReadonlySet<string> = new Set(['penalty', 'carry', 'funding', 'desk']);

function sources({ level, draft, base }: ToolInput): Reading {
  const r = {
    id: 'sources' as const,
    name: 'Skill or luck',
    question: 'Where does your money come from?',
    about:
      'Splits your average day into its sources. Spread, taking and getting picked off are skill. Market moves are mostly luck: the same holding loses when the price goes the other way.',
  };
  if (!draft?.days.length) return waiting(r.id, r.name, r.question, r.about);
  const avg = (m: Measured, k: keyof DayStats['split']) => mean(m.days.map((d) => d.split[k]));
  const cmp = base && !sameBot(draft, base) && paired(draft, base) ? base : null;
  const rows = SPLIT_ROWS.map((x) => ({
    key: x.key,
    label: x.label,
    term: x.term,
    value: avg(draft, x.key),
    base: cmp ? avg(cmp, x.key) : null,
  })).filter((x) => !SOMETIMES.has(x.key) || Math.abs(x.value) >= 1 || Math.abs(x.base ?? 0) >= 1);
  const total = rows.reduce((s, x) => s + Math.abs(x.value), 0) || 1;
  const weather = rows.find((x) => x.key === 'weather')!.value;
  const luck = Math.abs(weather) / total;
  const best = [...rows].sort((a, b) => b.value - a.value)[0]!;
  const worstRow = [...rows].sort((a, b) => a.value - b.value)[0]!;
  let status: Status = 'note';
  let headline: string;
  let tip: string | undefined;
  // With a news desk, being on the right side of a move is the job. It is skill when it happens
  // day after day, and luck when it happens now and then.
  const wins = draft.days.filter((d) => d.pnlUsd > 0).length;
  if (level.desk && luck > 0.5 && weather > 0 && wins * 5 >= draft.days.length * 4) {
    return {
      ...r,
      status: 'good',
      value: `${wins} of ${draft.days.length} days`,
      headline: `Most of your profit is holding the right way when the price moves, and it happens on ${wins} of ${draft.days.length} days. Called by a news desk, that is skill.`,
      try: worstRow.value < 0 ? `Next, trim your biggest cost: ${worstRow.label.toLowerCase()}.` : undefined,
      chart: { kind: 'split', rows },
    };
  }
  if (luck > 0.5 && weather > 0) {
    status = 'fix';
    headline = `${Math.round(luck * 100)}% of your result is the market moving your way: luck that can flip.`;
    tip = 'Earn from the spread instead: post or quote, and hold less between trades.';
  } else if (luck > 0.5) {
    status = 'fix';
    headline = 'Price moves against what you hold are your biggest cost.';
    tip = 'Hold less, close sooner, or add a stop.';
  } else if (best.value > 0 && (best.key === 'spread' || best.key === 'take')) {
    status = 'good';
    headline = `Most of your profit is ${best.key === 'spread' ? 'spread earned' : 'well-timed taking'}: that is skill.`;
    tip = worstRow.value < 0 ? `Next, trim your biggest cost: ${worstRow.label.toLowerCase()}.` : undefined;
  } else if (best.value > 0 && best.key === 'funding') {
    status = 'good';
    headline = 'Most of your profit is funding: your bots hold the side that is paid.';
    tip = worstRow.value < 0 ? `Next, trim your biggest cost: ${worstRow.label.toLowerCase()}.` : undefined;
  } else {
    headline = `${worstRow.label} is your biggest cost, at ${dollars(-worstRow.value)} a day.`;
    tip = undefined;
  }
  // A funding row shows money the practice days' script paid or took: say so beside it.
  const funded = rows.some((x) => x.key === 'funding');
  return {
    ...r,
    status,
    value: `${Math.round(luck * 100)}% luck`,
    headline,
    try: tip,
    ...(funded ? { note: COIN_PRACTICE } : {}),
    chart: { kind: 'split', rows },
  };
}

function pickedOffUsd(d: DayStats): number {
  return Object.values(d.pickedBy).reduce((s, v) => s + v, 0);
}

function pickoffs({ level, pb, draft, base }: ToolInput): Reading {
  const r = {
    id: 'pickoffs' as const,
    name: 'Picked off',
    question: 'Are rivals catching your stale orders?',
    about:
      'Counts the times someone traded against your waiting order after the real price had moved past it, and what it cost you.',
  };
  if (!draft?.days.length) return waiting(r.id, r.name, r.question, r.about);
  const times = mean(draft.days.map((d) => d.sniped));
  const cost = mean(draft.days.map(pickedOffUsd));
  if (!restsOrders(pb) && times === 0)
    return {
      ...r,
      status: 'idle',
      value: '0',
      headline: 'Your bot never leaves orders waiting, so nobody can pick it off.',
    };
  const star = level.stars.find((s) => s.kind === 'snipedAtMost');
  const cmp = base && !sameBot(draft, base) && paired(draft, base) ? base : null;
  const limit = star ? star.value : 3;
  return {
    ...r,
    status: times <= limit / 3 ? 'good' : times <= limit ? 'note' : 'fix',
    value: `${times.toFixed(1)}/day`,
    delta: cmp ? { value: times - mean(cmp.days.map((d) => d.sniped)), better: 'down', unit: 'count' } : null,
    headline:
      times === 0
        ? 'Never picked off on any hidden day.'
        : `Picked off ${times.toFixed(1)} times a day, costing ${dollars(cost)} a day.`,
    try:
      times > limit / 3
        ? 'Quote wider when volatility rises, or cancel orders that have waited more than a few ticks.'
        : undefined,
    chart: {
      kind: 'days',
      values: draft.days.map((d) => -pickedOffUsd(d)),
      base: cmp ? cmp.days.map((d) => -pickedOffUsd(d)) : null,
      label: `Dollars lost to pick-offs on each hidden day, averaging ${dollars(cost)}.`,
      caption: 'Lost to pick-offs per hidden day',
    },
  };
}

function inventory({ level, draft, base }: ToolInput): Reading {
  const r = {
    id: 'inventory' as const,
    name: 'Inventory',
    question: 'How many shares do you hold at once?',
    about:
      'The most shares you held at any moment of the day, and the risk charge it cost. Big positions make results swing with the market.',
  };
  if (!draft?.days.length) return waiting(r.id, r.name, r.question, r.about);
  const peaks = draft.days.map((d) => d.maxAbsPos);
  const typical = Math.round(mean(peaks));
  const top = Math.max(...peaks);
  const risk = -mean(draft.days.map((d) => d.split.risk));
  const absPnl = mean(draft.days.map((d) => Math.abs(d.pnlUsd))) || 1;
  const star = level.stars.find((s) => s.kind === 'inventoryWithin');
  const cmp = base && !sameBot(draft, base) && paired(draft, base) ? base : null;
  const status: Status = star
    ? top <= star.value
      ? 'good'
      : typical <= star.value
        ? 'note'
        : 'fix'
    : risk > 0.3 * absPnl
      ? 'fix'
      : risk > 0.1 * absPnl
        ? 'note'
        : 'good';
  // On a coin level the engine counts lots: a player reads coins.
  const coin = level.coin ?? null;
  const held = (n: number) => (coin ? sizeWithUnit(coin, n) : `${n.toLocaleString('en-US')} shares`);
  const change = cmp ? typical - Math.round(mean(cmp.days.map((d) => d.maxAbsPos))) : 0;
  return {
    ...r,
    status,
    value: coin ? `${sizeText(coin, typical)} ${coin.coin}` : `${typical.toLocaleString('en-US')} sh`,
    delta: cmp
      ? coin
        ? { value: lotsToCoins(coin, change), better: 'down', unit: 'count' }
        : { value: change, better: 'down', unit: 'shares' }
      : null,
    headline: coin
      ? `Usually peaks at ${held(typical)} (${held(top)} on the biggest day); the risk charge costs ${dollars(risk)} a day.`
      : `Usually peaks at ${typical.toLocaleString('en-US')} shares (${top.toLocaleString('en-US')} on the biggest day); the risk charge costs ${dollars(risk)} a day.`,
    try:
      status === 'good'
        ? undefined
        : 'Lean your quotes against what you hold (inventory skew), or close part of the position when it grows.',
    chart: {
      kind: 'meter',
      value: typical,
      max: Math.max(top, star ? star.value * 1.5 : 0, 1),
      mark: star ? star.value : null,
      tone: status === 'fix' ? 'down' : 'you',
      label: `Typical peak inventory ${coin ? held(typical) : `${typical} shares`}${star ? `, star limit ${star.value}` : ''}`,
      caption: star
        ? `Typical peak (mark: the star’s ${star.value}-share limit)`
        : 'Typical peak vs your biggest day',
    },
  };
}

function style({ level, draft, base }: ToolInput): Reading {
  const r = {
    id: 'style' as const,
    name: 'How you trade',
    question: 'Do you wait for trades or chase them?',
    about: level.coin
      ? 'Passive fills (your waiting orders got hit) earn the spread and pay no fee. Taking pays the spread, and 0.03% of the trade’s value. Both are tools: the share tells you which one your bot leans on.'
      : 'Passive fills (your waiting orders got hit) earn the spread and a rebate. Taking pays the spread and a fee. Both are tools: the share tells you which one your bot leans on.',
  };
  if (!draft?.days.length) return waiting(r.id, r.name, r.question, r.about);
  const traded = draft.days.filter((d) => d.fills > 0);
  const idle = draft.days.length - traded.length;
  const passive = traded.length ? Math.round(mean(traded.map((d) => d.passivePct))) : 0;
  const fills = mean(draft.days.map((d) => d.fills));
  const star = level.stars.find((s) => s.kind === 'passiveAtLeastPct');
  const cmp = base && !sameBot(draft, base) && paired(draft, base) ? base : null;
  if (traded.length === 0)
    return {
      ...r,
      status: 'fix',
      value: '0 fills',
      headline: 'Your bot never traded on any hidden day.',
      try: 'Check your first ticket: its test may never pass (see Ticket usage).',
    };
  return {
    ...r,
    status: star ? (passive >= star.value ? 'good' : 'fix') : idle > 0 ? 'note' : 'good',
    value: `${passive}% passive`,
    delta: cmp
      ? {
          value: passive - Math.round(mean(cmp.days.filter((d) => d.fills > 0).map((d) => d.passivePct))),
          better: 'up',
          unit: 'pct',
        }
      : null,
    headline: `${passive}% of your fills are passive, over ${Math.round(fills).toLocaleString('en-US')} fills a day${idle ? `; no trades at all on ${plural(idle, 'day')}` : ''}.`,
    try:
      star && passive < star.value ? 'Post or quote instead of taking, so others trade with you.' : undefined,
    chart: {
      kind: 'meter',
      value: passive,
      max: 100,
      mark: star ? star.value : null,
      tone: 'up',
      label: `${passive}% passive fills${star ? `, star needs ${star.value}% or more` : ''}`,
      caption: star ? `Passive share (mark: the star’s ${star.value}%)` : 'Passive share of your fills',
    },
  };
}

function ticketKind(n: Node): 'check' | 'action' | 'logic' {
  return n.kind === 'act' ? 'action' : n.kind === 'if' ? 'check' : 'logic';
}

function tickets({ level, pb, draft }: ToolInput): Reading {
  const r = {
    id: 'tickets' as const,
    name: 'Ticket usage',
    question: 'Which tickets actually do anything?',
    about:
      'For each ticket: how often a check passed, or an action ran, as a share of all your bot’s decisions. A ticket that never fires still costs a slot.',
  };
  // No decisions counted means the counts on hand belong to another bot of the fund.
  if (!draft?.usage || draft.decisions === 0) return waiting(r.id, r.name, r.question, r.about);
  const rows: {
    id: string;
    label: string;
    kind: 'check' | 'action' | 'logic';
    share: number;
    dead: boolean;
  }[] = [];
  walk(pb, (id, n) => {
    if (id === pb.root || n.kind === 'root') return;
    const u = draft.usage?.[id] ?? { reached: 0, passed: 0, ran: 0 };
    const share = n.kind === 'act' ? u.ran : u.passed;
    rows.push({ id, label: describe(n, level.coin), kind: ticketKind(n), share, dead: share === 0 });
  });
  const dead = rows.filter((x) => x.dead);
  return {
    ...r,
    status: rows.length === 0 ? 'idle' : dead.length ? 'fix' : 'good',
    value: dead.length ? `${dead.length} idle` : 'all active',
    headline:
      rows.length === 0
        ? 'Add tickets to see how often each one fires.'
        : dead.length
          ? `${plural(dead.length, 'ticket')} never ${dead.length === 1 ? 'does' : 'do'} anything: “${dead[0]!.label}”${dead.length > 1 ? ' and more' : ''}.`
          : 'Every ticket fires on some decisions.',
    try: dead.length ? 'Loosen its test, move it earlier, or delete it to free a slot.' : undefined,
    chart: { kind: 'tickets', rows },
  };
}

function rivals({ level, draft }: ToolInput): Reading {
  const r = {
    id: 'rivals' as const,
    name: 'Who takes your money',
    question: 'Which rivals pick you off?',
    about:
      'Dollars lost per day to each trader that caught your stale orders. The Street sweep is the house arbitrage that clears quotes left behind by a price jump.',
  };
  if (!draft?.days.length) return waiting(r.id, r.name, r.question, r.about);
  const totals = new Map<string, number>();
  for (const d of draft.days)
    for (const [who, v] of Object.entries(d.pickedBy)) totals.set(who, (totals.get(who) ?? 0) + v);
  const rows = [...totals.entries()]
    .map(([label, v]) => ({ key: label, label, value: v / draft.days.length }))
    .filter((x) => x.value >= 1)
    .sort((a, b) => b.value - a.value);
  if (!rows.length)
    return {
      ...r,
      status: level.rivals.length ? 'good' : 'idle',
      headline: level.rivals.length
        ? 'No rival picked you off on any hidden day.'
        : 'No rivals in this level.',
    };
  const top = rows[0]!;
  return {
    ...r,
    status: top.value > 500 ? 'fix' : 'note',
    value: `${dollars(top.value)}/day`,
    headline: `${top.label} takes the most: ${dollars(top.value)} a day from your stale orders.`,
    try:
      top.label === 'Street sweep'
        ? 'Your quotes are still out when the price jumps: widen with volatility or cancel faster.'
        : `Read ${top.label}’s scouting report: their tell shows when they strike.`,
    chart: { kind: 'bars', rows, caption: 'Lost per day, by who picked you off' },
  };
}

const total = (days: readonly DayStats[], pick: (d: DayStats) => number) =>
  days.reduce((sum, d) => sum + pick(d), 0);

function desk({ level, draft }: ToolInput): Reading {
  const r = {
    id: 'desk' as const,
    name: 'News desk',
    question: 'Does your desk read the news right?',
    about:
      'Counts what your news desk told the bots on the practice days: calls that pointed the way the price then went, calls that pointed the wrong way, and false alarms about news that moved nothing. The bill is what its models charged for reading.',
  };
  if (!level.desk) return { ...r, status: 'idle', headline: 'This level has no news desk.' };
  if (!draft?.days.length) return waiting(r.id, r.name, r.question, r.about);
  const days = draft.days;
  const n = days.length;
  const right = total(days, (d) => d.rightCalls);
  const wrong = total(days, (d) => d.wrongCalls);
  const alarms = total(days, (d) => d.falseAlarms);
  const signals = total(days, (d) => d.signals);
  const bill = -mean(days.map((d) => d.split.desk));
  if (signals === 0)
    return {
      ...r,
      status: 'fix',
      value: 'silent',
      headline: 'Your desk sent the bots nothing on any practice day.',
      try: 'Lower the minimum score, loosen a word filter, or check that a reader watches a source with news in it.',
    };
  const calls = right + wrong + alarms;
  if (calls === 0)
    return {
      ...r,
      status: 'note',
      value: `${(signals / n).toFixed(1)} a day`,
      headline: `Your desk raises ${(signals / n).toFixed(1)} signals a day and never says which way: good and bad news look the same to the bots.`,
      try: 'Give the reader a model that takes a side, such as the word counter.',
    };
  const share = Math.round((100 * right) / calls);
  return {
    ...r,
    status: wrong + alarms === 0 ? 'good' : share >= 80 ? 'note' : 'fix',
    value: `${share}% right`,
    headline: `${right} of ${calls} calls pointed the right way over ${n} days: ${wrong} pointed the wrong way and ${alarms} were false alarms. The desk costs ${dollars(bill)} a day.`,
    try:
      wrong + alarms === 0
        ? undefined
        : alarms >= wrong
          ? 'False alarms come from loud stories about nothing and from repeated stories: add a word filter, or drop repeats.'
          : 'Wrong calls come from wording that fools the model: use a better model, or raise the minimum score.',
    chart: {
      kind: 'bars',
      unit: 'count',
      rows: [
        { key: 'right', label: 'Right calls', value: right / n, tone: 'up' },
        { key: 'wrong', label: 'Wrong calls', value: wrong / n },
        { key: 'alarms', label: 'False alarms', value: alarms / n },
      ],
      caption: 'Calls a day, on the practice days',
    },
  };
}

/** On a coin level, a perpetual's leverage: nothing is borrowed, and the cost is the forced close. */
function leverage({ draft }: ToolInput): Reading {
  const r = {
    id: 'borrowing' as const,
    name: 'Leverage',
    question: 'Does your leverage leave the price enough room?',
    about:
      'A perpetual lets a bot hold up to its leverage setting times its money. The higher the setting, the smaller the move against a position that uses up its margin. This counts every time a position was closed by force.',
  };
  if (!draft?.days.length) return waiting(r.id, r.name, r.question, r.about);
  const days = draft.days;
  const closes = total(days, (d) => d.liquidations);
  const hit = days.filter((d) => d.liquidations > 0).length;
  if (closes === 0)
    return {
      ...r,
      status: 'good',
      value: 'none',
      headline: 'No position was closed by force on any practice day.',
    };
  return {
    ...r,
    status: 'fix',
    value: plural(closes, 'forced close'),
    headline: `A position was closed by force ${plural(closes, 'time')}, on ${hit} of ${days.length} practice days. Each one loses the margin behind it (on cross margin, the account), costs 0.5% of the position and benches the bot for 30 ticks.`,
    try: 'Lower the leverage setting to give the price more room, or close the position yourself when Room before forced close runs low.',
    chart: {
      kind: 'days',
      values: days.map((d) => d.liquidations),
      tone: 'you',
      label: `Forced closes on each of ${days.length} practice days`,
      caption: 'Forced closes, day by day',
    },
  };
}

function borrowing(input: ToolInput): Reading {
  if (input.level.coin) return leverage(input);
  const { draft } = input;
  const r = {
    id: 'borrowing' as const,
    name: 'Borrowing',
    question: 'Is borrowed money helping or hurting?',
    about:
      'A margin or futures account lets a bot hold more than it could pay for and sell short. This counts what that cost: the carrying cost of what was borrowed, and every time a losing position was closed by force.',
  };
  if (!draft?.days.length) return waiting(r.id, r.name, r.question, r.about);
  const days = draft.days;
  const closes = total(days, (d) => d.liquidations);
  const hit = days.filter((d) => d.liquidations > 0).length;
  const carry = -mean(days.map((d) => d.split.carry));
  if (closes > 0)
    return {
      ...r,
      status: 'fix',
      value: plural(closes, 'forced close'),
      headline: `A position was closed by force ${plural(closes, 'time')}, on ${hit} of ${days.length} practice days. Each one makes the loss final, costs a fee and keeps the bot out of trading for a while.`,
      try: 'Trade smaller, add a stop that gets out first, or check the room before a forced close and close when it runs low.',
      chart: {
        kind: 'days',
        values: days.map((d) => d.liquidations),
        tone: 'you',
        label: `Forced closes on each of ${days.length} practice days`,
        caption: 'Forced closes, day by day',
      },
    };
  return {
    ...r,
    status: carry > 0 ? 'note' : 'good',
    value: carry >= 1 ? `${dollars(carry)}/day` : 'no cost',
    headline:
      carry >= 1
        ? `No forced closes. Borrowing costs you ${dollars(carry)} a day.`
        : 'No forced closes, and nothing paid for borrowing.',
    try:
      carry >= 50
        ? 'Carrying cost grows with time held: close sooner, or use futures, which have none.'
        : undefined,
  };
}

function funding({ draft, base }: ToolInput): Reading {
  const r = {
    id: 'funding' as const,
    name: 'Funding',
    question: 'Does funding pay you or cost you?',
    about:
      'What funding paid your fund on the practice days, less what it cost. At each payment, every 60 ticks, longs pay shorts while the funding rate is above zero, and shorts pay longs while it is below. A position not held on the tick of a payment pays nothing.',
  };
  if (!draft?.days.length) return waiting(r.id, r.name, r.question, r.about);
  const days = draft.days;
  const each = days.map((d) => d.split.funding);
  const avg = mean(each);
  const cmp = base && !sameBot(draft, base) && paired(draft, base) ? base : null;
  const baseEach = cmp ? cmp.days.map((d) => d.split.funding) : null;
  if (each.every((v) => Math.abs(v) < 1) && (!baseEach || baseEach.every((v) => Math.abs(v) < 1)))
    return {
      ...r,
      status: 'idle',
      value: '$0',
      headline: 'Your bots held no perpetual on a payment tick, so funding neither paid nor cost anything.',
      try: 'While the funding rate is above zero, a short on a perpetual is paid that rate at each payment.',
    };
  const paidDays = each.filter((v) => v >= 1).length;
  const absPnl = mean(days.map((d) => Math.abs(d.pnlUsd))) || 1;
  const status: Status = avg >= 1 ? 'good' : -avg > 0.25 * absPnl ? 'fix' : 'note';
  return {
    ...r,
    status,
    value: `${signedDollars(avg)}/day`,
    delta: baseEach ? { value: avg - mean(baseEach), better: 'up', unit: 'usd' } : null,
    headline:
      avg >= 1
        ? `Funding pays your fund ${dollars(avg)} on an average practice day, and pays on ${paidDays} of ${days.length} days: your bots hold the side that is paid.`
        : `Funding costs your fund ${dollars(-avg)} on an average practice day: your bots hold the side that pays.`,
    note: COIN_PRACTICE,
    try:
      avg >= 1
        ? 'Hold the position only while the rate pays you: when the funding rate changes sign, so does who pays.'
        : 'Pay less: read Funding rate and Time to funding, and be out of a long when a payment is due while the rate is above zero. Or take the side that is paid: a short is paid that rate.',
    chart: {
      kind: 'days',
      values: each,
      base: baseEach,
      tone: 'signed',
      label: `Funding on each of ${days.length} practice days, averaging ${signedDollars(avg)}.`,
      caption: baseEach ? 'Funding per practice day (grey: the comparison)' : 'Funding per practice day',
    },
  };
}

function team({ level, draft, base }: ToolInput): Reading {
  const r = {
    id: 'team' as const,
    name: 'The team',
    question: 'Is every bot pulling its weight?',
    about:
      'Your fund’s result is the sum of its bots’. This splits the average practice day by bot, so you can see which one earns and which one gives it back.',
  };
  const seats = levelBots(level);
  if (seats.length < 2) return { ...r, status: 'idle', headline: 'This level has one bot.' };
  if (!draft?.days.length) return waiting(r.id, r.name, r.question, r.about);
  const avg = (m: Measured, k: number) => mean(m.days.map((d) => d.botPnlUsd[k] ?? 0));
  const cmp = base && !sameBot(draft, base) && paired(draft, base) ? base : null;
  const rows = seats.map((seat, k) => ({
    key: `bot${k}`,
    label: seat.name,
    value: avg(draft, k),
    base: cmp ? avg(cmp, k) : null,
  }));
  const losers = rows.filter((x) => x.value < 0);
  const both = draft.days.filter((d) => d.botPnlUsd.every((v) => v > 0)).length;
  const worstBot = [...rows].sort((a, b) => a.value - b.value)[0]!;
  return {
    ...r,
    status: losers.length ? 'fix' : both < draft.days.length ? 'note' : 'good',
    value: `${both} of ${draft.days.length} days`,
    headline: losers.length
      ? `Your ${worstBot.label} loses ${dollars(-worstBot.value)} on an average day. Every bot is in profit on ${both} of ${draft.days.length} days.`
      : `Every bot earns on an average day, and all of them are in profit on ${both} of ${draft.days.length} days.`,
    try: losers.length
      ? `Open the ${worstBot.label}’s board. If it cannot see what hurts it, have a teammate say so on the radio.`
      : undefined,
    chart: { kind: 'split', rows },
  };
}

const TOOLS: Record<ToolId, (input: ToolInput) => Reading> = {
  impact,
  goals,
  outlook,
  worst,
  sources,
  pickoffs,
  inventory,
  style,
  tickets,
  rivals,
  desk,
  borrowing,
  funding,
  team,
};

export const ALL_TOOLS: ToolId[] = [
  'impact',
  'goals',
  'outlook',
  'worst',
  'sources',
  'pickoffs',
  'inventory',
  'style',
  'tickets',
  'rivals',
  'desk',
  'borrowing',
  'funding',
  'team',
];

/**
 * The tools that fit a level, in the order the workshop shows them. Tools about parts of the game a
 * level does not have (a news desk, a second bot, an account that borrows, rivals) are left out.
 */
export function analystToolsFor(level: LevelDef): ToolId[] {
  const seats = levelBots(level);
  const borrows = seats.some((b) => b.accounts.some((a) => a === 'margin' || a === 'futures'));
  // A perpetual has no borrowing to pay for: its tools are its leverage (the forced close) and funding.
  const perp = seats.some((b) => b.accounts.includes('perp'));
  const tools: (ToolId | false)[] = [
    'impact',
    'outlook',
    !!level.desk && 'desk',
    seats.length > 1 && 'team',
    (borrows || perp) && 'borrowing',
    perp && 'funding',
    'worst',
    'sources',
    'pickoffs',
    'inventory',
    'style',
    'tickets',
    level.rivals.length > 0 && 'rivals',
  ];
  return tools.filter((t): t is ToolId => t !== false);
}

/** A reading said in a coin market's words: coins for shares, price steps for cents, no closing bell. */
function inCoinWords(r: Reading, level: LevelDef): Reading {
  const coin = level.coin;
  if (!coin) return r;
  const say = (t: string) => marketWords(t, coin);
  const chart =
    r.chart && 'caption' in r.chart && 'label' in r.chart
      ? { ...r.chart, label: say(r.chart.label), caption: say(r.chart.caption) }
      : r.chart;
  return {
    ...r,
    question: say(r.question),
    about: say(r.about),
    headline: say(r.headline),
    ...(r.try === undefined ? {} : { try: say(r.try) }),
    ...(chart ? { chart } : {}),
  };
}

/** Run the chosen tools (all by default), in the given order. */
export function runTools(input: ToolInput, ids: readonly ToolId[] = ALL_TOOLS): Reading[] {
  return ids.map((id) => inCoinWords(TOOLS[id](input), input.level));
}
