/**
 * Everything the simulation worker computes, kept free of worker plumbing so Node
 * tests (and anything else) can import it; worker.ts only exposes it over comlink.
 *
 * - run: the shown window captured tick by tick for the viewer, plus its DayStats.
 * - stars: the three stars; the hidden star days are measured once and returned.
 * - suite: a paired A/B test of two versions over the same hidden days.
 * - profile: a playbook measured over 20 hidden practice days (memoized), which
 *   feeds the live impact view and the analyst tools.
 */
import {
  evaluateStars,
  LEVEL_BY_ID,
  type LevelDef,
  type LevelRun,
  type RunMetrics,
  runLevel,
} from '@tb/content';
import { FillKind, type FundResult, type Match, RETAIL, results, UNITS_PER_DOLLAR } from '@tb/engine';
import { type CompiledPlaybook, compile, NodeState, type Playbook, replayTrace } from '@tb/playbook';
import type {
  BookOrder,
  DayStats,
  FillView,
  Profile,
  RunView,
  SplitUsd,
  StarsResult,
  SuiteResult,
  TicketUse,
  UnitInfo,
} from './types.ts';

/** Trading-jacket colors; index 0 (gold) is always the player's fund. */
export const JACKETS = [
  '#F2B134',
  '#2FB9A6',
  '#D9468F',
  '#9BC53D',
  '#5BC0EB',
  '#FF7F51',
  '#8E6FD8',
  '#ECE7DA',
];

/** The `pickedBy` name for the Street's arbitrage sweeping a stale quote. */
export const STREET_SWEEP = 'Street sweep';

const STREET_LEVELS = 6;
const PROFILE_CACHE = 24;

export function level(id: string): LevelDef {
  const l = LEVEL_BY_ID.get(id);
  if (!l) throw new Error(`no level ${id}`);
  return l;
}

function badge(name: string, used: Set<string>): string {
  const letters = name.replace(/[^A-Za-z]/g, '').toUpperCase();
  for (const c of [letters.slice(0, 3), `${letters[0]}${letters.slice(-2)}`, `${letters.slice(0, 2)}X`]) {
    if (c.length === 3 && !used.has(c)) {
      used.add(c);
      return c;
    }
  }
  return letters.slice(0, 3);
}

/** Engine units ($0.0001) to whole dollars, never a negative zero. */
function usd(units: number): number {
  return Math.round(units / UNITS_PER_DOLLAR) || 0;
}

// ── Ticket usage ────────────────────────────────────────────────────────────

/** Raw counts behind TicketUse, indexed like compile(pb).ids. Add days up before taking shares. */
export interface UsageCounts {
  /** Decisions the bot made (ticks that recorded a trace). */
  decisions: number;
  reached: number[];
  passed: number[];
  ran: number[];
}

export function emptyUsage(nodes: number): UsageCounts {
  const zeros = () => new Array<number>(nodes).fill(0);
  return { decisions: 0, reached: zeros(), passed: zeros(), ran: zeros() };
}

/** Replay each decision trace over the tree and count how far evaluation got at every node. */
export function countUsage(c: CompiledPlaybook, traces: readonly (Uint8Array | null)[]): UsageCounts {
  const u = emptyUsage(c.ids.length);
  for (const t of traces) {
    if (!t) continue;
    const states = replayTrace(c, t);
    u.decisions += 1;
    for (let i = 0; i < states.length; i++) {
      const st = states[i]!;
      if (st >= NodeState.FAILED) u.reached[i] += 1;
      if (st >= NodeState.PASSED) u.passed[i] += 1;
      if (st === NodeState.EXECUTED) u.ran[i] += 1;
    }
  }
  return u;
}

export function addUsage(into: UsageCounts, from: UsageCounts): UsageCounts {
  into.decisions += from.decisions;
  for (let i = 0; i < into.reached.length; i++) {
    into.reached[i] += from.reached[i]!;
    into.passed[i] += from.passed[i]!;
    into.ran[i] += from.ran[i]!;
  }
  return into;
}

/** Counts as shares (0–1) of all decisions, per node id. */
export function usageShares(ids: readonly string[], u: UsageCounts): Record<string, TicketUse> {
  const per = u.decisions || 1;
  const out: Record<string, TicketUse> = {};
  ids.forEach((id, i) => {
    out[id] = { reached: u.reached[i]! / per, passed: u.passed[i]! / per, ran: u.ran[i]! / per };
  });
  return out;
}

// ── One day ─────────────────────────────────────────────────────────────────

/**
 * The fund's P&L split in whole dollars. In engine units the parts add up exactly
 * (scoring.ts): pnl = spread + swept + take + weather + rebates − fees − closeFees,
 * and score = pnl − risk − penalty. Rounding each part on its own can leave them a
 * few dollars off the rounded total, so this rounds the running total instead: the
 * first five parts sum to pnlUsd and all seven to scoreUsd exactly, and every part
 * stays within $1 of its exact value (and keeps its sign).
 */
function splitUsd(f: FundResult): SplitUsd {
  const s = f.split;
  let total = 0;
  let shown = 0;
  const part = (units: number): number => {
    total += units;
    const next = usd(total);
    const d = next - shown;
    shown = next;
    return d;
  };
  return {
    spread: part(s.spread),
    swept: part(s.swept),
    take: part(s.take),
    weather: part(s.weather),
    fees: part(s.rebates - s.fees - s.closeFees),
    risk: part(-f.risk),
    penalty: part(-f.penalty),
  };
}

function dayOf(run: LevelRun, variant: number): DayStats {
  const m = run.match;
  const me = run.playerUnit;
  const fund = results(m).find((r) => r.id === m.units[me]!.fund)!;
  // Stale-quote pick-offs, selected exactly like runLevel's `sniped` count. The only
  // non-unit taker that can reach a resting order here is the arb (RETAIL is skipped).
  const lost = new Map<string, number>();
  for (const f of m.rec!.fills) {
    if (f.maker !== me || f.taker === RETAIL || f.kind === FillKind.FLATTEN) continue;
    if (-f.side * (f.r - f.px) >= 0) continue;
    const who = f.taker >= 0 ? m.funds[m.units[f.taker]!.fund]!.name : STREET_SWEEP;
    lost.set(who, (lost.get(who) ?? 0) + f.qty * Math.abs(f.r - f.px));
  }
  const pickedBy: Record<string, number> = {};
  for (const [who, units] of lost) pickedBy[who] = usd(units);
  const x = run.metrics;
  return {
    variant,
    scoreUsd: x.scoreUsd || 0,
    pnlUsd: x.pnlUsd || 0,
    split: splitUsd(fund),
    fills: x.fills,
    passivePct: x.passivePct,
    maxAbsPos: x.maxAbsPos,
    sniped: x.sniped,
    losingSnipes: x.losingSnipes,
    pickedBy,
  };
}

export interface DayRun {
  day: DayStats;
  /** Exactly `runLevel(level, pb, variant).metrics`: what evaluateStars expects. */
  metrics: RunMetrics;
  /** Raw ticket counts for this day; sum days with addUsage before taking shares. */
  usage: UsageCounts;
  /** The finished, recorded run. */
  run: LevelRun;
}

export interface DayOptions {
  /** compile(pb), when measuring several days of one playbook. */
  compiled?: CompiledPlaybook;
  /** Extra per-tick hook (the viewer captures books and depth with it). */
  onTick?: (m: Match) => void;
}

/** Run one day with recording on, and measure it. Recording does not change the run. */
export function measureDay(lv: LevelDef, pb: Playbook, variant: number, opts: DayOptions = {}): DayRun {
  const run = runLevel(lv, pb, variant, { record: true, onTick: opts.onTick });
  const usage = countUsage(opts.compiled ?? compile(pb), run.match.rec!.traces[run.playerUnit]!);
  return { day: dayOf(run, variant), metrics: run.metrics, usage, run };
}

export function dayStats(lv: LevelDef, pb: Playbook, variant: number): DayStats {
  return measureDay(lv, pb, variant).day;
}

// ── Worker API ──────────────────────────────────────────────────────────────

function capture(lv: LevelDef, pb: Playbook): RunView {
  const r: number[] = [];
  const half: number[] = [];
  const streetBid: number[] = [];
  const streetAsk: number[] = [];
  const streetBidDepth: number[][] = [];
  const streetAskDepth: number[][] = [];
  const books: BookOrder[][] = [];
  const fills: FillView[] = [];
  const fillStart: number[] = [];
  const pos: number[][] = [];
  const equity: number[][] = [];
  const onTick = (m: Match) => {
    const k = m.i - 1;
    const pit = m.pits[0]!;
    r.push(pit.r);
    half.push(pit.half);
    streetBid.push(pit.bidStreet.best);
    streetAsk.push(pit.askStreet.best);
    streetBidDepth.push(pit.bidStreet.avail.slice(0, STREET_LEVELS));
    streetAskDepth.push(pit.askStreet.avail.slice(0, STREET_LEVELS));
    books.push(
      [...pit.bids, ...pit.asks].map((o) => ({
        unit: o.unit,
        side: o.side,
        px: o.px,
        qty: o.qty,
        born: o.born,
      })),
    );
    fillStart.push(fills.length);
    for (const f of m.tickFills) {
      fills.push({
        i: k,
        taker: f.taker,
        maker: f.maker,
        side: f.side,
        px: f.px,
        qty: f.qty,
        kind: f.kind,
        r: f.r,
      });
    }
    m.units.forEach((u, n) => {
      if (!pos[n]) pos[n] = [];
      if (!equity[n]) equity[n] = [];
      pos[n].push(u.pos);
      equity[n].push(m.equity(u));
    });
  };
  const shown = measureDay(lv, pb, 0, { onTick });
  const m = shown.run.match;
  const player = shown.run.playerUnit;
  fillStart.push(fills.length);
  const used = new Set<string>();
  const units: UnitInfo[] = m.units.map((u) => {
    const fund = m.funds[u.fund]!;
    return {
      id: u.id,
      fund: u.fund,
      name: fund.npc ? fund.name : u.name,
      cls: u.cls,
      npc: fund.npc,
      badge: badge(fund.npc ? fund.name : 'You', used),
      jacket: JACKETS[u.fund % JACKETS.length]!,
    };
  });
  return {
    levelId: lv.id,
    symbol: lv.scenario.synth.symbol,
    modelledOn: lv.scenario.modelledOn,
    ticks: r.length,
    units,
    player,
    r,
    half,
    streetBid,
    streetAsk,
    streetBidDepth,
    streetAskDepth,
    books,
    fills,
    fillStart,
    pos,
    equity,
    capital: m.units.map((u) => u.capital),
    traces: m.rec!.traces[player]!.map((t) => (t ? Array.from(t) : null)),
    results: results(m),
    metrics: shown.metrics,
    playbook: pb,
    day: shown.day,
  };
}

/** The level's shown window (variant 0), captured for the viewer. */
export function run(levelId: string, pb: Playbook): RunView {
  return capture(level(levelId), pb);
}

/** All three stars. The hidden star days (variants 1…hiddenWindows) run once and come back for the debrief. */
export function stars(levelId: string, pb: Playbook, metrics: RunMetrics): StarsResult {
  const lv = level(levelId);
  const compiled = compile(pb);
  const hidden = Array.from({ length: lv.hiddenWindows }, (_, k) => measureDay(lv, pb, k + 1, { compiled }));
  const hiddenMetrics = hidden.map((h) => h.metrics);
  return { stars: evaluateStars(lv, pb, metrics, hiddenMetrics), days: hidden.map((h) => h.day) };
}

/** Paired A/B over fresh hidden windows: same windows and seeds for both versions. */
export function suite(levelId: string, a: Playbook, b: Playbook, windows = 20): SuiteResult {
  const lv = level(levelId);
  const diffs: number[] = [];
  let aSum = 0;
  let bSum = 0;
  for (let k = 1; k <= windows; k++) {
    const ra = runLevel(lv, a, 100 + k).metrics.scoreUsd;
    const rb = runLevel(lv, b, 100 + k).metrics.scoreUsd;
    diffs.push(ra - rb);
    aSum += ra;
    bSum += rb;
  }
  const mean = diffs.reduce((s, d) => s + d, 0) / windows;
  const sd = Math.sqrt(diffs.reduce((s, d) => s + (d - mean) ** 2, 0) / Math.max(1, windows - 1));
  return {
    windows,
    meanDiffUsd: Math.round(mean),
    ciUsd: Math.round((2.09 * sd) / Math.sqrt(windows)),
    winRate: diffs.filter((d) => d > 0).length / windows,
    aMeanUsd: Math.round(aSum / windows),
    bMeanUsd: Math.round(bSum / windows),
  };
}

// ── Profiles ────────────────────────────────────────────────────────────────

/** Most recently used last. */
const profiles = new Map<string, Profile>();

/** Fingerprint of (level, days, playbook): equal keys mean identical profiles. */
export function profileKey(levelId: string, pb: Playbook, windows = 20, first = 101): string {
  return `${levelId}|${first}|${windows}|${JSON.stringify(pb)}`;
}

/**
 * A playbook measured over hidden days first…first+windows−1 (by default 101…120,
 * the days `suite` uses, so two profiles pair up day by day), plus the shown window
 * kept apart. Memoized: re-profiling an unchanged playbook returns the cached object,
 * so treat the result as read-only.
 */
export function profile(levelId: string, pb: Playbook, windows = 20, first = 101): Profile {
  const key = profileKey(levelId, pb, windows, first);
  const hit = profiles.get(key);
  if (hit) {
    profiles.delete(key);
    profiles.set(key, hit);
    return hit;
  }
  const t0 = performance.now();
  const lv = level(levelId);
  const compiled = compile(pb);
  const variants = Array.from({ length: windows }, (_, k) => first + k);
  const usage = emptyUsage(compiled.ids.length);
  const days = variants.map((v) => {
    const d = measureDay(lv, pb, v, { compiled });
    addUsage(usage, d.usage);
    return d.day;
  });
  const shown = measureDay(lv, pb, 0, { compiled });
  const p: Profile = {
    key,
    levelId,
    variants,
    days,
    shown: shown.day,
    shownMetrics: shown.metrics,
    usage: usageShares(compiled.ids, usage),
    decisions: usage.decisions,
    ms: Math.round(performance.now() - t0),
  };
  profiles.set(key, p);
  if (profiles.size > PROFILE_CACHE) profiles.delete(profiles.keys().next().value!);
  return p;
}

/** Forget every memoized profile. */
export function clearProfiles(): void {
  profiles.clear();
}
