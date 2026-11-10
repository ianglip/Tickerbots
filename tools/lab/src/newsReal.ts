/**
 * The news lab on real days: recorded headlines against recorded prices.
 *
 * Practice days promise that news leads the price. Real days do not, so this is the honest check.
 * For every recorded day and every symbol with both frames and headlines, each reader is measured
 * two ways:
 *
 *   - the move after a call: when a reader calls a headline good or bad, how far did the real price
 *     go that way over the next one, five and ten minutes? No trading, no costs;
 *   - trading it: a Scalper that buys good calls, sells bad ones short and gets out later, in a pit
 *     with the cast, against twins that are told the same calls with every direction decided by a
 *     coin. A twin trades as often and pays the same costs, so the gap between them is what the
 *     reader's directions were worth.
 *
 * Three things keep the answer honest:
 *
 *   - errors are by day. Calls on one day share that day's market, so a day counts as one draw
 *     however many headlines it had;
 *   - every setting is chosen on days it is not judged on. A reader's call score and holding time are
 *     picked on the first half of its days and measured on the second, and then the other way round.
 *     The two together judge every day at a setting that day had no say in, and that is what the
 *     verdict is read from;
 *   - a headline is read no earlier than the words we hold existed. The archive keeps an article as
 *     it stood after its last edit, so an edited headline is read at the edit, and one edited after
 *     the session is left out.
 *
 * Real headlines and prices are vendor data: they are read from data/ and nothing here writes them
 * anywhere. A language-model reader is sent the ticker and the headline, nothing else.
 */
import { existsSync } from 'node:fs';
import { buildMatch, type FormatDef, NEWS_PIT } from '@tb/content';
import {
  CALL_SCORE,
  type DeskSpec,
  type LlmChoice,
  llmRequests,
  type ModelId,
  type NewsItem,
  type Reading,
  reader,
  runDesk,
} from '@tb/desk';
import { type FrameSeries, Match, results, type SignalEvent, UNITS_PER_DOLLAR } from '@tb/engine';
import { framesPath, listNewsDays, newsTick, readNewsDay, readSeriesFile } from '@tb/marketdata';
import { act, type Playbook, playbook, s, when } from '@tb/playbook';
import { dataRoot } from './series.ts';
import {
  clusterMean,
  clusterSkill,
  type Effect,
  effect,
  hash32,
  mean,
  rng32,
  se,
  strHash,
  studentTail,
} from './stats.ts';

// ── Days ────────────────────────────────────────────────────────────────────

export interface RealDay {
  date: string;
  symbol: string;
  /** The whole session, this symbol only. */
  series: FrameSeries;
  /** The day's headlines tagged with this symbol, as desk items. They carry no truth. */
  news: NewsItem[];
  /** Headlines edited after they were first published, and so read at the edit. */
  moved: number;
  /** Headlines left out because their last edit came after the session. */
  dropped: number;
}

/** What this study needs of one archived article. */
export interface Recorded {
  id: string;
  /** When it was first published, and when it was last edited: ISO 8601. */
  at: string;
  updatedAt: string;
  /** The tick it was first published on, counted from the day's open. */
  tick: number;
  symbols: readonly string[];
  headline: string;
}

/**
 * A symbol's headlines for one session, as desk items. Only articles first published while the
 * market was open count. Each is placed on the tick of its last edit: the words we hold did not
 * exist before then, and a reader that saw them earlier would be reading the future.
 */
export function realItems(
  date: string,
  symbol: string,
  records: readonly Recorded[],
  span: { tick0: number; ticks: number; sessionTicks: number },
): { news: NewsItem[]; moved: number; dropped: number } {
  const from = Math.max(0, span.tick0);
  const to = Math.min(span.sessionTicks, span.tick0 + span.ticks);
  const news: NewsItem[] = [];
  let moved = 0;
  let dropped = 0;
  for (const n of records) {
    const headline = n.headline.trim();
    if (headline === '' || n.tick < from || n.tick >= to || !n.symbols.includes(symbol)) continue;
    const tick = Math.max(n.tick, newsTick(date, n.updatedAt));
    if (tick >= to) {
      dropped += 1;
      continue;
    }
    if (tick > n.tick) moved += 1;
    news.push({
      id: n.id,
      tick,
      symbol,
      source: 'alpaca',
      kind: 'headline',
      // The ticker comes first so a reader knows which stock a shared headline is being judged for.
      headline: `${symbol}: ${headline}`,
      body: '',
    });
  }
  // An edit can move a headline past later ones; a desk reads in order of arrival.
  news.sort((a, b) => a.tick - b.tick);
  return { news, moved, dropped };
}

/** One recorded day: every symbol that has SIP frames and at least one headline during the session. */
export function loadRealDate(root: string, date: string): RealDay[] {
  const path = framesPath(root, 'sip', date);
  if (!existsSync(path)) return [];
  const day = readNewsDay(root, date);
  if (!day) return [];
  const all = readSeriesFile(path);
  const out: RealDay[] = [];
  all.symbols.forEach((symbol, col) => {
    const mine = realItems(date, symbol, day.items, all);
    if (mine.news.length === 0) return;
    out.push({ date, symbol, series: { ...all, symbols: [symbol], cols: [all.cols[col]!] }, ...mine });
  });
  return out;
}

/** Every recorded (day, symbol) that has SIP frames and at least one headline during the session. */
export function loadRealDays(root = dataRoot()): RealDay[] {
  return listNewsDays(root).flatMap((date) => loadRealDate(root, date));
}

const realKey = (d: { date: string; symbol: string }) => `${d.date}:${d.symbol}`;

// ── Readers ─────────────────────────────────────────────────────────────────

/** One reader on real headlines: this stock only, repeats dropped, readings weaker than `call` thrown away. */
export function realDesk(model: ModelId, llm?: LlmChoice, call = CALL_SCORE): DeskSpec {
  return {
    readers: [reader({ id: 'real', source: 'alpaca', model, llm, dedupe: 80, minScore: call })],
  };
}

/** The headlines a language model must read on these days, with ids unique across days. */
export function realAsks(days: readonly RealDay[], choice: LlmChoice): { id: string; text: string }[] {
  const desk = realDesk('llm', choice);
  return days.flatMap((d) =>
    llmRequests(desk, d.news, { symbol: d.symbol, ticks: d.series.ticks }).flatMap((r) =>
      r.items.map((it) => ({ id: `${realKey(d)}|${it.id}`, text: it.text })),
    ),
  );
}

export interface RealReader {
  id: string;
  model: ModelId;
  llm?: LlmChoice;
  /** Language-model answers by ask id (`date:symbol|item`), for a reader that needs them. */
  readings?: Readonly<Record<string, Reading>>;
  /** Call scores that get a row in the whole-sample tables (default: the usual 20). */
  calls?: readonly number[];
}

/** A day-and-stock's language-model answers by item id, and how many of its headlines have none. */
function pairReadings(
  r: RealReader,
  d: RealDay,
): { readings: Record<string, Reading> | undefined; missing: number } {
  if (r.model !== 'llm' || !r.llm) return { readings: undefined, missing: 0 };
  const readings: Record<string, Reading> = {};
  let missing = 0;
  for (const ask of realAsks([d], r.llm)) {
    const got = r.readings?.[ask.id];
    if (got) readings[ask.id.slice(ask.id.indexOf('|') + 1)] = got;
    else missing += 1;
  }
  return { readings, missing };
}

// ── Trading a reader's calls ────────────────────────────────────────────────

/**
 * Buys a good call, sells a bad one short, and gets out `hold` ticks after the last call. A call is
 * a reading of `call` or more either way: the same rule the desk and the move study use.
 */
export function headlineScalper(hold: number, call = CALL_SCORE): Playbook {
  const age = s('signal_age', { ch: 0 });
  const signal = s('signal', { ch: 0 });
  return playbook(`headline-scalper-${hold}`, 'Trade the headline', 'scalper', [
    when(age, '<', '4', [
      when(signal, '>=', String(call), [act('take', { side: 'buy', size: '100' })]),
      when(signal, '<=', String(-call), [act('take', { side: 'sell', size: '100' })]),
    ]),
    when(age, '>', String(hold), [
      when(s('position'), '!=', '0', [act('close', { pct: '100', mode: 'take' })]),
    ]),
  ]);
}

/** One Scalper with $250,000 on the plain pit account, against the News Pit's cast. */
const REAL_PIT: FormatDef = {
  ...NEWS_PIT,
  id: 'real-headlines',
  name: 'Real headlines',
  roster: ['scalper'],
};

/** Ticks after a call at which the move is measured: one, five and ten minutes. */
export const REAL_HORIZONS = [12, 60, 120];
/** Ticks the Scalper holds after a call in the whole-sample table: the practice-day setting, and five minutes. */
export const REAL_HOLDS = [14, 60];
/** Call scores a reader's setting is chosen from. */
export const REAL_CALLS = [5, 10, 20, 40, 60];
/** Holding times a reader's setting is chosen from. */
export const SPLIT_HOLDS = [14, 60, 120];
/** Coin-flip twins per reader, day and stock: an even number, since they come in mirror pairs. */
export const TWINS = 4;
/** A setting can be chosen only if it made this many calls on the days it is chosen on. */
export const MIN_CALLS = 20;
/**
 * The first half hour of the session, in ticks. Prices swing two to three times as far then as later
 * in the day, so a handful of calls made in it can carry a mean; every move is also given without them.
 */
export const OPENING_TICKS = 360;

/** One setting of the trading bot, and how many coin-flip twins play beside it. */
export interface RealRun {
  call: number;
  hold: number;
  /** The tick from which the bot listens: a reading delivered earlier is not heard, and not paid for. */
  from: number;
  twins: number;
}

/** One reader's runs on one day and stock. It names the day; whoever plays it holds the prices. */
export interface RealTask {
  date: string;
  symbol: string;
  model: ModelId;
  llm?: LlmChoice;
  /** This day-and-stock's language-model answers, by item id. */
  readings?: Readonly<Record<string, Reading>>;
  runs: RealRun[];
}

export interface RealOutcome {
  /** The reader's profit in dollars after fees and the desk's bill, its fills, and that bill. */
  pnl: number;
  fills: number;
  bill: number;
  /** The profit of each coin-flip twin. */
  twins: number[];
}

/** Plays tasks and answers in the same order. The default plays them here, one after another. */
export type RealExec = (tasks: readonly RealTask[]) => Promise<RealOutcome[][]>;

/** Play one reader's runs on one day and stock. Slow: a whole session per run and per twin. */
export function playRealTask(d: RealDay, task: RealTask): RealOutcome[] {
  const seed = strHash(realKey(d));
  const readings = task.readings ? { real: task.readings } : undefined;
  return task.runs.map((run) => {
    const desk = realDesk(task.model, task.llm, run.call);
    const read = runDesk(desk, d.news, { symbol: d.symbol, ticks: d.series.ticks, readings });
    const heard = (evs: SignalEvent[]) => (run.from > 0 ? evs.filter((ev) => ev.tick >= run.from) : evs);
    const mine = heard(read.signals);
    const bill = mine.reduce((a, ev) => a + (ev.cost ?? 0), 0) / UNITS_PER_DOLLAR;
    // With no call there is nothing to trade: the bot stands still and pays for the reading.
    if (!mine.some((ev) => ev.ch >= 0))
      return { pnl: 0 - bill, fills: 0, bill, twins: new Array<number>(run.twins).fill(0 - bill) };
    const play = (signals: SignalEvent[]): { pnl: number; fills: number } => {
      const cfg = buildMatch(
        REAL_PIT,
        d.series,
        d.symbol,
        [{ name: 'Lab', playbooks: [headlineScalper(run.hold, run.call)], desk, readings }],
        { seed, jitterSeed: seed, news: d.news },
      );
      cfg.funds[0]!.signals = signals;
      const res = results(new Match(cfg).run()).find((x) => x.id === 0)!;
      return { pnl: res.pnl / UNITS_PER_DOLLAR, fills: res.units[0]!.fills };
    };
    const twins: number[] = [];
    for (let j = 0; j < run.twins; j++) {
      // One coin per reading of the day, in order, so a headline gets the same coin at every call score
      // and whatever the bot is deaf to. Twins come in mirror pairs: the second of a pair is dealt the
      // opposite of every coin of the first. Each is still a fair coin-flip twin, and the luck of one
      // cancels most of the luck of the other.
      const coin = rng32(hash32(seed, j >> 1, 0xc01));
      const mirror = (j & 1) === 1;
      const flipped = read.signals.map((ev) => {
        const tails = coin() < 0.5;
        return tails !== mirror && ev.ch >= 0 ? { ...ev, score: -ev.score } : ev;
      });
      twins.push(play(heard(flipped)).pnl);
    }
    return { ...play(mine), bill, twins };
  });
}

// ── What is measured ────────────────────────────────────────────────────────

export interface MoveStudy {
  /** The score at which a reading counts as a call. */
  call: number;
  /** Ticks after the reading reached the bots. */
  ticks: number;
  /** Calls that still had a price that many ticks later, and the days they fell on. */
  calls: number;
  days: number;
  /** Mean move in the called direction, in hundredths of a percent, with its error by day. */
  bps: Effect;
  /** Share of calls the price then went the called way. */
  hit: number;
  /** Share of calls that said the news was good. */
  good: number;
  /**
   * What the same calls would be expected to show with their directions shuffled among them: a reader
   * that mostly says "good" in a rising market looks right without reading anything.
   */
  shuffled: number;
  /** The move over that shuffle: what telling good from bad was worth, with its error by day. */
  skill: Effect;
  /** The same move with the calls of the first half hour left out, and how many calls that leaves. */
  later: { calls: number; bps: Effect };
}

export interface TradeStats {
  /** Mean profit per trading day in dollars, all symbols together. */
  mean: number;
  se: number;
  t: number;
  /** Trading days that ended with a profit. */
  wins: number;
  worst: number;
}

export interface RealTrading {
  call: number;
  hold: number;
  /** The tick from which the bot listens: 0 for the whole session, or the end of the opening. */
  from: number;
  /** Days measured, and the calls it heard on them. */
  days: number;
  calls: number;
  reader: TradeStats;
  /** The same calls with coin-flip directions, averaged over the twins. */
  twin: TradeStats;
  /** Reader minus twin, day by day. */
  edge: Effect;
  /** Fills the Scalper took part in, and the desk's bill in dollars, over all days. */
  fills: number;
  bill: number;
  /** Profit day by day, for the reader and for the mean of its twins. */
  daily: { reader: number[]; twin: number[] };
}

/** A reader's settings chosen on the first half of its days and measured on the second. */
export interface RealSplit {
  /** Days the choice was made on, and days it was measured on. */
  firstDays: number;
  secondDays: number;
  /** First-half profit a day at every setting tried, and the calls made there at each call score. */
  grid: { call: number; calls: number; profit: number[] }[];
  /** The move: the call score and wait with the largest t on the first half, on both halves. */
  move: { first: MoveStudy; second: MoveStudy } | null;
  /**
   * Trading: the call score and holding time that made most on the first half, on both halves, and on
   * the second half again with the bot deaf through the opening.
   */
  trade: { first: { mean: number; se: number }; second: RealTrading; secondLater: RealTrading } | null;
  /**
   * The same with the halves swapped: chosen on the second half of the days, judged on the first.
   * `chosen` is the half the setting was picked on, `judged` the half it was not.
   */
  swapped: {
    move: { chosen: MoveStudy; judged: MoveStudy } | null;
    trade: { chosen: { mean: number; se: number }; judged: RealTrading; judgedLater: RealTrading } | null;
  };
  /**
   * Both ways together: every day judged at the setting chosen on the other half of the days, so no
   * day had a say in its own setting. The verdict is read from this: it uses every day, and does not
   * depend on which half came first. The call score, wait and holding time it names are the ones the
   * first half chose; the first half's own days were judged at the ones in `swapped`. Null where
   * either half made too few calls to choose.
   */
  both: { move: MoveStudy | null; trade: RealTrading | null; tradeLater: RealTrading | null };
}

export interface RealReaderResult {
  id: string;
  /** The days the reader is measured on. */
  dates: string[];
  /** Days left out because a language model had not read every headline of the day. */
  daysLeftOut: number;
  /** Headlines the reader's model read on its days, and headlines of any day it has no answer for. */
  read: number;
  unread: number;
  /**
   * The whole-sample tables: every call score of the reader, at every wait and holding time. Each
   * trading row comes twice: listening all day, and deaf through the opening.
   */
  moves: MoveStudy[];
  trading: RealTrading[];
  split: RealSplit;
}

export interface RealResult {
  dates: string[];
  symbols: string[];
  /** (day, symbol) pairs with at least one headline in the session. */
  pairs: number;
  headlines: number;
  /** Headlines read at a later edit, and headlines left out because the edit came after the session. */
  moved: number;
  dropped: number;
  horizons: number[];
  holds: number[];
  /** Ticks of the session that count as its opening: every move is also given without the calls made in them. */
  opening: number;
  /** What a reader's setting is chosen from. */
  tried: { calls: number[]; holds: number[]; horizons: number[]; minCalls: number };
  twins: number;
  readers: RealReaderResult[];
}

const tradeStats = (daily: readonly number[]): TradeStats => {
  const err = se(daily);
  const m = mean(daily);
  return {
    mean: m,
    se: err,
    t: err > 0 ? m / err : 0,
    wins: daily.filter((x) => x > 0).length,
    worst: daily.length ? Math.min(...daily) : Number.NaN,
  };
};

/** One reader's trading on two stretches of days, end to end: the days of `a`, then those of `b`. */
function joinTrading(a: RealTrading, b: RealTrading): RealTrading {
  const reader = [...a.daily.reader, ...b.daily.reader];
  const twin = [...a.daily.twin, ...b.daily.twin];
  return {
    call: b.call,
    hold: b.hold,
    from: b.from,
    days: a.days + b.days,
    calls: a.calls + b.calls,
    reader: tradeStats(reader),
    twin: tradeStats(twin),
    edge: effect(reader.map((v, i) => v - twin[i]!)),
    fills: a.fills + b.fills,
    bill: a.bill + b.bill,
    daily: { reader, twin },
  };
}

/** Running sums of one (call score, wait) cell on one day. */
interface MoveCell {
  n: number;
  /** Sum of the move in the called direction, of the directions, and of the move itself. */
  sd: number;
  s: number;
  d: number;
  hits: number;
  good: number;
  /** Calls after the first half hour, and the sum of their moves in the called direction. */
  laterN: number;
  laterSd: number;
}

const emptyCell = (): MoveCell => ({ n: 0, sd: 0, s: 0, d: 0, hits: 0, good: 0, laterN: 0, laterSd: 0 });

function moveStudy(call: number, ticks: number, cells: readonly MoveCell[]): MoveStudy {
  const n = cells.map((c) => c.n);
  const total = n.reduce((a, b) => a + b, 0);
  const sum = (f: (c: MoveCell) => number) => cells.reduce((a, c) => a + f(c), 0);
  const lean = total ? sum((c) => c.s) / total : Number.NaN;
  const drift = total ? sum((c) => c.d) / total : Number.NaN;
  return {
    call,
    ticks,
    calls: total,
    days: n.filter((x) => x > 0).length,
    bps: clusterMean(
      cells.map((c) => c.sd),
      n,
    ),
    hit: total ? sum((c) => c.hits) / total : Number.NaN,
    good: total ? sum((c) => c.good) / total : Number.NaN,
    shuffled: lean * drift,
    skill: clusterSkill(
      cells.map((c) => c.sd),
      cells.map((c) => c.s),
      cells.map((c) => c.d),
      n,
    ),
    later: {
      calls: sum((c) => c.laterN),
      bps: clusterMean(
        cells.map((c) => c.laterSd),
        cells.map((c) => c.laterN),
      ),
    },
  };
}

export interface RealOptions {
  /** Coin-flip twins beside every reported row (default TWINS). */
  twins?: number;
  /** Ticks of the session that count as its opening (default OPENING_TICKS). */
  opening?: number;
  /** Plays the trading runs. Default: here, one after another. */
  exec?: RealExec;
  /** Called with a line of progress. */
  say?: (line: string) => void;
}

/** Measure every reader on the recorded days. Slow: a full session per reader, setting and twin. */
export async function runRealDays(
  days: readonly RealDay[],
  readers: readonly RealReader[],
  opts: RealOptions = {},
): Promise<RealResult> {
  const say = opts.say ?? (() => {});
  const twins = opts.twins ?? TWINS;
  const opening = opts.opening ?? OPENING_TICKS;
  const byKey = new Map(days.map((d) => [realKey(d), d]));
  const exec: RealExec =
    opts.exec ?? (async (tasks) => tasks.map((t) => playRealTask(byKey.get(realKey(t))!, t)));
  const dates = [...new Set(days.map((d) => d.date))].sort();

  // Each reader's days, its answers for every day and stock, and the move after each of its calls.
  const setup = readers.map((r) => {
    const tableCalls = [...new Set(r.calls ?? [CALL_SCORE])];
    const answers = new Map<string, Record<string, Reading> | undefined>();
    const short = new Set<string>();
    let unread = 0;
    for (const d of days) {
      const got = pairReadings(r, d);
      answers.set(realKey(d), got.readings);
      unread += got.missing;
      if (got.missing > 0) short.add(d.date);
    }
    const mine = dates.filter((date) => !short.has(date));
    const index = new Map(mine.map((date, i) => [date, i]));
    const moveCalls = [...new Set([...REAL_CALLS, ...tableCalls])].sort((a, b) => a - b);
    const cells = new Map<string, MoveCell[]>();
    for (const c of moveCalls)
      for (const h of REAL_HORIZONS)
        cells.set(
          `${c}|${h}`,
          mine.map(() => emptyCell()),
        );
    // Calls by day at each call score: all of them, and those delivered after the opening.
    const made = new Map(moveCalls.map((c) => [c, mine.map(() => 0)]));
    const madeLater = new Map(moveCalls.map((c) => [c, mine.map(() => 0)]));
    let read = 0;
    // Every reading, however weak: a call score is applied afterwards.
    const desk = realDesk(r.model, r.llm, 0);
    for (const d of days) {
      const di = index.get(d.date);
      if (di === undefined) continue;
      const readings = answers.get(realKey(d));
      const run = runDesk(desk, d.news, {
        symbol: d.symbol,
        ticks: d.series.ticks,
        readings: readings && { real: readings },
      });
      const px = d.series.cols[0]!.r;
      for (const rd of run.reads) {
        if (rd.status !== 'signal') continue;
        read += 1;
        const at = rd.at - d.series.tick0;
        const dir = Math.sign(rd.score);
        for (const c of moveCalls) {
          if (Math.abs(rd.score) < c) continue;
          made.get(c)![di] = made.get(c)![di]! + 1;
          if (rd.at >= opening) madeLater.get(c)![di] = madeLater.get(c)![di]! + 1;
          for (const h of REAL_HORIZONS) {
            if (at + h >= px.length || px[at]! <= 0) continue;
            const move = ((px[at + h]! - px[at]!) * 10_000) / px[at]!;
            const cell = cells.get(`${c}|${h}`)![di]!;
            cell.n += 1;
            cell.sd += dir * move;
            cell.s += dir;
            cell.d += move;
            if (dir * move > 0) cell.hits += 1;
            if (dir > 0) cell.good += 1;
            if (rd.at >= opening) {
              cell.laterN += 1;
              cell.laterSd += dir * move;
            }
          }
        }
      }
    }
    const half = Math.floor(mine.length / 2);
    return {
      r,
      tableCalls,
      answers,
      mine,
      index,
      cells,
      made,
      madeLater,
      read,
      unread,
      half,
      left: short.size,
    };
  });

  // Trading. Everything played is kept by reader, day, stock and setting.
  const played = new Map<string, RealOutcome>();
  const cacheKey = (ri: number, pair: string, run: Pick<RealRun, 'call' | 'hold' | 'from'>) =>
    `${ri}|${pair}|${run.call}|${run.hold}|${run.from}`;
  const play = async (label: string, want: (ri: number, date: string) => RealRun[]): Promise<void> => {
    const tasks: RealTask[] = [];
    const owner: number[] = [];
    setup.forEach((x, ri) => {
      for (const d of days) {
        if (!x.index.has(d.date)) continue;
        const pair = realKey(d);
        const runs = want(ri, d.date).filter((run) => {
          const have = played.get(cacheKey(ri, pair, run));
          return !have || have.twins.length < run.twins;
        });
        if (runs.length === 0) continue;
        tasks.push({
          date: d.date,
          symbol: d.symbol,
          model: x.r.model,
          llm: x.r.llm,
          readings: x.answers.get(pair),
          runs,
        });
        owner.push(ri);
      }
    });
    const sessions = tasks.reduce((a, t) => a + t.runs.reduce((b, run) => b + 1 + run.twins, 0), 0);
    say(`${label}: up to ${sessions.toLocaleString('en-US')} sessions`);
    const out = await exec(tasks);
    tasks.forEach((t, k) => {
      t.runs.forEach((run, j) => {
        played.set(cacheKey(owner[k]!, realKey(t), run), out[k]![j]!);
      });
    });
  };
  /** A reported row is played twice, each time with its twins: listening all day, and deaf through the opening. */
  const reported = (call: number, hold: number): RealRun[] => [
    { call, hold, from: 0, twins },
    { call, hold, from: opening, twins },
  ];

  // Stage one: the whole-sample rows with their twins, and every setting on every day. A setting is
  // only ever chosen from the days of one half, for the other half.
  await play('real days, trading the calls', (ri) => {
    const x = setup[ri]!;
    const runs = new Map<string, RealRun>();
    for (const call of x.tableCalls)
      for (const hold of REAL_HOLDS)
        for (const run of reported(call, hold)) runs.set(`${call}|${hold}|${run.from}`, run);
    for (const call of REAL_CALLS)
      for (const hold of SPLIT_HOLDS)
        if (!runs.has(`${call}|${hold}|0`)) runs.set(`${call}|${hold}|0`, { call, hold, from: 0, twins: 0 });
    return [...runs.values()];
  });

  /** A reader's profit day by day at one setting, over days `a` to `b` of its own. */
  const daily = (ri: number, run: Pick<RealRun, 'call' | 'hold' | 'from'>, a: number, b: number) => {
    const x = setup[ri]!;
    const out = {
      reader: new Array<number>(b - a).fill(0),
      twin: new Array<number>(b - a).fill(0),
      fills: 0,
      bill: 0,
    };
    for (const d of days) {
      const di = x.index.get(d.date);
      if (di === undefined || di < a || di >= b) continue;
      const got = played.get(cacheKey(ri, realKey(d), run));
      if (!got)
        throw new Error(`${x.r.id}: ${realKey(d)} was not played at ${run.call}/${run.hold}/${run.from}`);
      out.reader[di - a] = out.reader[di - a]! + got.pnl;
      if (got.twins.length) out.twin[di - a] = out.twin[di - a]! + mean(got.twins);
      out.fills += got.fills;
      out.bill += got.bill;
    }
    return out;
  };
  const callsMade = (ri: number, call: number, from: number, a: number, b: number) =>
    (from > 0 ? setup[ri]!.madeLater : setup[ri]!.made)
      .get(call)!
      .slice(a, b)
      .reduce((n, k) => n + k, 0);
  const trading = (
    ri: number,
    run: Pick<RealRun, 'call' | 'hold' | 'from'>,
    a: number,
    b: number,
  ): RealTrading => {
    const x = daily(ri, run, a, b);
    return {
      call: run.call,
      hold: run.hold,
      from: run.from,
      days: b - a,
      calls: callsMade(ri, run.call, run.from, a, b),
      reader: tradeStats(x.reader),
      twin: tradeStats(x.twin),
      edge: effect(x.reader.map((v, i) => v - x.twin[i]!)),
      fills: x.fills,
      bill: x.bill,
      daily: { reader: x.reader, twin: x.twin },
    };
  };

  /** A reader's setting, chosen on days `a` to `b` of its own and on no other. */
  const choose = (ri: number, a: number, b: number) => {
    const x = setup[ri]!;
    const grid = REAL_CALLS.map((call) => ({
      call,
      calls: callsMade(ri, call, 0, a, b),
      profit: SPLIT_HOLDS.map((hold) => (b > a ? mean(daily(ri, { call, hold, from: 0 }, a, b).reader) : 0)),
    }));
    let trade: { call: number; hold: number; mean: number } | null = null;
    for (const g of grid) {
      if (g.calls < MIN_CALLS) continue;
      g.profit.forEach((profit, k) => {
        if (!trade || profit > trade.mean) trade = { call: g.call, hold: SPLIT_HOLDS[k]!, mean: profit };
      });
    }
    let move: { call: number; ticks: number; t: number } | null = null;
    for (const call of REAL_CALLS) {
      for (const ticks of REAL_HORIZONS) {
        const on = moveStudy(call, ticks, x.cells.get(`${call}|${ticks}`)!.slice(a, b));
        if (on.calls < MIN_CALLS || on.days < 2) continue;
        if (!move || on.bps.t > move.t) move = { call, ticks, t: on.bps.t };
      }
    }
    return {
      grid,
      trade: trade as { call: number; hold: number; mean: number } | null,
      move: move as { call: number; ticks: number; t: number } | null,
    };
  };
  // Each reader's setting chosen on the first half of its days, and again on the second half.
  const chosen = setup.map((x, ri) => choose(ri, 0, x.half));
  const swapped = setup.map((x, ri) =>
    x.half > 0 ? choose(ri, x.half, x.mine.length) : { grid: [], trade: null, move: null },
  );

  // Stage two: each chosen setting, with its twins, on the half of the days it was not chosen on.
  await play('real days, the chosen settings', (ri, date) => {
    const x = setup[ri]!;
    const pick = (x.index.get(date)! < x.half ? swapped : chosen)[ri]!.trade;
    return pick ? reported(pick.call, pick.hold) : [];
  });

  const out: RealReaderResult[] = setup.map((x, ri) => {
    const n = x.mine.length;
    const pick = chosen[ri]!;
    const swap = swapped[ri]!;
    const cellsOf = (call: number, ticks: number) => x.cells.get(`${call}|${ticks}`)!;
    // Each half judged at the setting the other half chose: on every call, and deaf through the opening.
    const second = pick.trade && {
      all: trading(ri, { ...pick.trade, from: 0 }, x.half, n),
      later: trading(ri, { ...pick.trade, from: opening }, x.half, n),
    };
    const first = swap.trade && {
      all: trading(ri, { ...swap.trade, from: 0 }, 0, x.half),
      later: trading(ri, { ...swap.trade, from: opening }, 0, x.half),
    };
    return {
      id: x.r.id,
      dates: x.mine,
      daysLeftOut: x.left,
      read: x.read,
      unread: x.unread,
      moves: x.tableCalls.flatMap((call) =>
        REAL_HORIZONS.map((ticks) => moveStudy(call, ticks, cellsOf(call, ticks))),
      ),
      trading: n
        ? x.tableCalls.flatMap((call) =>
            REAL_HOLDS.flatMap((hold) => reported(call, hold).map((run) => trading(ri, run, 0, n))),
          )
        : [],
      split: {
        firstDays: x.half,
        secondDays: n - x.half,
        grid: pick.grid,
        move: pick.move && {
          first: moveStudy(
            pick.move.call,
            pick.move.ticks,
            cellsOf(pick.move.call, pick.move.ticks).slice(0, x.half),
          ),
          second: moveStudy(
            pick.move.call,
            pick.move.ticks,
            cellsOf(pick.move.call, pick.move.ticks).slice(x.half),
          ),
        },
        trade: pick.trade &&
          second && {
            first: (() => {
              const on = daily(ri, { ...pick.trade, from: 0 }, 0, x.half).reader;
              return { mean: mean(on), se: se(on) };
            })(),
            second: second.all,
            secondLater: second.later,
          },
        swapped: {
          move: swap.move && {
            chosen: moveStudy(
              swap.move.call,
              swap.move.ticks,
              cellsOf(swap.move.call, swap.move.ticks).slice(x.half),
            ),
            judged: moveStudy(
              swap.move.call,
              swap.move.ticks,
              cellsOf(swap.move.call, swap.move.ticks).slice(0, x.half),
            ),
          },
          trade: swap.trade &&
            first && {
              chosen: (() => {
                const on = daily(ri, { ...swap.trade, from: 0 }, x.half, n).reader;
                return { mean: mean(on), se: se(on) };
              })(),
              judged: first.all,
              judgedLater: first.later,
            },
        },
        both: {
          move:
            pick.move && swap.move
              ? moveStudy(pick.move.call, pick.move.ticks, [
                  ...cellsOf(swap.move.call, swap.move.ticks).slice(0, x.half),
                  ...cellsOf(pick.move.call, pick.move.ticks).slice(x.half),
                ])
              : null,
          trade: first && second ? joinTrading(first.all, second.all) : null,
          tradeLater: first && second ? joinTrading(first.later, second.later) : null,
        },
      },
    };
  });

  return {
    dates,
    symbols: [...new Set(days.map((d) => d.symbol))].sort(),
    pairs: days.length,
    headlines: days.reduce((a, d) => a + d.news.length, 0),
    moved: days.reduce((a, d) => a + d.moved, 0),
    dropped: days.reduce((a, d) => a + d.dropped, 0),
    horizons: REAL_HORIZONS,
    holds: REAL_HOLDS,
    opening,
    tried: { calls: REAL_CALLS, holds: SPLIT_HOLDS, horizons: REAL_HORIZONS, minCalls: MIN_CALLS },
    twins,
    readers: out,
  };
}

// ── The verdict ─────────────────────────────────────────────────────────────

/** How one result stands against chance. */
export interface Judged {
  id: string;
  days: number;
  /**
   * The chance of a t this large with no edge at all (one-sided, Student's t), before and after
   * allowing for everything else that was tried beside it.
   */
  p: number;
  adjusted: number;
}

/** A trading row, and the same row with the bot deaf through the opening. */
export type JudgedTrade = Judged & { trade: RealTrading; later: RealTrading };

export interface RealVerdict {
  /** Readers with a chosen setting to judge. */
  readers: number;
  /**
   * With every day judged at the setting chosen on the other half of a reader's days: the profit
   * after costs furthest above zero...
   */
  profit: JudgedTrade | null;
  /** ...the profit furthest above its coin-flip twins... */
  twin: JudgedTrade | null;
  /** ...and the move in the called direction furthest above zero. */
  move: (Judged & { study: MoveStudy }) | null;
  /** Whether each of those is more than chance: an adjusted chance under one in twenty. */
  found: { profit: boolean; twin: boolean; move: boolean };
  /**
   * True when a reader's direction is found (its move, or else its lead over its twins) but is not
   * there once the opening is left out (t under 2).
   */
  openingOnly: boolean;
  /**
   * The same three over the whole sample, among the rows whose call score was fixed beforehand.
   * Shown beside the verdict, not part of it: these rows are many, and some were looked at before.
   */
  whole: {
    trades: number;
    moves: number;
    profit: JudgedTrade | null;
    twin: JudgedTrade | null;
    move: (Judged & { study: MoveStudy }) | null;
  };
}

/** A result counts as found when chance alone would give it less than one time in twenty. */
export const FOUND = 0.05;

/**
 * Judge the readers on days their settings were not chosen on: each half of a reader's days at the
 * setting the other half chose, both halves together. With several readers the best of them looks
 * good by luck more often than any one would, so each chance is multiplied by the number of things tried.
 */
export function realVerdict(real: RealResult): RealVerdict {
  const best = <T>(xs: readonly T[], t: (x: T) => number): T | null =>
    xs.reduce<T | null>((a, x) => (a === null || t(x) > t(a) ? x : a), null);
  const judged = (id: string, days: number, e: { t: number; df: number }, tried: number): Judged => {
    const p = studentTail(e.t, e.df);
    return { id, days, p, adjusted: Math.min(1, p * tried) };
  };
  const profitOf = (t: RealTrading) => ({ t: t.reader.t, df: t.days - 1 });

  const trades = real.readers.flatMap((r) => {
    const { trade, tradeLater: later } = r.split.both;
    return trade && later ? [{ id: r.id, trade, later }] : [];
  });
  const moves = real.readers.flatMap((r) =>
    r.split.both.move ? [{ id: r.id, study: r.split.both.move }] : [],
  );
  const allTrades = real.readers.flatMap((r) =>
    r.trading
      .filter((trade) => trade.from === 0)
      .map((trade) => ({
        id: r.id,
        trade,
        later: r.trading.find((x) => x.from > 0 && x.call === trade.call && x.hold === trade.hold) ?? trade,
      })),
  );
  const allMoves = real.readers.flatMap((r) =>
    r.moves.filter((study) => study.calls > 0).map((study) => ({ id: r.id, study })),
  );

  const top = (ts: typeof trades, ms: typeof moves) => {
    const profit = best(ts, (x) => x.trade.reader.t);
    const twin = best(
      ts.filter((x) => x.trade.calls > 0),
      (x) => x.trade.edge.t,
    );
    const move = best(ms, (x) => x.study.bps.t);
    return {
      profit: profit && {
        ...judged(profit.id, profit.trade.days, profitOf(profit.trade), ts.length),
        ...profit,
      },
      twin: twin && { ...judged(twin.id, twin.trade.days, twin.trade.edge, ts.length), ...twin },
      move: move && { ...judged(move.id, move.study.days, move.study.bps, ms.length), ...move },
    };
  };
  const held = top(trades, moves);
  const found = {
    profit: held.profit !== null && held.profit.trade.reader.mean > 0 && held.profit.adjusted < FOUND,
    twin: held.twin !== null && held.twin.trade.edge.mean > 0 && held.twin.adjusted < FOUND,
    move: held.move !== null && held.move.study.bps.mean > 0 && held.move.adjusted < FOUND,
  };
  // The direction that was found: the move if it was, or else the lead over the twins.
  const laterT = found.move
    ? held.move!.study.later.bps.t
    : found.twin
      ? held.twin!.later.edge.t
      : Number.POSITIVE_INFINITY;
  return {
    readers: Math.max(trades.length, moves.length),
    ...held,
    found,
    openingOnly: !(laterT >= 2),
    whole: { trades: allTrades.length, moves: allMoves.length, ...top(allTrades, allMoves) },
  };
}
