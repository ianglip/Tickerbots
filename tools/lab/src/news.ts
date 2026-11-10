/**
 * The news lab: does the Newsroom fund earn a steady profit, and what is each part of it worth?
 *
 *   npm run lab -- news [--days 120] [--seed 700000] [--sensitivity] [--real]
 *                       [--llm openai:gpt-6-luna,anthropic:claude-haiku-5-5] [--fixture 24]
 *
 * The ladder plays the same held-out practice days with one more piece of the framework switched on
 * at each rung, so the difference between two neighbours is what that piece earns. The days come from
 * `newsPitDay`: made-up companies, with news written by `synthWire`. On those days a story starts to
 * move the price a few ticks after it is published. That lead is built into the practice days, and the
 * sensitivity cases show how much of the profit depends on it. Real news makes no such promise;
 * newsReal.ts measures the same idea on recorded real days.
 *
 * This file is the offline core: no network, no files. newsLlm.ts asks language models for readings,
 * newsReal.ts loads recorded days, newsReport.ts prints the result, newsCli.ts ties them together.
 */
import {
  type EntryFund,
  NEWSROOM,
  NEWSROOM_DESK,
  type NewsPitDay,
  newsPitDay,
  newsPitMatch,
  newsroomScalper,
  PLAIN_MAKER,
} from '@tb/content';
import {
  CALL_SCORE,
  COMPANIES,
  CONFIRMED_BY,
  type DeskSpec,
  DOWN_PLAIN,
  DOWN_TRICKY,
  gradeDesk,
  type LlmChoice,
  llmRequests,
  MODELS,
  type NewsItem,
  NOISE_LOUD,
  NOISE_PLAIN,
  type Reading,
  RUMOUR_TRUE_DOWN,
  RUMOUR_TRUE_UP,
  readBayes,
  reader,
  readLexicon,
  runDesk,
  textHash,
  UP_PLAIN,
  UP_TRICKY,
  type WireSpec,
} from '@tb/desk';
import { Match, results, UNITS_PER_DOLLAR } from '@tb/engine';
import { act, type Playbook, playbook, s, say, when } from '@tb/playbook';
import type { RealResult } from './newsReal.ts';
import { mean, quantile, se } from './stats.ts';

/** First seed of the lab's held-out days. Nothing in the game was tuned on this range. */
export const NEWS_SEED0 = 700_000;

/** What every table of practice days must say beside its numbers. */
export const LEAD_NOTE =
  'On practice days a story starts to move the price a few ticks after it is published, by construction. Real news makes no such promise.';

// ── Days ────────────────────────────────────────────────────────────────────

export interface PracticeDay {
  /** `${symbol}:${seed}`: names the day in readings and fixtures. */
  key: string;
  symbol: string;
  seed: number;
}

/** `n` held-out days: every made-up company in turn, a new seed for each round. */
export function practiceDays(n = 120, seed0 = NEWS_SEED0): PracticeDay[] {
  const out: PracticeDay[] = [];
  for (let k = 0; out.length < n; k++) {
    for (const c of COMPANIES) {
      if (out.length >= n) break;
      const seed = seed0 + k * 101 + c.symbol.charCodeAt(0) * 7 + c.symbol.charCodeAt(1);
      out.push({ key: `${c.symbol}:${seed}`, symbol: c.symbol, seed });
    }
  }
  return out;
}

const built = new Map<string, NewsPitDay>();

/** The day's prices and news. Days as shipped are kept; what-if days are built fresh each time. */
export function buildDay(d: PracticeDay, wire?: Partial<WireSpec>): NewsPitDay {
  if (wire) return newsPitDay(d.symbol, d.seed, { wire });
  let day = built.get(d.key);
  if (!day) {
    day = newsPitDay(d.symbol, d.seed);
    built.set(d.key, day);
  }
  return day;
}

// ── One day, one fund ───────────────────────────────────────────────────────

export interface DayOutcome {
  /** The fund's profit in dollars, after fees, holding costs and the desk's bill. */
  pnl: number;
  /** Profit minus the risk charge: the number funds are ranked on. */
  score: number;
  /** Profit of each bot, in roster order. */
  bots: number[];
  rank: number;
  /** Forced closes across the fund's bots. */
  liquidations: number;
  /** The desk's bill in dollars. */
  bill: number;
  right: number;
  wrong: number;
  falseAlarms: number;
  missed: number;
  /** Items a language model should have read and did not. */
  unread: number;
}

/** Play one day of the News Pit with `fund` against the cast, and mark its desk against the truth. */
export function playNewsDay(d: PracticeDay, day: NewsPitDay, fund: EntryFund): DayOutcome {
  const m = new Match(newsPitMatch(day, [fund], { seed: d.seed + 9, jitterSeed: d.seed })).run();
  const r = results(m).find((x) => x.id === 0)!;
  const out: DayOutcome = {
    pnl: r.pnl / UNITS_PER_DOLLAR,
    score: r.score / UNITS_PER_DOLLAR,
    bots: r.units.map((u) => u.pnl / UNITS_PER_DOLLAR),
    rank: r.rank,
    liquidations: r.units.reduce((a, u) => a + u.liquidations, 0),
    bill: r.split.desk / UNITS_PER_DOLLAR,
    right: 0,
    wrong: 0,
    falseAlarms: 0,
    missed: 0,
    unread: 0,
  };
  if (fund.desk) {
    const run = runDesk(fund.desk, day.news, {
      symbol: day.symbol,
      ticks: day.series.ticks,
      readings: fund.readings,
    });
    out.unread = run.unread;
    for (const g of gradeDesk(fund.desk, day.news, run)) {
      out.right += g.right;
      out.wrong += g.wrong;
      out.falseAlarms += g.falseAlarms;
      out.missed += g.missed;
    }
  }
  return out;
}

// ── Statistics ──────────────────────────────────────────────────────────────

export interface NewsSummary {
  days: number;
  /** Mean profit per day, dollars. */
  mean: number;
  se: number;
  /** mean / se. */
  t: number;
  /** Share of days that ended with a profit. */
  winShare: number;
  worst: number;
  p10: number;
  meanScore: number;
  /** Per bot: mean profit and the number of days it made one. */
  bots: { mean: number; wins: number }[];
  /** Share of days the fund ranked first in the pit. */
  firstShare: number;
  forcedCloses: number;
  /** Mean desk bill per day, dollars. */
  bill: number;
  right: number;
  wrong: number;
  falseAlarms: number;
  missed: number;
  unread: number;
}

const total = (xs: readonly DayOutcome[], f: (x: DayOutcome) => number): number =>
  xs.reduce((a, x) => a + f(x), 0);

export function summarizeNews(xs: readonly DayOutcome[]): NewsSummary {
  const pnl = xs.map((x) => x.pnl);
  const err = se(pnl);
  const m = mean(pnl);
  const nBots = xs[0]?.bots.length ?? 0;
  return {
    days: xs.length,
    mean: m,
    se: err,
    t: err > 0 ? m / err : 0,
    winShare: xs.filter((x) => x.pnl > 0).length / Math.max(1, xs.length),
    worst: Math.min(...pnl),
    p10: quantile(pnl, 0.1),
    meanScore: mean(xs.map((x) => x.score)),
    bots: Array.from({ length: nBots }, (_, k) => ({
      mean: mean(xs.map((x) => x.bots[k]!)),
      wins: xs.filter((x) => x.bots[k]! > 0).length,
    })),
    firstShare: xs.filter((x) => x.rank === 1).length / Math.max(1, xs.length),
    forcedCloses: total(xs, (x) => x.liquidations),
    bill: mean(xs.map((x) => x.bill)),
    right: total(xs, (x) => x.right),
    wrong: total(xs, (x) => x.wrong),
    falseAlarms: total(xs, (x) => x.falseAlarms),
    missed: total(xs, (x) => x.missed),
    unread: total(xs, (x) => x.unread),
  };
}

/** `a` minus `b`, day for day. */
export interface PairedDiff {
  mean: number;
  se: number;
  t: number;
  /** Share of days on which `a` made more than `b`. */
  better: number;
  /** Share of days on which it made less. The rest were level to the cent. */
  behind: number;
}

export function pairedDiff(a: readonly DayOutcome[], b: readonly DayOutcome[]): PairedDiff {
  const d = a.map((x, i) => x.pnl - b[i]!.pnl);
  const err = se(d);
  const m = mean(d);
  return {
    mean: m,
    se: err,
    t: err > 0 ? m / err : 0,
    better: d.filter((x) => x > 0).length / Math.max(1, d.length),
    behind: d.filter((x) => x < 0).length / Math.max(1, d.length),
  };
}

// ── The ladder ──────────────────────────────────────────────────────────────

export interface Rung {
  id: string;
  label: string;
  /** The fund for a day. Only language-model funds differ by day: they carry that day's readings. */
  fund(d: PracticeDay): EntryFund;
}

const [WIRE_READER, FILINGS_READER, CHATTER_READER] = NEWSROOM_DESK.readers as [
  DeskSpec['readers'][number],
  DeskSpec['readers'][number],
  DeskSpec['readers'][number],
];

const fixed = (id: string, label: string, fund: EntryFund): Rung => ({ id, label, fund: () => fund });

/**
 * The in-house rungs. Every rung fields the Newsroom's own two bots on its own two accounts, except
 * "no radio", which swaps in the Scalper that keeps the news to itself and the Maker that hears nothing.
 */
export function ladderRungs(): Rung[] {
  const bare = { id: 'wire', name: 'Wire', source: 'wire', minScore: 20, channel: 0 } as const;
  return [
    fixed('none', 'No desk', { ...NEWSROOM, desk: undefined }),
    fixed('lexicon', 'Word counter on the wire', {
      ...NEWSROOM,
      desk: { readers: [reader({ ...bare, model: 'lexicon' })] },
    }),
    fixed('bayes', 'Classifier on the wire, no filters', {
      ...NEWSROOM,
      desk: { readers: [reader({ ...bare, model: 'bayes' })] },
    }),
    fixed('wire', 'Classifier with filters', { ...NEWSROOM, desk: { readers: [WIRE_READER] } }),
    fixed('filings', 'Wire and filings', {
      ...NEWSROOM,
      desk: { readers: [WIRE_READER, FILINGS_READER] },
    }),
    fixed('silent', 'Full desk, no radio', {
      ...NEWSROOM,
      playbooks: [newsroomScalper(false), PLAIN_MAKER],
    }),
    fixed('newsroom', 'The Newsroom as shipped', NEWSROOM),
  ];
}

export interface RungResult {
  id: string;
  label: string;
  summary: NewsSummary;
  /** This rung minus the one before it. */
  vsPrev: (PairedDiff & { against: string }) | null;
}

export interface NamedDiff extends PairedDiff {
  a: string;
  b: string;
  label: string;
}

export interface LadderResult {
  rungs: RungResult[];
  /** Differences worth naming that are not between neighbours. */
  extras: NamedDiff[];
  /** Every day's outcome, by rung id. */
  outcomes: Record<string, DayOutcome[]>;
}

export function playRung(days: readonly PracticeDay[], rung: Rung): DayOutcome[] {
  return days.map((d) => playNewsDay(d, buildDay(d), rung.fund(d)));
}

export function runNewsLadder(
  days: readonly PracticeDay[],
  rungs: readonly Rung[] = ladderRungs(),
  onRung?: (rung: Rung, k: number) => void,
): LadderResult {
  const outcomes: Record<string, DayOutcome[]> = {};
  const out: RungResult[] = [];
  rungs.forEach((rung, k) => {
    onRung?.(rung, k);
    const xs = playRung(days, rung);
    outcomes[rung.id] = xs;
    const prev = rungs[k - 1];
    out.push({
      id: rung.id,
      label: rung.label,
      summary: summarizeNews(xs),
      vsPrev: prev ? { against: prev.id, ...pairedDiff(xs, outcomes[prev.id]!) } : null,
    });
  });
  const extras: NamedDiff[] = [];
  const name = (a: string, b: string, label: string): void => {
    if (outcomes[a] && outcomes[b]) extras.push({ a, b, label, ...pairedDiff(outcomes[a], outcomes[b]) });
  };
  name('newsroom', 'none', 'The whole desk and radio, against the same bots with no desk');
  name('newsroom', 'filings', 'Adding the chatter reader to wire and filings');
  name('newsroom', 'silent', 'The radio: the same desk and trading, with the Maker listening');
  return { rungs: out, extras, outcomes };
}

// ── What if the practice days were different ────────────────────────────────

export interface SensCase {
  id: string;
  group: 'lead' | 'tricky' | 'rumours' | 'move';
  label: string;
  /** Changes to the News Pit's wire; none for the day as shipped. */
  wire?: Partial<WireSpec>;
}

/**
 * The lead cases matter most. `lag` is the ticks between a wire headline and the first price move; the
 * move then takes 6 to 10 ticks. In the last case nothing leads the price at all: the move is over the
 * tick the headline lands, rumours are no earlier than the wire, and there is no filing ahead of it.
 */
export const NEWS_SENSITIVITY: SensCase[] = [
  {
    id: 'lag0',
    group: 'lead',
    label: 'Lag 0: the move starts the tick the headline lands',
    wire: { lag: [0, 0] },
  },
  { id: 'lag1', group: 'lead', label: 'Lag 1', wire: { lag: [1, 1] } },
  { id: 'lag2', group: 'lead', label: 'Lag 2', wire: { lag: [2, 2] } },
  { id: 'shipped', group: 'lead', label: 'Lag 3 to 5 (as shipped)' },
  { id: 'lag6', group: 'lead', label: 'Lag 6 to 8', wire: { lag: [6, 8] } },
  {
    id: 'nolead',
    group: 'lead',
    label: 'No lead at all: the price jumps as the headline lands',
    wire: { lag: [0, 0], ramp: [1, 1], lead: [0, 0], reports: 0 },
  },
  { id: 'tricky0', group: 'tricky', label: 'Tricky wording on 0% of stories', wire: { trickyPct: 0 } },
  { id: 'tricky30', group: 'tricky', label: 'Tricky wording on 30% (as shipped)' },
  { id: 'tricky60', group: 'tricky', label: 'Tricky wording on 60%', wire: { trickyPct: 60 } },
  { id: 'tricky90', group: 'tricky', label: 'Tricky wording on 90%', wire: { trickyPct: 90 } },
  { id: 'rumours0', group: 'rumours', label: 'Every rumour false', wire: { truePct: 0 } },
  { id: 'half', group: 'move', label: 'Moves half the size', wire: { move: [4_000, 11_000] } },
  { id: 'double', group: 'move', label: 'Moves twice the size', wire: { move: [16_000, 44_000] } },
];

export interface SensResult extends SensCase {
  summary: NewsSummary;
}

/**
 * The shipped Newsroom on days drawn with a changed wire. A changed wire draws different stories from
 * the same seed, so the cases are separate samples, not the same days replayed: compare means with
 * their standard errors.
 */
export function runNewsSensitivity(
  days: readonly PracticeDay[],
  cases: readonly SensCase[] = NEWS_SENSITIVITY,
  onCase?: (c: SensCase, k: number) => void,
): SensResult[] {
  let shipped: NewsSummary | null = null;
  return cases.map((c, k) => {
    onCase?.(c, k);
    if (!c.wire) {
      shipped ??= summarizeNews(days.map((d) => playNewsDay(d, buildDay(d), NEWSROOM)));
      return { ...c, summary: shipped };
    }
    return { ...c, summary: summarizeNews(days.map((d) => playNewsDay(d, buildDay(d, c.wire), NEWSROOM))) };
  });
}

// ── Language-model readers ──────────────────────────────────────────────────

/** A model's readings by day key, then item id. */
export type DayReadings = Readonly<Record<string, Readonly<Record<string, Reading>>>>;

/** Every wire headline about the day's company that a reader could deliver before the bell. */
export function llmAsks(day: NewsPitDay, choice: LlmChoice): { id: string; text: string }[] {
  const ask: DeskSpec = { readers: [reader({ id: 'ask', model: 'llm', llm: choice, source: 'wire' })] };
  return llmRequests(ask, day.news, { symbol: day.symbol, ticks: day.series.ticks }).flatMap((r) => r.items);
}

/** The score at which the shipped desk and bots call a story. */
export const SHIPPED_CALL = 20;

/** The Newsroom's desk with a language model in the classifier's seat: same filters, same channel. */
export function llmWireDesk(choice: LlmChoice, call = SHIPPED_CALL): DeskSpec {
  return {
    readers: [{ ...WIRE_READER, model: 'llm', llm: choice, minScore: call }, FILINGS_READER, CHATTER_READER],
  };
}

/** The reader id of the second opinion, and the signal it writes to (D). */
export const SECOND = 'second';
const SECOND_CH = 3;

/** The Newsroom's desk plus a language model reading the same wire onto a signal of its own. */
export function secondOpinionDesk(choice: LlmChoice, call = SHIPPED_CALL): DeskSpec {
  return {
    readers: [
      ...NEWSROOM_DESK.readers,
      {
        ...WIRE_READER,
        id: SECOND,
        name: 'Second opinion',
        model: 'llm',
        llm: choice,
        minScore: call,
        channel: SECOND_CH,
      },
    ],
  };
}

const WIRE_CH = 0;
const FILINGS_CH = 1;
const CHATTER_CH = 2;
const CALLS = 0;

const age = (ch: number) => s('signal_age', { ch });
const signal = (ch: number) => s('signal', { ch });
const closeAll = () => act('close', { pct: '100', mode: 'take' });

/** Buy good news and sell bad news short, while the signal on a channel is fresh. */
const tradeChannel = (ch: number, note: string, call = SHIPPED_CALL) =>
  when(
    age(ch),
    '<',
    '4',
    [
      when(signal(ch), '>', String(call), [act('take', { side: 'buy', size: '100' })]),
      when(signal(ch), '<', String(-call), [act('take', { side: 'sell', size: '100' })]),
    ],
    { note },
  );

const calls = () =>
  [WIRE_CH, FILINGS_CH, CHATTER_CH].map((ch) =>
    when(age(ch), '<', '1', [say(CALLS, { s: signal(ch) }, 'tell the Maker')]),
  );

const stop = () => when(s('upnl'), '<', '-30', [closeAll()], { note: 'the trade went wrong: get out' });

/**
 * The Newsroom's Scalper, rebuilt here from the same parts. `rebuiltScalper()` must equal
 * `newsroomScalper()` node for node: the test checks it, so the playbooks below differ from the
 * shipped ones only where they say so. `wireCall` is the score at which it trades the wire.
 */
export function rebuiltScalper(wireCall = SHIPPED_CALL): Playbook {
  return playbook('newsroom-scalper', 'Newsroom scalper', 'scalper', [
    ...calls(),
    stop(),
    tradeChannel(WIRE_CH, 'a story on the wire', wireCall),
    tradeChannel(FILINGS_CH, 'a quarterly report'),
    tradeChannel(CHATTER_CH, 'a rumour worth trading'),
    when(age(WIRE_CH), '>', '14', [
      when(age(FILINGS_CH), '>', '14', [
        when(
          age(CHATTER_CH),
          '>',
          '30',
          [when(s('position'), '!=', '0', [closeAll()], { note: 'every story is old: take the profit' })],
          { note: 'a rumour takes longer to play out' },
        ),
      ]),
    ]),
  ]);
}

const stepAside = () => [act('cancel', { side: 'both' }), act('hold')];

/** The Newsroom's Maker, rebuilt the same way. `call` is how strong a call on the radio must be. */
export function rebuiltMaker(call = SHIPPED_CALL): Playbook {
  const heard = s('heard', { ch: CALLS });
  return playbook('newsroom-maker', 'Newsroom maker', 'maker', [
    when(
      s('heard_age', { ch: CALLS }),
      '<',
      '16',
      [
        when(
          heard,
          '>',
          String(call),
          [when(s('position'), '<', '0', [closeAll()], { note: 'short into good news' }), ...stepAside()],
          { note: 'good news: the price is about to rise' },
        ),
        when(
          heard,
          '<',
          String(-call),
          [when(s('position'), '>', '0', [closeAll()], { note: 'long into bad news' }), ...stepAside()],
          { note: 'bad news: the price is about to fall' },
        ),
      ],
      { note: 'the Scalper just called a story' },
    ),
    act('quote', { width: '1.1', skew: '60', size: '15' }),
  ]);
}

/**
 * The Newsroom's Scalper with a second opinion on signal D, which lands two ticks after the
 * classifier's reading of the same headline. Three things can happen to a classifier trade:
 *   - the language model agrees: the trade is held to the story's end, as before;
 *   - it says the opposite: the bot trades the model's way, which reverses the position;
 *   - it says nothing: the exit below no longer waits for the classifier's signal to grow old, only
 *     for the model's, so an unconfirmed trade is closed as soon as the classifier's window ends.
 * A story only the language model calls is traded on its word alone. 32 nodes: the News Pit's budget.
 * `call` is the score at which the model's reading counts as a call.
 */
export function secondOpinionScalper(call = SHIPPED_CALL): Playbook {
  return playbook('second-opinion-scalper', 'Second-opinion scalper', 'scalper', [
    ...calls(),
    stop(),
    tradeChannel(SECOND_CH, 'the language model has read it too: go its way', call),
    tradeChannel(WIRE_CH, 'a story on the wire'),
    tradeChannel(FILINGS_CH, 'a quarterly report'),
    tradeChannel(CHATTER_CH, 'a rumour worth trading'),
    when(
      age(SECOND_CH),
      '>',
      '12',
      [
        when(age(FILINGS_CH), '>', '14', [
          when(age(CHATTER_CH), '>', '30', [closeAll()], { note: 'a rumour takes longer to play out' }),
        ]),
      ],
      { note: 'no story the language model stands behind is still running' },
    ),
  ]);
}

/** The two funds built around one language-model reader. */
export interface LlmFunds {
  /** The language model replaces the classifier on the wire. */
  wire: Rung;
  /** The classifier stays; the language model gives a second opinion on signal D. */
  second: Rung;
}

const forDay = (readings: DayReadings, readerId: string, d: PracticeDay) => ({
  [readerId]: readings[d.key] ?? {},
});

export interface LlmFundOptions {
  labels?: { wire: string; second: string };
  /**
   * The score at which the model's reading counts as a call, in each fund: the reader throws away
   * anything weaker, and the bots that act on its signal use the same number. 20 as shipped.
   */
  call?: { wire: number; second: number };
}

export function llmFunds(
  id: string,
  choice: LlmChoice,
  readings: DayReadings,
  opts: LlmFundOptions = {},
): LlmFunds {
  const call = opts.call ?? { wire: SHIPPED_CALL, second: SHIPPED_CALL };
  const at = (c: number) => (c === SHIPPED_CALL ? '' : `, calling at ${c}`);
  const tag = (c: number) => (c === SHIPPED_CALL ? '' : `@${c}`);
  const wireDesk = llmWireDesk(choice, call.wire);
  const secondDesk = secondOpinionDesk(choice, call.second);
  const wireBots = [rebuiltScalper(call.wire), rebuiltMaker(call.wire)];
  const secondBots = [secondOpinionScalper(call.second), rebuiltMaker()];
  return {
    wire: {
      id: `${id}/wire${tag(call.wire)}`,
      label: opts.labels?.wire ?? `${id} in place of the classifier${at(call.wire)}`,
      fund: (d) => ({
        ...NEWSROOM,
        playbooks: wireBots,
        desk: wireDesk,
        readings: forDay(readings, WIRE_READER.id, d),
      }),
    },
    second: {
      id: `${id}/second${tag(call.second)}`,
      label: opts.labels?.second ?? `${id} as a second opinion${at(call.second)}`,
      fund: (d) => ({
        ...NEWSROOM,
        playbooks: secondBots,
        desk: secondDesk,
        readings: forDay(readings, SECOND, d),
      }),
    },
  };
}

/** Call scores a player might try for a language model's signal. */
export const CALL_SCORES = [5, 10, 15, 20];

/** Added to the ladder's first seed to get the days call scores are tried on. */
export const TUNING_OFFSET = 50_000;

export interface CallTuning {
  /** Days the call scores were tried on. None of them is in the ladder. */
  days: number;
  /** Mean profit a day on those days, by call score, for each fund. */
  tried: { call: number; wire: number; second: number }[];
  /** The call score that made most there. */
  wire: number;
  second: number;
}

/**
 * Pick each fund's call score the way a player would: try a few on practice days, keep the best.
 * The shipped 20 suits the classifier's scores; a language model may score the same story lower.
 */
export function tuneCalls(
  days: readonly PracticeDay[],
  id: string,
  choice: LlmChoice,
  readings: DayReadings,
): CallTuning {
  const tried = CALL_SCORES.map((call) => {
    const f = llmFunds(id, choice, readings, { call: { wire: call, second: call } });
    return {
      call,
      wire: mean(playRung(days, f.wire).map((x) => x.pnl)),
      second: mean(playRung(days, f.second).map((x) => x.pnl)),
    };
  });
  // On a tie the shipped call score stays.
  const best = (k: 'wire' | 'second') => tried.reduceRight((a, b) => (b[k] > a[k] ? b : a)).call;
  return { days: days.length, tried, wire: best('wire'), second: best('second') };
}

/** A stand-in "language model" for the lab. It never calls anyone. */
export const STAND_IN: LlmChoice = { provider: 'lab', key: 'house' };

/**
 * The classifier's own readings, handed over as if a language model had made them: four ticks after
 * the headline (two later than the classifier delivers) and at a language model's price. Funds built
 * on them show what the seat costs before the model in it knows anything the classifier does not, so
 * a real model's gain over them is what it knows.
 */
export function echoReadings(days: readonly PracticeDay[]): DayReadings {
  const out: Record<string, Record<string, Reading>> = {};
  for (const d of days) {
    const byItem: Record<string, Reading> = {};
    for (const it of llmAsks(buildDay(d), STAND_IN)) byItem[it.id] = readBayes(it.text);
    out[d.key] = byItem;
  }
  return out;
}

// ── How well each reader reads ──────────────────────────────────────────────

/**
 * What kind of wire headline an item is, told from its wording:
 * `plain` and `tricky` stories move the price; a `report` headline sums up a quarterly report and is
 * `mixed` when profit and outlook point opposite ways; a `repeat` says again what an earlier headline
 * said; `loud` and `quiet` headlines move nothing.
 */
export type HeadlineKind = 'plain' | 'tricky' | 'report' | 'mixed' | 'repeat' | 'loud' | 'quiet';

export const HEADLINE_KINDS: HeadlineKind[] = [
  'plain',
  'tricky',
  'report',
  'mixed',
  'repeat',
  'loud',
  'quiet',
];

const SLOT = /\{\$?[a-z]+\}/g;

function phraseTest(phrases: readonly string[]): RegExp {
  const alts = phrases.map((p) =>
    (p.startsWith('*') ? p.slice(1) : p)
      .split(SLOT)
      .map((lit) => lit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('.+?'),
  );
  return new RegExp(`^(?:${alts.join('|')})$`);
}

const confirmed = (list: readonly string[]) => list.map((p) => p.split(CONFIRMED_BY)[1]!);

const IS_TRICKY = phraseTest([...UP_TRICKY, ...DOWN_TRICKY]);
const IS_LOUD = phraseTest(NOISE_LOUD);
const IS_QUIET = phraseTest(NOISE_PLAIN);
const IS_PLAIN = phraseTest([
  ...UP_PLAIN,
  ...DOWN_PLAIN,
  ...confirmed(RUMOUR_TRUE_UP),
  ...confirmed(RUMOUR_TRUE_DOWN),
]);
const IS_REPEAT = /^(?:Update|Recap): /;
const IS_REPORT = /^.+ (?:tops|falls short of) quarterly profit estimates$/;
const IS_REPORT_BOTH = /^.+ (?:beats|misses) profit estimates (and|but) (?:raises|cuts) outlook$/;

/** The kind of a wire headline, or null for a wording this lab does not know. */
export function headlineKind(headline: string): HeadlineKind | null {
  if (IS_REPEAT.test(headline)) return 'repeat';
  if (IS_TRICKY.test(headline)) return 'tricky';
  if (IS_LOUD.test(headline)) return 'loud';
  if (IS_QUIET.test(headline)) return 'quiet';
  const both = IS_REPORT_BOTH.exec(headline);
  if (both) return both[1] === 'but' ? 'mixed' : 'report';
  if (IS_REPORT.test(headline)) return 'report';
  if (IS_PLAIN.test(headline)) return 'plain';
  return null;
}

export interface AccuracyRow {
  reader: string;
  kind: HeadlineKind;
  /** Headlines of this kind the reader was given. */
  n: number;
  /** Called the way the price then went. */
  right: number;
  /** Called the wrong way. */
  wrong: number;
  /** A call on a headline that moved nothing. */
  alarms: number;
  /** No call. Right for a headline that moves nothing, a miss for one that does. */
  silent: number;
  /** No reading at all (a language model that did not answer). */
  unread: number;
}

export interface HeadlineReader {
  id: string;
  /** The reading of a wire headline, or null when the reader has none. */
  read(d: PracticeDay, item: NewsItem): Reading | null;
  /** The score at which a reading counts as a call (default 20). */
  call?: number;
}

export const HOUSE_READERS: HeadlineReader[] = [
  { id: MODELS.lexicon.name, read: (_d, item) => readLexicon(item.headline) },
  { id: MODELS.bayes.name, read: (_d, item) => readBayes(item.headline) },
];

export function storedReader(id: string, readings: DayReadings, call?: number): HeadlineReader {
  return { id, read: (d, item) => readings[d.key]?.[item.id] ?? null, call };
}

/** Every reader against every wire headline about the day's company, by kind of headline. */
export function headlineAccuracy(
  days: readonly PracticeDay[],
  readers: readonly HeadlineReader[],
): AccuracyRow[] {
  const rows = new Map<string, AccuracyRow>();
  for (const d of days) {
    for (const item of buildDay(d).news) {
      if (item.source !== 'wire' || item.symbol !== d.symbol) continue;
      const kind = headlineKind(item.headline);
      if (!kind) throw new Error(`unknown wire wording on ${d.key}: "${item.headline}"`);
      const dir = item.truth?.dir ?? 0;
      for (const r of readers) {
        const key = `${r.id}|${kind}`;
        let row = rows.get(key);
        if (!row) {
          row = { reader: r.id, kind, n: 0, right: 0, wrong: 0, alarms: 0, silent: 0, unread: 0 };
          rows.set(key, row);
        }
        row.n += 1;
        const got = r.read(d, item);
        if (!got) row.unread += 1;
        else if (Math.abs(got.score) < (r.call ?? CALL_SCORE)) row.silent += 1;
        else if (dir === 0) row.alarms += 1;
        else if (Math.sign(got.score) === dir) row.right += 1;
        else row.wrong += 1;
      }
    }
  }
  const order = (r: AccuracyRow) => HEADLINE_KINDS.indexOf(r.kind);
  return [...rows.values()].sort(
    (a, b) =>
      readers.findIndex((r) => r.id === a.reader) - readers.findIndex((r) => r.id === b.reader) ||
      order(a) - order(b),
  );
}

// ── Recorded readings ───────────────────────────────────────────────────────

/** A language model's readings of a few practice days, kept in the repository so they replay offline. */
export interface NewsFixture {
  note: string;
  /** PROMPT_VERSION of the server's reader when the readings were made. */
  promptVersion: number;
  /** When the readings were made, YYYY-MM-DD. */
  recorded: string;
  seed0: number;
  days: { symbol: string; seed: number }[];
  /** By model, day key and item id: [score, confidence, hash of the headline that was read]. */
  models: Record<string, Record<string, Record<string, [number, number, string]>>>;
}

export function fixtureDays(fx: NewsFixture): PracticeDay[] {
  return fx.days.map((d) => ({ key: `${d.symbol}:${d.seed}`, symbol: d.symbol, seed: d.seed }));
}

export function makeFixture(
  days: readonly PracticeDay[],
  models: Readonly<Record<string, DayReadings>>,
  meta: { promptVersion: number; recorded: string; seed0: number },
): NewsFixture {
  const out: NewsFixture['models'] = {};
  for (const [model, readings] of Object.entries(models)) {
    const byDay: NewsFixture['models'][string] = {};
    for (const d of days) {
      const byItem: Record<string, [number, number, string]> = {};
      for (const it of llmAsks(buildDay(d), STAND_IN)) {
        const got = readings[d.key]?.[it.id];
        if (got) byItem[it.id] = [got.score, got.conf, textHash(it.text)];
      }
      byDay[d.key] = byItem;
    }
    out[model] = byDay;
  }
  return {
    note: 'Language-model readings of made-up wire headlines on News Pit practice days, recorded by `npm run lab -- news --llm ... --fixture`. A reading is [score, confidence, hash of the headline]. No real company, no real news.',
    ...meta,
    days: days.map((d) => ({ symbol: d.symbol, seed: d.seed })),
    models: out,
  };
}

/** The fixture as JSON, one reading to a line. */
export function fixtureJson(fx: NewsFixture): string {
  const text = JSON.stringify(fx, null, 2)
    .replace(/\[\s+(-?\d+),\s+(\d+),\s+"([0-9a-f]{8})"\s+\]/g, '[$1, $2, "$3"]')
    .replace(/\{\s+"symbol": "([A-Z]+)",\s+"seed": (\d+)\s+\}/g, '{ "symbol": "$1", "seed": $2 }');
  return `${text}\n`;
}

/**
 * One model's readings out of a fixture. A reading whose headline no longer hashes the same is left
 * out and named in `stale`: the wire generator has changed since the fixture was recorded.
 */
export function fixtureReadings(fx: NewsFixture, model: string): { readings: DayReadings; stale: string[] } {
  const stored = fx.models[model];
  if (!stored) throw new Error(`the fixture has no readings from ${model}`);
  const readings: Record<string, Record<string, Reading>> = {};
  const stale: string[] = [];
  for (const d of fixtureDays(fx)) {
    const byItem: Record<string, Reading> = {};
    const got = stored[d.key] ?? {};
    for (const it of llmAsks(buildDay(d), STAND_IN)) {
      const r = got[it.id];
      if (!r) continue;
      if (r[2] !== textHash(it.text)) stale.push(`${d.key}/${it.id}`);
      else byItem[it.id] = { score: r[0], conf: r[1] };
    }
    readings[d.key] = byItem;
  }
  return { readings, stale };
}

// ── Language-model funds ────────────────────────────────────────────────────

/** The two funds built around one reader's answers, and how they compare. */
export interface LlmFundResult {
  wire: RungResult;
  second: RungResult;
  diffs: NamedDiff[];
  /** How the call scores of the tuned funds were chosen, when they were. */
  tuning?: CallTuning;
  /** The same two funds with the call scores chosen on other days. */
  tuned?: { wire: RungResult; second: RungResult };
}

export interface LlmRun {
  /** The stand-in: the classifier's own readings in a language model's seat. */
  echo: LlmFundResult;
  /** By model id, for every model that has readings. */
  funds: Record<string, LlmFundResult>;
  /** Every reader against every wire headline, by kind of headline. */
  accuracy: AccuracyRow[];
  /** Every day's outcome, by fund id. */
  outcomes: Record<string, DayOutcome[]>;
}

const rungResult = (rung: Rung, xs: readonly DayOutcome[]): RungResult => ({
  id: rung.id,
  label: rung.label,
  summary: summarizeNews(xs),
  vsPrev: null,
});

const named = (
  a: string,
  b: string,
  label: string,
  x: readonly DayOutcome[],
  y: readonly DayOutcome[],
): NamedDiff => ({ a, b, label, ...pairedDiff(x, y) });

export interface LlmModelReadings {
  /** `provider:model`. */
  id: string;
  provider: string;
  readings: DayReadings;
  /** Call scores chosen on other days, to play the tuned funds as well. */
  tuning?: CallTuning;
}

/**
 * Play both language-model funds for every model that has readings, with the stand-in beside them,
 * and mark every reader's headlines. `shipped` is the Newsroom's own outcome on the same days.
 */
export function runLlmFunds(
  days: readonly PracticeDay[],
  shipped: readonly DayOutcome[],
  models: readonly LlmModelReadings[],
): LlmRun {
  const echoFunds = llmFunds('echo', STAND_IN, echoReadings(days), {
    labels: {
      wire: 'Stand-in: the classifier’s readings, at a language model’s delay and price',
      second: 'Stand-in: a second opinion that only repeats the classifier',
    },
  });
  const echoWire = playRung(days, echoFunds.wire);
  const echoSecond = playRung(days, echoFunds.second);
  const outcomes: Record<string, DayOutcome[]> = {
    [echoFunds.wire.id]: echoWire,
    [echoFunds.second.id]: echoSecond,
  };
  const echo: LlmFundResult = {
    wire: rungResult(echoFunds.wire, echoWire),
    second: rungResult(echoFunds.second, echoSecond),
    diffs: [
      named(
        echoFunds.wire.id,
        'newsroom',
        'The seat alone: two ticks later, $10 a headline',
        echoWire,
        shipped,
      ),
      named(echoFunds.second.id, 'newsroom', 'A second opinion that only ever agrees', echoSecond, shipped),
    ],
  };
  const funds: Record<string, LlmFundResult> = {};
  const readers: HeadlineReader[] = [...HOUSE_READERS];
  for (const m of models) {
    const choice: LlmChoice = { provider: m.provider, key: 'house' };
    const f = llmFunds(m.id, choice, m.readings);
    const wire = playRung(days, f.wire);
    const second = playRung(days, f.second);
    const res: LlmFundResult = {
      wire: rungResult(f.wire, wire),
      second: rungResult(f.second, second),
      diffs: [
        named(f.wire.id, 'newsroom', 'In place of the classifier, against the Newsroom', wire, shipped),
        named(
          f.wire.id,
          echoFunds.wire.id,
          'In place of the classifier, against the stand-in',
          wire,
          echoWire,
        ),
        named(f.second.id, 'newsroom', 'As a second opinion, against the Newsroom', second, shipped),
        named(
          f.second.id,
          echoFunds.second.id,
          'As a second opinion, against the stand-in',
          second,
          echoSecond,
        ),
      ],
    };
    readers.push(storedReader(m.id, m.readings));
    outcomes[f.wire.id] = wire;
    outcomes[f.second.id] = second;
    if (m.tuning) {
      const t = llmFunds(m.id, choice, m.readings, {
        call: { wire: m.tuning.wire, second: m.tuning.second },
      });
      // A fund whose call score stayed at 20 is the fund already played.
      const tWire = m.tuning.wire === SHIPPED_CALL ? wire : playRung(days, t.wire);
      const tSecond = m.tuning.second === SHIPPED_CALL ? second : playRung(days, t.second);
      res.tuning = m.tuning;
      res.tuned = { wire: rungResult(t.wire, tWire), second: rungResult(t.second, tSecond) };
      outcomes[t.wire.id] = tWire;
      outcomes[t.second.id] = tSecond;
      res.diffs.push(
        named(
          t.wire.id,
          'newsroom',
          `In place of the classifier, calling at ${m.tuning.wire}, against the Newsroom`,
          tWire,
          shipped,
        ),
        named(
          t.wire.id,
          echoFunds.wire.id,
          `In place of the classifier, calling at ${m.tuning.wire}, against the stand-in`,
          tWire,
          echoWire,
        ),
        named(
          t.second.id,
          'newsroom',
          `As a second opinion, calling at ${m.tuning.second}, against the Newsroom`,
          tSecond,
          shipped,
        ),
        named(
          t.second.id,
          echoFunds.second.id,
          `As a second opinion, calling at ${m.tuning.second}, against the stand-in`,
          tSecond,
          echoSecond,
        ),
      );
      const low = Math.min(m.tuning.wire, m.tuning.second);
      if (low !== SHIPPED_CALL) readers.push(storedReader(`${m.id}, calling at ${low}`, m.readings, low));
    }
    funds[m.id] = res;
  }
  return { echo, funds, accuracy: headlineAccuracy(days, readers), outcomes };
}

/** Ticks from a headline to a language model's reading of it. Fixed by rule, not measured. */
export const LLM_LATENCY_TICKS = MODELS.llm.latency;

// ── The whole result ────────────────────────────────────────────────────────

/** What happened when a model was asked for its readings. */
export interface LlmModelInfo {
  /** `provider:model`. */
  id: string;
  provider: string;
  model: string;
  asked: number;
  answered: number;
  /** Answers that came from the lab's cache without a call. */
  cached: number;
  /** What went wrong, by message. */
  errors: Record<string, number>;
  /** Median milliseconds of a few single readings, when the provider answered. */
  probeMs: number | null;
  probeError: string | null;
}

export interface NewsResult {
  kind: 'news';
  created: string;
  seed0: number;
  days: PracticeDay[];
  /** The caveat that belongs beside every practice-day number. */
  note: string;
  ladder: LadderResult;
  sensitivity: SensResult[] | null;
  llm:
    | (LlmRun & {
        models: LlmModelInfo[];
        /** Fixed by rule for every language-model reader. */
        latencyTicks: number;
        /** What a language-model reader pays per headline, dollars. */
        costPerHeadline: number;
        promptVersion: number;
        /** The same models on the same days in an earlier run, when one was given to compare with. */
        before?: LlmBefore;
      })
    | null;
  real: (RealResult & { models: LlmModelInfo[] }) | null;
  elapsedMs: number;
}

// ── An earlier run, to set beside this one ──────────────────────────────────

/**
 * What an earlier run found for models this run asked too, on the same days. Two runs differ in what
 * the models were told (the reader's prompt), so this is how a change to the prompt is judged.
 */
export interface LlmBefore {
  /** PROMPT_VERSION of the server's reader in the earlier run. */
  promptVersion: number;
  /** When the earlier run was made. */
  created: string;
  /** The Newsroom's own mean profit a day in the earlier run: the same as now, unless the game changed. */
  shipped: number | null;
  /** Headline rows of the models both runs asked, at the shipped call score. */
  accuracy: AccuracyRow[];
  /** Both funds of those models, as the earlier run played them. */
  funds: Record<string, LlmFundResult>;
}

/**
 * The language-model part of an earlier result, cut down to the models this run asked too. Null when
 * the earlier run has readings from none of them or played other days: the two would not compare.
 */
export function llmBefore(
  earlier: NewsResult,
  days: readonly PracticeDay[],
  models: readonly string[],
): LlmBefore | null {
  const llm = earlier.llm;
  if (!llm) return null;
  if (earlier.days.length !== days.length || earlier.days.some((d, i) => d.key !== days[i]!.key)) return null;
  const both = models.filter((id) => llm.funds[id]);
  if (both.length === 0) return null;
  return {
    promptVersion: llm.promptVersion,
    created: earlier.created,
    shipped: earlier.ladder.rungs.find((x) => x.id === 'newsroom')?.summary.mean ?? null,
    accuracy: llm.accuracy.filter((r) => both.includes(r.reader)),
    funds: Object.fromEntries(both.map((id) => [id, llm.funds[id]!])),
  };
}
