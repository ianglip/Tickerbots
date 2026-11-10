import { COMPANIES, gradeDesk, runDesk } from '@tb/desk';
import { Match, results, UNITS_PER_DOLLAR } from '@tb/engine';
import { nodeCount, validate } from '@tb/playbook';
import { describe, expect, it } from 'vitest';
import {
  type EntryFund,
  NEWS_PIT,
  NEWS_PIT_TICKS,
  NEWSROOM,
  NEWSROOM_DESK,
  NEWSROOM_MAKER,
  newsPitDay,
  newsPitMatch,
  newsroomScalper,
  PLAIN_MAKER,
} from '../src/index.ts';

interface DayResult {
  pnl: number;
  scalper: number;
  maker: number;
  rank: number;
  liquidations: number;
}

/** Eighteen days no bot here was tuned on: every company, three seeds each. */
const DAYS = COMPANIES.flatMap((c) =>
  [0, 1, 2].map((k) => ({
    symbol: c.symbol,
    seed: 90_000 + k * 101 + c.symbol.charCodeAt(0) * 7 + c.symbol.charCodeAt(1),
  })),
);

const usd = (units: number) => Math.round(units / UNITS_PER_DOLLAR);

function play(fund: EntryFund): DayResult[] {
  return DAYS.map(({ symbol, seed }) => {
    const day = newsPitDay(symbol, seed);
    const m = new Match(newsPitMatch(day, [fund], { seed: seed + 9, jitterSeed: seed })).run();
    const r = results(m).find((x) => x.id === 0)!;
    return {
      pnl: usd(r.pnl),
      scalper: usd(r.units[0]!.pnl),
      maker: usd(r.units[1]!.pnl),
      rank: r.rank,
      liquidations: r.units.reduce((a, u) => a + u.liquidations, 0),
    };
  });
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const count = <T>(xs: T[], f: (x: T, i: number) => boolean) => xs.filter(f).length;

const newsroom = play(NEWSROOM);
/** The same desk and the same trading, with nobody on the radio. */
const silent = play({ ...NEWSROOM, playbooks: [newsroomScalper(false), PLAIN_MAKER] });
/** The same bots with the desk switched off. */
const blind = play({ ...NEWSROOM, desk: undefined });

describe('the Newsroom fund in the News Pit', () => {
  it('is two playbooks a player could build', () => {
    for (const pb of NEWSROOM.playbooks) {
      expect(validate(pb, { tier: 9, budget: NEWS_PIT.budget }), pb.name).toEqual([]);
    }
    expect(nodeCount(NEWSROOM.playbooks[0]!)).toBe(28);
    expect(nodeCount(NEWSROOM_MAKER)).toBe(12);
    expect(NEWSROOM.accounts).toEqual(['futures', 'margin']);
  });

  it('profits on every held-out day, and wins the pit on nearly all of them', () => {
    expect(count(newsroom, (d) => d.pnl > 0)).toBe(DAYS.length);
    expect(mean(newsroom.map((d) => d.pnl))).toBeGreaterThan(30_000);
    expect(Math.min(...newsroom.map((d) => d.pnl))).toBeGreaterThan(5_000);
    expect(count(newsroom, (d) => d.rank === 1)).toBeGreaterThanOrEqual(16);
    expect(count(newsroom, (d) => d.liquidations > 0)).toBe(0);
  });

  it('earns with both bots: the Scalper on news, the Maker on the spread', () => {
    expect(count(newsroom, (d) => d.scalper > 0)).toBe(DAYS.length);
    expect(count(newsroom, (d) => d.maker > 0)).toBeGreaterThanOrEqual(16);
  });

  it('owes its profit to the desk: the same bots lose every day without it', () => {
    expect(count(blind, (d) => d.pnl < 0)).toBe(DAYS.length);
    // With no signal the Scalper never trades, and the Maker is run over by every story.
    expect(count(blind, (d) => d.scalper === 0)).toBe(DAYS.length);
  });

  it('is better for the radio: the Maker stops losing, day for day', () => {
    expect(count(silent, (d) => d.maker < 0)).toBeGreaterThanOrEqual(14);
    const better = count(newsroom, (d, i) => d.pnl > silent[i]!.pnl);
    expect(better).toBeGreaterThanOrEqual(16);
    expect(mean(newsroom.map((d) => d.pnl)) - mean(silent.map((d) => d.pnl))).toBeGreaterThan(8_000);
  });

  it('plays the same day the same way twice', () => {
    expect(play(NEWSROOM)).toEqual(newsroom);
  });

  it('has a desk that calls real stories and little else', () => {
    let right = 0;
    let wrong = 0;
    let falseAlarms = 0;
    let bill = 0;
    for (const { symbol, seed } of DAYS) {
      const day = newsPitDay(symbol, seed);
      const run = runDesk(NEWSROOM_DESK, day.news, { symbol, ticks: NEWS_PIT_TICKS });
      bill += usd(run.bill);
      for (const g of gradeDesk(NEWSROOM_DESK, day.news, run)) {
        right += g.right;
        wrong += g.wrong;
        falseAlarms += g.falseAlarms;
      }
    }
    expect(right).toBeGreaterThan(120);
    // The classifier still misreads a few headlines worded to mislead. Those are a language model's job.
    expect(wrong).toBeGreaterThan(0);
    expect(wrong * 10).toBeLessThan(right);
    expect(falseAlarms).toBe(0);
    // In-house readers cost a few dollars a day.
    expect(bill / DAYS.length).toBeLessThan(60);
  });
});
