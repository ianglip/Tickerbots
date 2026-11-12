/**
 * The news lab's real-day study, offline. The "real days" here are made up: synthetic prices and a
 * handful of written headlines, built so that the right answer is known. On some days the news leads
 * the price, and the study must find that; on others it says nothing about the price, and the study
 * must not. Nothing here calls a provider or reads data/.
 */
import { buildMatch, NEWS_PIT } from '@tb/content';
import type { NewsItem, Reading } from '@tb/desk';
import { Match, results, synthSeries, UNITS_PER_DOLLAR } from '@tb/engine';
import { describe, expect, it, vi } from 'vitest';
import type { NewsResult } from '../src/news.ts';
import {
  FOUND,
  headlineScalper,
  MIN_CALLS,
  playRealTask,
  REAL_CALLS,
  REAL_HOLDS,
  REAL_HORIZONS,
  type RealDay,
  type RealExec,
  type RealReader,
  type RealResult,
  type RealTask,
  realAsks,
  realDesk,
  realItems,
  realVerdict,
  runRealDays,
  SPLIT_HOLDS,
  TWINS,
} from '../src/newsReal.ts';
import { newsMarkdown, newsText, realVerdictText } from '../src/newsReport.ts';
import { clusterMean, clusterSkill, effect, se, studentTail } from '../src/stats.ts';

// A test here plays several hundred whole sessions: seconds on a quiet machine, more on a busy one.
vi.setConfig({ testTimeout: 30_000 });

const TICKS = 360;
const GOOD = [
  'Acme wins a record order from a new customer',
  'Regulator approves the upgrade and sales surge',
  'Acme raises its forecast after strong growth',
];
const BAD = [
  'Acme recalls its main product after a lawsuit',
  'Regulator rejects the plan and shares slump',
  'Acme warns of weak sales and cuts its forecast',
];

interface Story {
  tick: number;
  good: boolean;
  /** Parts per million the price moves the way the headline says, starting three ticks later. */
  move: number;
}

/** A made-up day and stock: a random walk, plus a move a few ticks after each story that has one. */
function day(date: string, symbol: string, seed: number, stories: readonly Story[]): RealDay {
  const series = synthSeries({
    seed,
    ticks: TICKS,
    date,
    symbols: [
      {
        symbol,
        price: 1_000_000,
        volumePerTick: 12_000,
        sigmaPpm: 150,
        events: stories
          .filter((x) => x.move !== 0)
          .map((x) => ({ at: x.tick + 3, movePpm: (x.good ? 1 : -1) * x.move, ramp: 6 })),
      },
    ],
  });
  const news: NewsItem[] = stories.map((x, k) => ({
    id: `${date}-${symbol}-${k}`,
    tick: x.tick,
    symbol,
    source: 'alpaca',
    kind: 'headline',
    headline: `${symbol}: ${(x.good ? GOOD : BAD)[k % 3]}`,
    body: '',
  }));
  return { date, symbol, series, news, moved: 0, dropped: 0 };
}

const DATES = Array.from({ length: 12 }, (_, k) => `2030-01-${String(k + 1).padStart(2, '0')}`);
const SYMBOLS = ['AAA', 'BBB'];

/** Twelve days, two stocks, three stories each. `move` is how far a story moves the price. */
function days(move: number, seed0 = 1): RealDay[] {
  return DATES.flatMap((date, i) =>
    SYMBOLS.map((symbol, j) =>
      day(date, symbol, seed0 * 1_000 + i * 10 + j, [
        { tick: 40, good: (i + j) % 2 === 0, move },
        { tick: 150, good: (i + j) % 3 === 0, move },
        { tick: 260, good: i % 2 === 1, move },
      ]),
    ),
  );
}

const WORDS: RealReader = { id: 'Word counter', model: 'lexicon' };
/**
 * A made-up session is half an hour long, so its "opening" is cut down to match: the first story of
 * three. One mirror pair of twins keeps the tests quick.
 */
const OPTS = { opening: 100, twins: 2 };

const LEADING = days(12_000);
const SILENT = days(0);

/** Plays the tasks last to first and keeps a note of them. The answers still come back in task order. */
function backwards(from: readonly RealDay[], seen: RealTask[] = []): RealExec {
  const byKey = new Map(from.map((d) => [`${d.date}:${d.symbol}`, d]));
  return async (tasks) => {
    seen.push(...tasks);
    const out = tasks.map(() => [] as ReturnType<typeof playRealTask>);
    for (let k = tasks.length - 1; k >= 0; k--) {
      const t = tasks[k]!;
      out[k] = playRealTask(byKey.get(`${t.date}:${t.symbol}`)!, t);
    }
    return out;
  };
}

const asked: RealTask[] = [];
const leading = await runRealDays(LEADING, [WORDS], { ...OPTS, exec: backwards(LEADING, asked) });
const silent = await runRealDays(SILENT, [WORDS], OPTS);

describe('error by day', () => {
  it('is the plain error when every day has one observation', () => {
    const xs = [3, -1, 4, 1, -5, 9, 2, -6];
    const got = clusterMean(
      xs,
      xs.map(() => 1),
    );
    expect(got.mean).toBeCloseTo(effect(xs).mean, 12);
    expect(got.se).toBeCloseTo(se(xs), 12);
    expect(got.df).toBe(7);
  });

  it('does not shrink when a day’s observations only repeat each other', () => {
    const sums = [3, -1, 4, 1, -5, 9];
    const once = clusterMean(
      sums,
      sums.map(() => 1),
    );
    // Ten copies of each day's one observation are no more evidence than one.
    const tenfold = clusterMean(
      sums.map((x) => 10 * x),
      sums.map(() => 10),
    );
    expect(tenfold.mean).toBeCloseTo(once.mean, 12);
    expect(tenfold.se).toBeCloseTo(once.se, 12);
    // Sixty headlines counted one by one would have claimed an error three times smaller.
    const flat = sums.flatMap((x) => new Array<number>(10).fill(x));
    expect(se(flat)).toBeLessThan(once.se / 3);
  });

  it('ignores empty days and says nothing from one day alone', () => {
    expect(clusterMean([5, 0, 7], [1, 0, 1])).toEqual(clusterMean([5, 7], [1, 1]));
    expect(clusterMean([], [])).toMatchObject({ se: 0, t: 0, df: 0 });
    expect(clusterMean([6], [3])).toEqual({ mean: 2, se: 0, t: 0, df: 0 });
  });

  it('gives a reader that always says "good" no credit for a rising market', () => {
    // Four days, every call "good", every move up: the called way went +2 on average, all of it lean.
    const d = [4, 6, 2, 4];
    const n = [2, 3, 1, 2];
    expect(clusterMean(d, n).mean).toBeCloseTo(2, 12);
    const skill = clusterSkill(d, n, d, n);
    expect(skill.mean).toBeCloseTo(0, 12);
    expect(skill.se).toBeCloseTo(0, 12);
  });

  it('keeps all of the move for a reader with no lean', () => {
    // One good and one bad call a day, each followed by a move its own way.
    const sd = [4, 6, 2, 8];
    const none = [0, 0, 0, 0];
    const skill = clusterSkill(sd, none, none, [2, 2, 2, 2]);
    expect(skill.mean).toBeCloseTo(clusterMean(sd, [2, 2, 2, 2]).mean, 12);
    expect(skill.se).toBeCloseTo(clusterMean(sd, [2, 2, 2, 2]).se, 12);
  });

  it('knows Student’s t', () => {
    expect(studentTail(2, 10)).toBeCloseTo(0.036694, 5);
    expect(studentTail(2.5, 30)).toBeCloseTo(0.009058, 5);
    expect(studentTail(12.706, 1)).toBeCloseTo(0.025, 5);
    expect(studentTail(0, 5)).toBe(0.5);
    expect(studentTail(-2, 10)).toBeCloseTo(1 - 0.036694, 5);
    // Few days make a given t less convincing.
    expect(studentTail(2.5, 4)).toBeGreaterThan(studentTail(2.5, 60));
    expect(studentTail(3, 0)).toBe(0.5);
  });
});

describe('headlines from the archive', () => {
  const span = { tick0: 0, ticks: 4_680, sessionTicks: 4_680 };
  const at = (hhmmss: string) => `2026-11-09T${hhmmss}.000Z`;
  // 09:30 ET on 2026-11-09 is 14:30 UTC.
  const rec = (id: string, published: string, edited: string, symbols: string[], headline = 'Hello') => ({
    id,
    at: at(published),
    updatedAt: at(edited),
    tick: Math.floor((Date.parse(at(published)) - Date.parse(at('14:30:00'))) / 5_000),
    symbols,
    headline,
  });

  it('reads an edited headline at its last edit, never before', () => {
    const got = realItems(
      '2026-11-09',
      'NVDA',
      [
        rec('a', '15:00:00', '15:00:00', ['NVDA']),
        rec('b', '15:10:00', '15:10:03', ['NVDA']),
        rec('c', '15:05:00', '15:20:00', ['NVDA', 'AMD']),
      ],
      span,
    );
    expect(got.news.map((n) => [n.id, n.tick])).toEqual([
      ['a', 360],
      ['b', 480],
      ['c', 600],
    ]);
    // "b" was touched inside its own tick; "c" moved from tick 420 to the tick of its edit.
    expect(got.moved).toBe(1);
    expect(got.dropped).toBe(0);
  });

  it('leaves out a headline edited after the session, and anything first published outside it', () => {
    const got = realItems(
      '2026-11-09',
      'NVDA',
      [
        rec('late', '20:30:00', '21:30:00', ['NVDA']),
        rec('early', '14:00:00', '15:00:00', ['NVDA']),
        rec('after', '21:05:00', '21:05:00', ['NVDA']),
        rec('other', '15:00:00', '15:00:00', ['AMD']),
        rec('blank', '15:00:00', '15:00:00', ['NVDA'], '   '),
        rec('kept', '15:00:00', '15:00:00', ['NVDA'], '  Chips are up  '),
      ],
      span,
    );
    expect(got.news.map((n) => n.id)).toEqual(['kept']);
    expect(got.dropped).toBe(1);
    // The ticker comes first, and nothing but the headline follows it.
    expect(got.news[0]).toMatchObject({ headline: 'NVDA: Chips are up', body: '', source: 'alpaca' });
  });

  it('sends a language model the ticker and the headline, and nothing else', () => {
    const asks = realAsks(LEADING.slice(0, 2), { provider: 'lab', key: 'house' });
    expect(asks).toHaveLength(6);
    expect(asks[0]).toEqual({ id: '2030-01-01:AAA|2030-01-01-AAA-0', text: `AAA: ${GOOD[0]}` });
    expect(new Set(asks.map((a) => a.id)).size).toBe(6);
  });
});

describe('the bot that trades a call', () => {
  const d = LEADING[0]!;
  const pit = { ...NEWS_PIT, roster: ['scalper' as const] };
  const fills = (signals: { tick: number; ch: number; score: number; conf: number }[]) => {
    const cfg = buildMatch(pit, d.series, d.symbol, [{ name: 'Lab', playbooks: [headlineScalper(14)] }], {
      seed: 1,
      jitterSeed: 1,
    });
    cfg.funds[0]!.signals = signals;
    const res = results(new Match(cfg).run()).find((x) => x.id === 0)!;
    return { fills: res.units[0]!.fills, pnl: res.pnl };
  };

  it('never trades without a desk', () => {
    expect(fills([])).toEqual({ fills: 0, pnl: 0 });
  });

  it('trades a reading of exactly the call score, and nothing weaker', () => {
    expect(fills([{ tick: 50, ch: 0, score: 20, conf: 50 }]).fills).toBeGreaterThan(0);
    expect(fills([{ tick: 50, ch: 0, score: -20, conf: 50 }]).fills).toBeGreaterThan(0);
    expect(fills([{ tick: 50, ch: 0, score: 19, conf: 50 }]).fills).toBe(0);
    expect(fills([{ tick: 50, ch: 0, score: -19, conf: 50 }]).fills).toBe(0);
  });

  it('pays the bill and nothing else when the desk makes no call', () => {
    const task: RealTask = { date: d.date, symbol: d.symbol, model: 'lexicon', runs: [] };
    // No reading reaches 101, so every one is thrown away after it is paid for.
    const [quiet] = playRealTask(d, { ...task, runs: [{ call: 101, hold: 14, from: 0, twins: 2 }] });
    expect(quiet).toEqual({ pnl: -3, fills: 0, bill: 3, twins: [-3, -3] });
    // The same thing played out in full: the shortcut above is exact.
    const desk = realDesk('lexicon', undefined, 101);
    const cfg = buildMatch(
      pit,
      d.series,
      d.symbol,
      [{ name: 'Lab', playbooks: [headlineScalper(14, 101)], desk }],
      { seed: 1, jitterSeed: 1, news: d.news },
    );
    const res = results(new Match(cfg).run()).find((x) => x.id === 0)!;
    expect(res.pnl / UNITS_PER_DOLLAR).toBe(-3);
    expect(res.units[0]!.fills).toBe(0);
  });

  it('plays a reader and its twins the same way every time', () => {
    const task: RealTask = {
      date: d.date,
      symbol: d.symbol,
      model: 'lexicon',
      runs: [
        { call: 20, hold: 14, from: 0, twins: TWINS },
        { call: 20, hold: 60, from: 0, twins: 0 },
      ],
    };
    const [a, b] = playRealTask(d, task);
    expect(playRealTask(d, task)).toEqual([a, b]);
    expect(a!.twins).toHaveLength(TWINS);
    expect(b!.twins).toEqual([]);
    expect(a!.fills).toBeGreaterThan(0);
    expect(a!.bill).toBe(3);
    // A twin pays the same bill, and its mirror image is never told the same as it.
    expect(a!.twins.some((x) => x !== a!.pnl)).toBe(true);
  });

  it('hears nothing, and pays for nothing, before the tick it listens from', () => {
    const task: RealTask = { date: d.date, symbol: d.symbol, model: 'lexicon', runs: [] };
    const play = (from: number) =>
      playRealTask(d, { ...task, runs: [{ call: 20, hold: 14, from, twins: 2 }] })[0]!;
    const all = play(0);
    // Stories land at ticks 40, 150 and 260, and the word counter delivers a tick later.
    const later = play(100);
    expect([all.bill, later.bill]).toEqual([3, 2]);
    expect(later.fills).toBeGreaterThan(0);
    expect(later.fills).toBeLessThan(all.fills);
    expect(later.pnl).not.toBe(all.pnl);
    // A reading delivered on the very tick is heard; one tick later it is not.
    expect(play(261).bill).toBe(1);
    expect(play(262)).toEqual({ pnl: 0, fills: 0, bill: 0, twins: [0, 0] });
  });

  it('deals the twins in mirror pairs', () => {
    // One story, so one coin: one twin of each pair is told what the reader was told, the other the opposite.
    const one = day('2030-02-01', 'AAA', 77, [{ tick: 100, good: true, move: 12_000 }]);
    const [got] = playRealTask(one, {
      date: one.date,
      symbol: one.symbol,
      model: 'lexicon',
      runs: [{ call: 20, hold: 14, from: 0, twins: 4 }],
    });
    const { pnl, twins } = got!;
    expect(pnl).toBeGreaterThan(0);
    for (const pair of [twins.slice(0, 2), twins.slice(2)]) {
      expect(pair.filter((x) => x === pnl)).toHaveLength(1);
      // Told to sell into good news, the other one loses.
      expect(Math.min(...pair)).toBeLessThan(0);
    }
  });
});

describe('real days where the news leads the price', () => {
  const r = leading.readers[0]!;

  it('counts the days, the stocks and the headlines', () => {
    expect(leading.dates).toEqual(DATES);
    expect(leading.symbols).toEqual(SYMBOLS);
    expect(leading.pairs).toBe(24);
    expect(leading.headlines).toBe(72);
    expect(r).toMatchObject({ id: 'Word counter', dates: DATES, daysLeftOut: 0, read: 72, unread: 0 });
  });

  it('sees the price go the called way, with the error taken by day', () => {
    expect(r.moves.map((m) => [m.call, m.ticks])).toEqual(REAL_HORIZONS.map((h) => [20, h]));
    // The last story of a day lands 100 ticks before the bell: it has a price 5 minutes on, not 10.
    expect(r.moves.map((m) => m.calls)).toEqual([72, 72, 48]);
    for (const m of r.moves) {
      expect(m.days).toBe(12);
      expect(m.bps.df).toBe(11);
      // Each story moves the price 1.2% its own way: 120 hundredths of a percent.
      expect(m.bps.mean).toBeGreaterThan(100);
      expect(m.bps.mean).toBeLessThan(140);
      // Calls are close to half good and half bad, so almost none of that is lean.
      expect(m.good).toBeGreaterThan(0.3);
      expect(m.good).toBeLessThan(0.7);
      expect(m.skill.mean).toBeGreaterThan(100);
      expect(Math.abs(m.shuffled)).toBeLessThan(15);
    }
    // One and five minutes on, nothing else has happened: every call went the right way.
    for (const m of r.moves.slice(0, 2)) {
      expect(m.hit).toBe(1);
      expect(m.bps.t).toBeGreaterThan(20);
    }
    // Ten minutes on, the next story has moved the price as well, its own way: the same mean, far less sure.
    expect(r.moves[2]!.hit).toBeLessThan(1);
    expect(r.moves[2]!.bps.se).toBeGreaterThan(3 * r.moves[1]!.bps.se);
    expect(r.moves[2]!.bps.t).toBeGreaterThan(4);
  });

  it('sees the same move with the opening left out', () => {
    expect(leading.opening).toBe(100);
    // The first story of three lands in the opening; the last has no price ten minutes on.
    expect(r.moves.map((m) => m.later.calls)).toEqual([48, 48, 24]);
    for (const m of r.moves) {
      expect(m.later.bps.mean).toBeGreaterThan(100);
      expect(m.later.bps.t).toBeGreaterThan(4);
    }
    expect(realVerdict(leading).openingOnly).toBe(false);
  });

  it('makes money trading it, and more than its coin-flip twins', () => {
    // Each setting twice: on every call, and deaf through the opening.
    expect(r.trading.map((t) => [t.call, t.hold, t.from])).toEqual(
      REAL_HOLDS.flatMap((h) => [
        [20, h, 0],
        [20, h, 100],
      ]),
    );
    for (const t of r.trading) {
      expect(t.days).toBe(12);
      // $1 a headline for the word counter: 72 headlines, 48 of them after the opening.
      expect([t.calls, t.bill]).toEqual(t.from === 0 ? [72, 72] : [48, 48]);
      expect(t.reader.mean).toBeGreaterThan(0);
      expect(t.reader.wins).toBe(12);
      expect(t.twin.mean).toBeLessThan(t.reader.mean);
      expect(t.edge.mean).toBeCloseTo(t.reader.mean - t.twin.mean, 6);
      expect(t.edge.t).toBeGreaterThan(4);
      expect(t.edge.df).toBe(11);
      expect(t.daily.reader).toHaveLength(12);
      expect(t.reader.mean).toBeCloseTo(t.daily.reader.reduce((a, b) => a + b, 0) / 12, 6);
    }
    // Two stories earn less than three.
    expect(r.trading[1]!.reader.mean).toBeLessThan(r.trading[0]!.reader.mean);
  });

  it('chooses a setting on the first six days and judges it on the last six', () => {
    const s = r.split;
    expect(s).toMatchObject({ firstDays: 6, secondDays: 6 });
    expect(s.grid.map((g) => g.call)).toEqual(REAL_CALLS);
    for (const g of s.grid) expect(g.profit).toHaveLength(SPLIT_HOLDS.length);
    // The word counter scores these headlines at 50 or more, so every call score up to 40 is one setting.
    expect(s.grid.slice(0, 4).map((g) => g.calls)).toEqual([36, 36, 36, 36]);
    expect(s.grid[1]!.profit).toEqual(s.grid[0]!.profit);
    const t = s.trade!;
    const tried = s.grid.filter((g) => g.calls >= MIN_CALLS).flatMap((g) => g.profit);
    expect(t.first.mean).toBe(Math.max(...tried));
    expect(t.second.days).toBe(6);
    expect(t.second.daily.reader).toHaveLength(6);
    expect(t.second.reader.mean).toBeGreaterThan(0);
    expect(t.second.edge.t).toBeGreaterThan(3);
    // The same setting on the same days, deaf through the opening.
    expect(t.secondLater).toMatchObject({ call: t.second.call, hold: t.second.hold, from: 100, days: 6 });
    expect(t.secondLater.calls).toBe(24);
    expect(t.secondLater.edge.t).toBeGreaterThan(3);
    const m = s.move!;
    expect(m.first.calls + m.second.calls).toBe(72);
    expect([m.first.days, m.second.days]).toEqual([6, 6]);
    expect([m.second.call, m.second.ticks]).toEqual([m.first.call, m.first.ticks]);
    expect(m.second.bps.t).toBeGreaterThan(5);
  });

  it('finds it again with the halves swapped', () => {
    // Chosen on the last six days this time, and judged on the first six.
    const w = r.split.swapped;
    const t = w.trade!;
    expect(t.judged.days).toBe(6);
    expect(t.judged.daily.reader).toHaveLength(6);
    expect(t.judged.reader.mean).toBeGreaterThan(0);
    expect(t.judged.edge.t).toBeGreaterThan(3);
    expect(t.judgedLater).toMatchObject({ call: t.judged.call, hold: t.judged.hold, from: 100, days: 6 });
    // What it made on the days it was chosen on is the best of what was tried there.
    expect(t.chosen.mean).toBeGreaterThan(0);
    const m = w.move!;
    expect([m.chosen.days, m.judged.days]).toEqual([6, 6]);
    expect([m.judged.call, m.judged.ticks]).toEqual([m.chosen.call, m.chosen.ticks]);
    expect(m.judged.bps.t).toBeGreaterThan(5);
  });

  it('puts the two judged halves together, so every day is judged at a setting chosen without it', () => {
    const s = r.split;
    const both = s.both.trade!;
    // The first six days as the last six chose, then the last six as the first six chose.
    expect(both.days).toBe(12);
    expect(both.daily.reader).toEqual([
      ...s.swapped.trade!.judged.daily.reader,
      ...s.trade!.second.daily.reader,
    ]);
    expect(both.daily.twin).toEqual([...s.swapped.trade!.judged.daily.twin, ...s.trade!.second.daily.twin]);
    expect(both.calls).toBe(72);
    expect(both.bill).toBe(72);
    expect(both.reader.wins).toBe(12);
    expect(both.edge.df).toBe(11);
    expect(both.edge.t).toBeGreaterThan(4);
    expect(s.both.tradeLater).toMatchObject({ from: 100, days: 12, calls: 48 });
    const move = s.both.move!;
    expect(move.days).toBe(12);
    expect(move.calls).toBe(s.swapped.move!.judged.calls + s.move!.second.calls);
    expect(move.bps.df).toBe(11);
    expect(move.bps.mean).toBeGreaterThan(100);
    expect(move.later.calls).toBe(s.swapped.move!.judged.later.calls + s.move!.second.later.calls);
  });

  it('is called an edge, on days no setting was chosen on', () => {
    const v = realVerdict(leading);
    expect(v.readers).toBe(1);
    expect(v.found).toEqual({ profit: true, twin: true, move: true });
    expect(v.profit!.id).toBe('Word counter');
    // Every day is judged, each at the other half's setting.
    expect(v.profit!.days).toBe(12);
    expect(v.profit!.trade).toEqual(r.split.both.trade);
    expect(v.twin!.later).toEqual(r.split.both.tradeLater);
    expect(v.move!.study).toEqual(r.split.both.move);
    expect(v.move!.adjusted).toBeLessThan(FOUND);
    expect(realVerdictText(leading)).toMatch(
      /^Real days: an edge was found on 12 real days \(2030-01-01 to 2030-01-12; AAA, BBB; 72 headlines\): Word counter made money after costs/,
    );
  });
});

describe('real days where the news says nothing about the price', () => {
  const r = silent.readers[0]!;

  it('finds no move worth the name', () => {
    for (const m of r.moves) {
      expect(Math.abs(m.bps.t)).toBeLessThan(2.5);
      expect(Math.abs(m.bps.mean)).toBeLessThan(15);
    }
  });

  it('loses money after costs, like its twins', () => {
    for (const t of r.trading) {
      expect(t.reader.mean).toBeLessThan(0);
      expect(t.twin.mean).toBeLessThan(0);
      expect(Math.abs(t.edge.t)).toBeLessThan(2.5);
    }
  });

  it('is not called an edge', () => {
    const v = realVerdict(silent);
    expect(v.found).toEqual({ profit: false, twin: false, move: false });
    expect(v.profit!.adjusted).toBeGreaterThan(FOUND);
    const text = realVerdictText(silent);
    expect(text).toMatch(/^Real days: no edge was found on 12 real days/);
    expect(text).toContain('all 2 reader settings lost money after costs');
    expect(text).toContain('a bot with no desk makes $0.');
    expect(text).toContain('for the one reader judged');
    expect(text).toContain('under 5% would count as found');
  });
});

describe('real days where only the opening story moves the price', () => {
  // The story at tick 40 is followed by a move its way; the two later in the day by nothing.
  const OPENING = DATES.slice(0, 8).flatMap((date, i) =>
    SYMBOLS.map((symbol, j) =>
      day(date, symbol, 5_000 + i * 10 + j, [
        { tick: 40, good: (i + j) % 2 === 0, move: 12_000 },
        { tick: 150, good: (i + j) % 3 === 0, move: 0 },
        { tick: 260, good: i % 2 === 1, move: 0 },
      ]),
    ),
  );

  it('shows a move over all calls, and none once the opening is left out', async () => {
    const got = await runRealDays(OPENING, [WORDS], OPTS);
    const [oneMin] = got.readers[0]!.moves;
    // A third of the calls move 1.2% the called way: 40 hundredths of a percent over all of them.
    expect(oneMin!.calls).toBe(48);
    expect(oneMin!.bps.mean).toBeGreaterThan(30);
    expect(oneMin!.bps.mean).toBeLessThan(50);
    expect(oneMin!.bps.t).toBeGreaterThan(10);
    expect(oneMin!.later.calls).toBe(32);
    expect(Math.abs(oneMin!.later.bps.mean)).toBeLessThan(5);
    expect(Math.abs(oneMin!.later.bps.t)).toBeLessThan(2.5);
    const v = realVerdict(got);
    expect(v.found.move).toBe(true);
    expect(v.openingOnly).toBe(true);
    expect(realVerdictText(got)).toContain('with the first 8 min of the session left out');
  });
});

describe('choosing on one half and judging on the other', () => {
  it('does not let the second half touch the choice', async () => {
    // The same first six days; on the last six the news stops leading.
    const mixed = [...LEADING.slice(0, 12), ...SILENT.slice(12)];
    const got = (await runRealDays(mixed, [WORDS], OPTS)).readers[0]!.split;
    const all = leading.readers[0]!.split;
    expect(got.grid).toEqual(all.grid);
    expect(got.trade!.first).toEqual(all.trade!.first);
    expect([got.trade!.second.call, got.trade!.second.hold]).toEqual([
      all.trade!.second.call,
      all.trade!.second.hold,
    ]);
    expect(got.move!.first).toEqual(all.move!.first);
    // What was chosen while the news led is judged on days when it does not, and fails there.
    expect(got.trade!.second.reader.mean).toBeLessThan(0);
    expect(got.move!.second.bps.t).toBeLessThan(2.5);
    // Swapped, the choice is made on the silent days alone, and the first half does not touch it.
    const quiet = silent.readers[0]!.split.swapped;
    expect(got.swapped.trade!.chosen).toEqual(quiet.trade!.chosen);
    expect([got.swapped.trade!.judged.call, got.swapped.trade!.judged.hold]).toEqual([
      quiet.trade!.judged.call,
      quiet.trade!.judged.hold,
    ]);
    expect(got.swapped.move!.chosen).toEqual(quiet.move!.chosen);
    // Judged on the days when the news led, it shows.
    expect(got.swapped.trade!.judged.edge.t).toBeGreaterThan(3);
    expect(got.swapped.move!.judged.bps.t).toBeGreaterThan(4);
  });

  it('says what each half showed when they do not agree', async () => {
    // No news in the price on the first six days, news that leads it on the last six.
    const late = await runRealDays([...days(0, 2).slice(0, 12), ...LEADING.slice(12)], [WORDS], OPTS);
    const s = late.readers[0]!.split;
    expect(s.trade!.second.edge.t).toBeGreaterThan(3);
    expect(s.swapped.trade!.judged.edge.t).toBeLessThan(2);
    expect(s.move!.second.bps.t).toBeGreaterThan(5);
    expect(s.swapped.move!.judged.bps.t).toBeLessThan(2);
    // Together they are half an edge, with the spread between the halves in its error.
    const both = s.both.trade!;
    expect(both.edge.mean).toBeCloseTo(
      (s.trade!.second.edge.mean + s.swapped.trade!.judged.edge.mean) / 2,
      6,
    );
    expect(both.edge.t).toBeLessThan(s.trade!.second.edge.t);
    const text = realVerdictText(late);
    const money = (x: number) => Math.round(x).toLocaleString('en-US');
    expect(text).toContain(`by halves it was +$${money(s.trade!.second.edge.mean)} ± `);
    expect(text).toContain(`on the second half of its days (t ${s.trade!.second.edge.t.toFixed(1)})`);
    expect(text).toContain(`on the first (t ${s.swapped.trade!.judged.edge.t.toFixed(1)})`);
  });

  it('chooses nothing from too few calls', async () => {
    const few = await runRealDays(LEADING.slice(0, 8), [WORDS], OPTS);
    const s = few.readers[0]!.split;
    // Four days, two of them to choose on: twelve calls, under the twenty a choice needs.
    expect(s).toMatchObject({
      firstDays: 2,
      secondDays: 2,
      trade: null,
      move: null,
      swapped: { trade: null, move: null },
      both: { trade: null, tradeLater: null, move: null },
    });
    expect(realVerdict(few)).toMatchObject({ readers: 0, profit: null, twin: null, move: null });
    expect(realVerdictText(few)).toContain('no reader made enough calls');
  });

  it('plays the same sessions whoever plays them, and in any order', async () => {
    // Eight days are enough to choose on four: the same result played here in order, and last to first.
    const some = LEADING.slice(0, 16);
    const inOrder = await runRealDays(some, [WORDS], OPTS);
    expect(inOrder.readers[0]!.split.trade).not.toBeNull();
    expect(await runRealDays(some, [WORDS], { ...OPTS, exec: backwards(some) })).toEqual(inOrder);
  });

  it('plays twins for the rows it reports, and tries every setting on both halves', () => {
    const runs = asked.flatMap((t) => t.runs);
    expect(runs.filter((x) => x.twins === OPTS.twins).length).toBeGreaterThan(0);
    expect(runs.filter((x) => x.twins === 0).length).toBeGreaterThan(0);
    // Every reported row is played twice: on every call, and deaf through the opening.
    expect(new Set(runs.filter((x) => x.twins > 0).map((x) => x.from))).toEqual(new Set([0, 100]));
    expect(new Set(runs.filter((x) => x.twins === 0).map((x) => x.from))).toEqual(new Set([0]));
    // Settings are tried on every day: each half chooses for the other, and for no day of its own.
    const tried = asked.filter((t) => t.runs.some((x) => x.twins === 0)).map((t) => t.date);
    expect(new Set(tried)).toEqual(new Set(DATES));
  });
});

describe('a language model that has not read every day', () => {
  const choice = { provider: 'lab', key: 'house' } as const;
  // The "model" here is a list of answers written by hand: good news scores 40, bad news -40.
  const answers = (some: readonly RealDay[]): Record<string, Reading> =>
    Object.fromEntries(
      realAsks(some, choice).map((a) => [
        a.id,
        { score: GOOD.some((g) => a.text.endsWith(g)) ? 40 : -40, conf: 80 },
      ]),
    );
  // It has read the last eight days in full and one of the two stocks of the day before.
  const read = answers([...LEADING.slice(8), LEADING[6]!]);
  const model: RealReader = { id: 'lab:model', model: 'llm', llm: choice, readings: read, calls: [20, 5] };

  it('is measured on the days it read in full, and says how many it did not', async () => {
    const got = await runRealDays(LEADING, [model], OPTS);
    const llm = got.readers[0]!;
    expect(llm.dates).toEqual(DATES.slice(4));
    expect(llm.daysLeftOut).toBe(4);
    expect(llm.read).toBe(48);
    // Three days and one stock of a fourth were never read: 7 x 3 headlines.
    expect(llm.unread).toBe(21);
    expect(llm.split).toMatchObject({ firstDays: 4, secondDays: 4 });
    // Two call scores were asked for, so two blocks of rows.
    expect(llm.moves.map((m) => m.call)).toEqual([20, 20, 20, 5, 5, 5]);
    expect(llm.trading.filter((t) => t.from === 0).map((t) => [t.call, t.hold, t.days])).toEqual([
      [20, 14, 8],
      [20, 60, 8],
      [5, 14, 8],
      [5, 60, 8],
    ]);
    expect(llm.trading).toHaveLength(8);
    // A language model costs $10 a headline.
    expect(llm.trading[0]!.bill).toBe(480);
    expect(llm.trading[0]!.reader.mean).toBeGreaterThan(0);
    expect(realVerdictText(got)).toContain(
      'lab:model had read the most recent 8 of those days in full and is judged on them.',
    );
  });

  it('is left out altogether when it has read nothing', async () => {
    const got = await runRealDays(LEADING.slice(0, 4), [{ ...model, readings: {} }], OPTS);
    expect(got.readers[0]).toMatchObject({ dates: [], daysLeftOut: 2, read: 0, unread: 12, trading: [] });
    expect(got.readers[0]!.split).toMatchObject({ trade: null, move: null });
  });
});

describe('the verdict', () => {
  /** The days with no news in them, with one reader's profit on its judged days replaced. */
  function withHeldOut(t: number, readers: number): RealResult {
    const base = silent.readers[0]!;
    const both = base.split.both;
    const trade = { ...both.trade!, reader: { ...both.trade!.reader, mean: 100 * t, se: 100, t } };
    const made = { ...base, split: { ...base.split, both: { ...both, trade } } };
    return {
      ...silent,
      readers: [made, ...Array.from({ length: readers - 1 }, (_, k) => ({ ...base, id: `other ${k}` }))],
    };
  }

  it('asks more of the best of several readers than of one alone', () => {
    // t = 2.2 on twelve days is a 2.5% chance for one reader: found. As the best of four it is 10%: not.
    const alone = realVerdict(withHeldOut(2.2, 1));
    expect(alone.profit!.p).toBeCloseTo(studentTail(2.2, 11), 12);
    expect(alone.profit!.adjusted).toBeCloseTo(alone.profit!.p, 12);
    expect(alone.found.profit).toBe(true);
    const four = realVerdict(withHeldOut(2.2, 4));
    expect(four.readers).toBe(4);
    expect(four.profit!.id).toBe('Word counter');
    expect(four.profit!.adjusted).toBeCloseTo(4 * alone.profit!.p, 12);
    expect(four.found.profit).toBe(false);
  });

  it('never calls a loss an edge, however sure it is', () => {
    const v = realVerdict(withHeldOut(-9, 1));
    expect(v.found.profit).toBe(false);
    expect(v.profit!.adjusted).toBeGreaterThan(0.99);
  });

  /** The days with no news in them, with the move on judged days replaced: over all calls, and after the opening. */
  function withMove(all: number, later: number): RealResult {
    const base = silent.readers[0]!;
    const both = base.split.both;
    const made = (t: number) => ({ mean: t, se: 1, t, df: 11 });
    const move = { ...both.move!, bps: made(all), later: { calls: 48, bps: made(later) } };
    return { ...silent, readers: [{ ...base, split: { ...base.split, both: { ...both, move } } }] };
  }

  it('says so when calls beat a coin but do not pay for themselves', () => {
    const real = withMove(6, 5);
    expect(realVerdict(real)).toMatchObject({
      found: { profit: false, twin: false, move: true },
      openingOnly: false,
    });
    const text = realVerdictText(real);
    expect(text).toMatch(
      /^Real days: part of an edge was found on 12 real days \([^)]*\): Word counter called the direction better than chance on days its setting was not chosen on, but no reader made money after costs\./,
    );
    // The figure is for every day, and each half is given beside it.
    expect(text).toContain('6.0 ± 1.0 hundredths of a percent');
    expect(text).toContain('by halves it was');
  });

  it('says so when that is only the opening', () => {
    const real = withMove(6, 0.5);
    expect(realVerdict(real)).toMatchObject({ found: { move: true }, openingOnly: true });
    expect(realVerdictText(real)).toContain(
      'Word counter called the direction better than chance on days its setting was not chosen on, though only through calls made in the first 8 min of the session, but no reader made money after costs.',
    );
    // A move that is not found is not blamed on the opening either.
    expect(realVerdict(withMove(1, 0)).openingOnly).toBe(false);
  });

  it('judges a lead over the twins by the opening too, when the move is not found', () => {
    /** The lead over the twins on judged days replaced: on every call, and deaf through the opening. */
    const withLead = (all: number, later: number): RealResult => {
      const base = silent.readers[0]!;
      const both = base.split.both;
      const lead = (t: number) => ({ mean: 100 * t, se: 100, t, df: 11 });
      return {
        ...silent,
        readers: [
          {
            ...base,
            split: {
              ...base.split,
              both: {
                ...both,
                trade: { ...both.trade!, edge: lead(all) },
                tradeLater: { ...both.tradeLater!, edge: lead(later) },
              },
            },
          },
        ],
      };
    };
    expect(realVerdict(withLead(6, 5))).toMatchObject({
      found: { profit: false, twin: true, move: false },
      openingOnly: false,
    });
    const fragile = withLead(6, 1);
    expect(realVerdict(fragile).openingOnly).toBe(true);
    const text = realVerdictText(fragile);
    expect(text).toContain('though only through calls made in the first 8 min of the session');
    expect(text).toContain('+$600 ± $100 a day (t 6.0)');
    expect(text).toContain(
      '+$100 ± $100 a day (t 1.0) when the bot hears nothing in the first 8 min of the session',
    );
  });

  it('gives the other readers’ gaps over their twins beside the largest', () => {
    const base = silent.readers[0]!;
    /** A reader with its lead over the twins on judged days replaced. */
    const reader = (id: string, t: number, days = base.split.both.trade!.days) => ({
      ...base,
      id,
      split: {
        ...base.split,
        both: {
          ...base.split.both,
          trade: { ...base.split.both.trade!, days, edge: { mean: 100 * t, se: 100, t, df: days - 1 } },
        },
      },
    });
    const real: RealResult = {
      ...silent,
      readers: [reader('Word counter', 1), reader('House classifier', 3), reader('lab:model', -2, 8)],
    };
    const text = realVerdictText(real);
    expect(text).toContain('The largest gap over coin-flip twins was House classifier (');
    // The rest are named with their own figures, and a reader judged on fewer days says on how many.
    expect(text).toContain(
      'The other readers’ gaps over their twins, judged the same way: Word counter +$100 ± $100 a day (t 1.0); lab:model −$200 ± $100 a day (t −2.0, 8 days). Before any cost,',
    );
    expect(realVerdictText({ ...real, readers: real.readers.slice(0, 2) })).toContain(
      'The other reader’s gap over its twins, judged the same way: Word counter +$100 ± $100 a day (t 1.0). Before any cost,',
    );
    // With one reader there is nobody else to name.
    expect(realVerdictText(silent)).not.toContain('judged the same way:');
  });
});

describe('the report', () => {
  const result = (real: RealResult): NewsResult => ({
    kind: 'news',
    created: '2030-01-13T00:00:00.000Z',
    seed0: 0,
    days: [],
    note: 'A note.',
    ladder: { rungs: [], extras: [], outcomes: {} },
    sensitivity: null,
    llm: null,
    real: { ...real, models: [] },
    elapsedMs: 1_000,
  });

  it('has a section for each question, and the verdict twice', () => {
    const md = newsMarkdown(result(silent));
    for (const title of [
      'Real days: what was read',
      'Real days: the move after a call',
      'Real days: trading the calls',
      'Real days: settings tried on the first half',
      'Real days: the chosen move, on the other half',
      'Real days: the chosen trade, on the other half',
      'Real days: the verdict',
    ])
      expect(md).toContain(`## ${title}\n`);
    // Each of those two tables has three rows a reader: each way round, and both together.
    expect(md.split('| Word counter | first half |')).toHaveLength(3);
    expect(md.split('|  | second half |')).toHaveLength(3);
    expect(md.split('|  | the other half |')).toHaveLength(3);
    const verdict = realVerdictText(silent);
    expect(md.split(verdict)).toHaveLength(3);
    expect(md).toContain(`- ${verdict}\n`);
    expect(md).toContain('| Word counter | 12 | 2030-01-01 | 2030-01-12 | 72 | 0 |');
    expect(newsText(result(silent))).toContain('== Real days: the verdict');
  });

  it('says what happened to edited headlines, and that errors are by day', () => {
    const md = newsMarkdown(result({ ...silent, moved: 7, dropped: 2 }));
    expect(md).toContain('7 headlines that were edited after they were first published are read at the edit');
    expect(md).toContain('2 whose last edit came after the session are left out');
    expect(md).toContain('Every error in these tables is by day.');
  });
});
