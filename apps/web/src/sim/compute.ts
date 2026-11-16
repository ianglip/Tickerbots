/**
 * Everything the simulation worker computes, kept free of worker plumbing so Node
 * tests (and anything else) can import it; worker.ts only exposes it over comlink.
 *
 * - run: the shown window captured tick by tick for the viewer, plus its DayStats.
 * - stars: the three stars; the hidden star days are measured once and returned.
 * - suite: a paired A/B test of two versions over the same hidden days.
 * - profile: a fund measured over 20 hidden practice days (memoized), which
 *   feeds the live impact view and the analyst tools.
 *
 * Each takes an Entry: the player's whole fund (every bot's playbook and trade
 * type, and the news desk), or a lone playbook standing in for the first bot.
 * Nothing here waits on anything: a language model's readings are fetched by the
 * worker beforehand (readings.ts) and handed in.
 */
import {
  asLoadout,
  botDials,
  evaluateStars,
  type Guest,
  LEVEL_BY_ID,
  type LevelDef,
  type LevelRun,
  type Loadout,
  levelBots,
  type RunMetrics,
  runLevel,
} from '@tb/content';
import type { LlmReadings } from '@tb/desk';
import {
  FillKind,
  type FundResult,
  type Match,
  RETAIL,
  results,
  UNITS_PER_DOLLAR,
  UnitView,
} from '@tb/engine';
import { type CompiledPlaybook, compile, NodeState, type Playbook, replayTrace } from '@tb/playbook';
import type {
  BookOrder,
  BotView,
  CoinView,
  DayStats,
  FillView,
  FundingPay,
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

/** What a run is given: the player's whole fund, or one playbook standing in for its first bot. */
export type Entry = Playbook | Loadout;

/** A language model's readings of one day's news, by window variant; undefined when there are none. */
export type Readings = (variant: number) => LlmReadings | undefined;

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
 * (scoring.ts): pnl = spread + swept + take + weather + rebates − fees − closeFees
 * − carry − desk + funding, and score = pnl − risk − penalty. Rounding each part on
 * its own can leave them a few dollars off the rounded total, so this rounds the
 * running total instead: the first eight parts sum to pnlUsd and all ten to scoreUsd
 * exactly, and every part stays within $1 of its exact value (and keeps its sign).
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
    carry: part(-s.carry),
    desk: part(-s.desk),
    funding: part(s.funding),
    risk: part(-f.risk),
    penalty: part(-f.penalty),
  };
}

function dayOf(run: LevelRun, variant: number): DayStats {
  const m = run.match;
  const mine = new Set(run.playerUnits);
  const fund = results(m).find((r) => r.id === m.units[run.playerUnit]!.fund)!;
  // Stale-quote pick-offs, selected exactly like runLevel's `sniped` count. The only
  // non-unit taker that can reach a resting order here is the arb (RETAIL is skipped).
  const lost = new Map<string, number>();
  for (const f of m.rec!.fills) {
    if (!mine.has(f.maker) || f.taker === RETAIL || f.kind === FillKind.FLATTEN) continue;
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
    botPnlUsd: x.botPnlUsd.map((v) => v || 0),
    split: splitUsd(fund),
    fills: x.fills,
    passivePct: x.passivePct,
    maxAbsPos: x.maxAbsPos,
    sniped: x.sniped,
    losingSnipes: x.losingSnipes,
    pickedBy,
    liquidations: x.liquidations,
    signals: x.signals,
    rightCalls: x.rightCalls,
    wrongCalls: x.wrongCalls,
    falseAlarms: x.falseAlarms,
  };
}

export interface DayRun {
  day: DayStats;
  /** Exactly `runLevel(level, entry, variant).metrics`: what evaluateStars expects. */
  metrics: RunMetrics;
  /** Raw ticket counts of the bot in focus for this day; sum days with addUsage before taking shares. */
  usage: UsageCounts;
  /** The finished, recorded run. */
  run: LevelRun;
}

export interface DayOptions {
  /** Which of the fund's bots `usage` is about (default: the first). */
  focus?: number;
  /** compile() of that bot's playbook, when measuring several days of one fund. */
  compiled?: CompiledPlaybook;
  /** Extra per-tick hook (the viewer captures books and depth with it). */
  onTick?: (m: Match) => void;
  /** A language model's readings of this day's news. Without them such a reader says nothing. */
  readings?: LlmReadings;
  /** Other players' funds in the same pit (a ranked match). */
  guests?: readonly Guest[];
}

/** Which day a viewer's run is, and who else is in the pit. */
export interface PitOptions {
  /** The practice day (default 0, the level's shown window). */
  variant?: number;
  /** Other players' funds, seated after the player's own: each gets lanes under its own name. */
  guests?: readonly Guest[];
}

/** The bot a caller asked to focus on, kept inside the fund. */
function focusOf(loadout: Loadout, focus = 0): number {
  return Math.max(0, Math.min(loadout.bots.length - 1, Math.trunc(focus)));
}

/** Run one day with recording on, and measure it. Recording does not change the run. */
export function measureDay(lv: LevelDef, entry: Entry, variant: number, opts: DayOptions = {}): DayRun {
  const loadout = asLoadout(lv, entry);
  const focus = focusOf(loadout, opts.focus);
  const run = runLevel(lv, loadout, variant, {
    record: true,
    onTick: opts.onTick,
    readings: opts.readings,
    guests: opts.guests,
  });
  const compiled = opts.compiled ?? compile(loadout.bots[focus]!.playbook);
  const usage = countUsage(compiled, run.match.rec!.traces[run.playerUnits[focus]!]!);
  return { day: dayOf(run, variant), metrics: run.metrics, usage, run };
}

export function dayStats(lv: LevelDef, entry: Entry, variant: number): DayStats {
  return measureDay(lv, entry, variant).day;
}

// ── Worker API ──────────────────────────────────────────────────────────────

function capture(
  lv: LevelDef,
  entry: Entry,
  focusAt: number,
  readings?: LlmReadings,
  pit: PitOptions = {},
): RunView {
  const loadout = asLoadout(lv, entry);
  const focus = focusOf(loadout, focusAt);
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
  const payments: FundingPay[] = [];
  const paid: number[] = [];
  // The room each of the player's bots has before a forced close, by unit: what its own view reads.
  const room = new Map<number, number[]>();
  let looking: UnitView | null = null;
  const onTick = (m: Match) => {
    const k = m.i - 1;
    const pit = m.pits[0]!;
    if (lv.coin) {
      looking ??= new UnitView(m);
      for (const id of m.funds[0]!.units) {
        looking.bind(m.units[id]!);
        const row = room.get(id) ?? [];
        if (row.length === 0) room.set(id, row);
        row.push(looking.liqDistBps);
      }
    }
    // A funding payment shows as a change in what a unit has been paid so far.
    for (const u of m.units) {
      const before = paid[u.id] ?? 0;
      if (u.funding !== before && u.fund === 0) {
        payments.push({
          i: k,
          unit: u.id,
          usd: usd(u.funding - before),
          ppm: m.series.cols[pit.col]!.fund?.[k] ?? 0,
        });
      }
      paid[u.id] = u.funding;
    }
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
  const shown = measureDay(lv, loadout, pit.variant ?? 0, { onTick, focus, readings, guests: pit.guests });
  const m = shown.run.match;
  const mine = shown.run.playerUnits;
  fillStart.push(fills.length);
  const slots = levelBots(lv);
  const bots: BotView[] = loadout.bots.map((b, k) => ({
    unit: mine[k]!,
    name: slots[k]!.name,
    cls: slots[k]!.cls,
    account: b.account,
    ...(b.account === 'perp' ? botDials(slots[k]!, b) : {}),
    playbook: b.playbook,
    traces: m.rec!.traces[mine[k]!]!.map((t) => (t ? Array.from(t) : null)),
  }));
  const col = m.series.cols[m.pits[0]!.col]!;
  const coin: CoinView | undefined = lv.coin && {
    funding: Array.from(col.fund ?? new Float64Array(r.length)),
    fundingEvery: m.params.rules.fundingEvery,
    payments,
    forced: Array.from(col.liq ?? new Float64Array(r.length)),
    room: mine.map((id) => room.get(id) ?? []),
  };
  const used = new Set<string>();
  const myFund = m.units[mine[0]!]!.fund;
  const units: UnitInfo[] = m.units.map((u) => {
    const fund = m.funds[u.fund]!;
    // A lone bot is simply "You". In a fund of several, each goes by the seat it fills.
    const seat = bots.length > 1 ? bots.find((b) => b.unit === u.id)?.name : undefined;
    // Another player's fund goes by its player's name, and in a fund of several by the seat as well.
    const guest = !fund.npc && u.fund !== myFund;
    const guestSeat = slots[fund.units.indexOf(u.id)]?.name.toLowerCase();
    const guestName = slots.length > 1 && guestSeat ? `${fund.name}’s ${guestSeat}` : fund.name;
    return {
      id: u.id,
      fund: u.fund,
      name: fund.npc ? fund.name : guest ? guestName : seat ? `Your ${seat.toLowerCase()}` : u.name,
      cls: u.cls,
      npc: fund.npc,
      badge: badge(fund.npc || guest ? fund.name : (seat ?? 'You'), used),
      jacket: JACKETS[u.fund % JACKETS.length]!,
    };
  });
  const desk = shown.run.desk;
  return {
    levelId: lv.id,
    symbol: lv.scenario.synth.symbol,
    modelledOn: lv.scenario.modelledOn,
    ticks: r.length,
    units,
    player: bots[focus]!.unit,
    bots,
    news: shown.run.news,
    desk: desk
      ? { spec: loadout.desk, reads: desk.reads, grades: shown.run.grades, unread: desk.unread, error: null }
      : null,
    says: m
      .rec!.says.filter((x) => mine.includes(x.unit))
      .map((x) => ({ i: x.tick - m.series.tick0, unit: x.unit, ch: x.ch, v: x.v })),
    ...(coin ? { coin } : {}),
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
    traces: bots[focus]!.traces,
    results: results(m),
    metrics: shown.metrics,
    playbook: bots[focus]!.playbook,
    day: shown.day,
  };
}

/**
 * A day captured for the viewer, following the bot in `focus`: the level's shown window (variant 0)
 * unless `pit` names another day, with any guests it names trading in the same pit.
 */
export function run(
  levelId: string,
  entry: Entry,
  focus = 0,
  readings?: LlmReadings,
  pit?: PitOptions,
): RunView {
  return capture(level(levelId), entry, focus, readings, pit);
}

/** All three stars. The hidden star days (variants 1…hiddenWindows) run once and come back for the debrief. */
export function stars(levelId: string, entry: Entry, metrics: RunMetrics, readings?: Readings): StarsResult {
  const lv = level(levelId);
  const loadout = asLoadout(lv, entry);
  const compiled = compile(loadout.bots[0]!.playbook);
  const hidden = Array.from({ length: lv.hiddenWindows }, (_, k) =>
    measureDay(lv, loadout, k + 1, { compiled, readings: readings?.(k + 1) }),
  );
  const hiddenMetrics = hidden.map((h) => h.metrics);
  return { stars: evaluateStars(lv, loadout, metrics, hiddenMetrics), days: hidden.map((h) => h.day) };
}

/** The first hidden day `suite` and `profile` measure by default. */
export const SUITE_FIRST = 101;

/** Paired A/B over fresh hidden windows: same windows and seeds for both versions. */
export function suite(
  levelId: string,
  a: Entry,
  b: Entry,
  windows = 20,
  readA?: Readings,
  readB?: Readings,
): SuiteResult {
  const lv = level(levelId);
  const diffs: number[] = [];
  let aSum = 0;
  let bSum = 0;
  for (let k = 0; k < windows; k++) {
    const v = SUITE_FIRST + k;
    const ra = runLevel(lv, a, v, { readings: readA?.(v) }).metrics.scoreUsd;
    const rb = runLevel(lv, b, v, { readings: readB?.(v) }).metrics.scoreUsd;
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

/** Fingerprint of (level, days, fund, bot in focus): equal keys mean identical profiles. */
export function profileKey(
  levelId: string,
  entry: Entry,
  windows = 20,
  first = SUITE_FIRST,
  focus = 0,
): string {
  return `${levelId}|${first}|${windows}|${focus}|${JSON.stringify(entry)}`;
}

/**
 * A fund measured over hidden days first…first+windows−1 (by default 101…120,
 * the days `suite` uses, so two profiles pair up day by day), plus the shown window
 * kept apart. `usage` follows the bot in `focus`. Memoized: re-profiling an unchanged
 * fund returns the cached object, so treat the result as read-only. A profile in
 * which a language model left news unread is not kept, so the next try asks again.
 */
export function profile(
  levelId: string,
  entry: Entry,
  windows = 20,
  first = SUITE_FIRST,
  focusAt = 0,
  readings?: Readings,
): Profile {
  const lv = level(levelId);
  const loadout = asLoadout(lv, entry);
  const focus = focusOf(loadout, focusAt);
  const key = profileKey(levelId, entry, windows, first, focus);
  const hit = profiles.get(key);
  if (hit) {
    profiles.delete(key);
    profiles.set(key, hit);
    return hit;
  }
  const t0 = performance.now();
  const compiled = compile(loadout.bots[focus]!.playbook);
  const variants = Array.from({ length: windows }, (_, k) => first + k);
  const usage = emptyUsage(compiled.ids.length);
  let unread = 0;
  const days = variants.map((v) => {
    const d = measureDay(lv, loadout, v, { compiled, focus, readings: readings?.(v) });
    addUsage(usage, d.usage);
    unread += d.metrics.unread;
    return d.day;
  });
  const shown = measureDay(lv, loadout, 0, { compiled, focus, readings: readings?.(0) });
  unread += shown.metrics.unread;
  const p: Profile = {
    key,
    levelId,
    focus,
    variants,
    days,
    shown: shown.day,
    shownMetrics: shown.metrics,
    usage: usageShares(compiled.ids, usage),
    decisions: usage.decisions,
    ms: Math.round(performance.now() - t0),
  };
  if (unread > 0) return p;
  profiles.set(key, p);
  if (profiles.size > PROFILE_CACHE) profiles.delete(profiles.keys().next().value!);
  return p;
}

/** Forget every memoized profile. */
export function clearProfiles(): void {
  profiles.clear();
}
