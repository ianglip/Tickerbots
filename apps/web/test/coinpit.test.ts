/**
 * The pit on a coin level: prices and sizes said as a coin's, funding paid and received, the room a
 * perpetual has before a forced close, and the waves of forced closes. A stock level's pit is unchanged.
 */
import { LEVEL_BY_ID, levelName, nextLevel, starterLoadout } from '@tb/content';
import { FillKind } from '@tb/engine';
import { describe, expect, it } from 'vitest';
import { CRYPTO_SOLUTIONS } from '../../../packages/content/test/cryptoFunds.ts';
import type { TermKey } from '../src/analyst/glossary.ts';
import { hiddenVerdict } from '../src/arena/Arena.tsx';
import {
  coinOfRun,
  fundingAt,
  fundingShown,
  heldText,
  practiceWords,
  px,
  termCard,
  waveName,
  wavesOf,
} from '../src/arena/panels.tsx';
import { run, stars } from '../src/sim/compute.ts';

const starter = (id: string) => run(id, starterLoadout(LEVEL_BY_ID.get(id)!));

describe('prices and sizes in the pit', () => {
  it('reads a stock level as before', () => {
    const view = starter('L3');
    expect(coinOfRun(view)).toBeNull();
    expect(px(5_201_300)).toBe('520.13');
    expect(px(5_201_300, coinOfRun(view))).toBe('520.13');
    expect(heldText(null, 481)).toBe('+481 sh');
    expect(heldText(null, -1_200)).toBe('−1,200 sh');
  });

  it('reads a coin level as the price of one coin, and coins', () => {
    const btc = coinOfRun(starter('C1'))!;
    expect(btc.coin).toBe('BTC');
    // A lot of a hundredth of a bitcoin at $970 is a bitcoin at $97,000.
    expect(px(9_700_000, btc)).toBe('97,000');
    expect(heldText(btc, 250)).toBe('+2.50 BTC');
    const doge = coinOfRun(starter('C5'))!;
    expect(px(2_500_000, doge)).toBe('0.25000');
    expect(heldText(doge, -3)).toBe('−3,000 DOGE');
  });
});

describe('the words of a market with no bell', () => {
  it('says the cards of the pit and the results in a coin market’s words', () => {
    const btc = coinOfRun(starter('C1'))!;
    const keys: TermKey[] = [
      'real',
      'position',
      'spread',
      'pickedOff',
      'taking',
      'weather',
      'fees',
      'carry',
      'deskBill',
      'risk',
      'score',
      'funding',
      'forcedClose',
      'leverage',
    ];
    for (const k of keys) {
      const card = termCard(k, btc);
      const text = [card.title, card.what, card.why, card.try, card.also].join(' ');
      expect(text, k).not.toMatch(/\bshares\b|\b(a|per) share\b|\bbell\b|\bcents\b/i);
    }
    // A stock level keeps the glossary's own words.
    expect(termCard('fees', null).what).toMatch(/per share/);
  });
});

describe('funding in the pit', () => {
  it('records every payment to the fund, and they add up to the day’s funding', () => {
    for (const id of ['C2', 'C3', 'C4', 'C5', 'C6']) {
      for (const entry of [starterLoadout(LEVEL_BY_ID.get(id)!), ...CRYPTO_SOLUTIONS[id]!]) {
        const view = run(id, entry);
        const coin = view.coin!;
        const sum = coin.payments.reduce((a, p) => a + p.usd, 0);
        // Each payment is rounded to the dollar on its own: the sum may be a dollar a payment out.
        expect(Math.abs(sum - view.day!.split.funding), id).toBeLessThanOrEqual(coin.payments.length);
        const mine = new Set(view.bots.map((b) => b.unit));
        for (const p of coin.payments) {
          expect(mine.has(p.unit), id).toBe(true);
          // Payments fall on the last tick of every 60.
          expect((p.i + 1) % coin.fundingEvery, id).toBe(0);
          expect(p.ppm, id).toBe(coin.funding[p.i]);
        }
      }
    }
  });

  it('shows the rate, who pays and the ticks to the next payment', () => {
    // C3's fund sells short while longs pay: it is paid the funding.
    const view = run('C3', CRYPTO_SOLUTIONS.C3![0]!);
    expect(fundingShown(view)).toBe(true);
    expect(view.day!.split.funding).toBeGreaterThan(10_000);
    expect(view.coin!.payments.every((p) => p.usd > 0)).toBe(true);
    const at = fundingAt(view, 36);
    expect(at.left).toBe(23);
    expect(at.who).toBe('longs pay shorts');
    expect(at.pct).toBe(`${(view.coin!.funding[36]! / 10_000).toFixed(2)}%`);
    expect(fundingAt(view, 59).left).toBe(0);
    expect(fundingAt(view, 60).left).toBe(59);
    // A spot bot pays and is paid nothing: no funding readout on coin level 1, and none on a stock level.
    expect(fundingShown(starter('C1'))).toBe(false);
    expect(fundingShown(starter('L3'))).toBe(false);
  });
});

describe('waves of forced closes', () => {
  it('finds each wave in the run, one way each, a pause making two', () => {
    // C5: forced selling in two legs with a pause between them, and a second wave later.
    expect(wavesOf(starter('C5')).map((w) => [w.start, w.end, w.side])).toEqual([
      [150, 169, -1],
      [176, 195, -1],
      [340, 363, -1],
    ]);
    // C4: a sudden rise that closes shorts: forced buying.
    expect(wavesOf(starter('C4')).map((w) => [w.start, w.end, w.side])).toEqual([[250, 273, 1]]);
    expect(waveName({ start: 0, end: 1, side: -1 })).toBe('Forced selling');
    expect(waveName({ start: 0, end: 1, side: 1 })).toBe('Forced buying');
    // No wave on coin level 1, nor on a stock level.
    expect(wavesOf(starter('C1'))).toEqual([]);
    expect(wavesOf(starter('L3'))).toEqual([]);
  });

  it('says what the practice days promise beside what funding and waves paid', () => {
    expect(practiceWords(starter('L3'))).toBeNull();
    expect(practiceWords(starter('C1'))).toBeNull();
    expect(practiceWords(run('C3', CRYPTO_SOLUTIONS.C3![0]!))!.long).toBe(
      'On practice days the funding rate follows the day’s script. A real market makes no such promise.',
    );
    expect(practiceWords(starter('C5'))!.long).toBe(
      'On practice days the funding rate follows the day’s script and a wave of forced closes gives back about half its move. A real market makes no such promise.',
    );
  });
});

describe('room before a forced close', () => {
  it('records each bot’s room per tick, and it runs out at a forced close', () => {
    // C2's starter buys every fall at 20× on isolated margin, and is closed by force on the shown day.
    const view = starter('C2');
    const room = view.coin!.room;
    expect(room.length).toBe(view.bots.length);
    expect(room[0]!.length).toBe(view.ticks);
    const closes = view.fills.filter((f) => f.kind === FillKind.LIQUIDATE && f.taker === view.bots[0]!.unit);
    expect(closes.length).toBe(view.day!.liquidations);
    expect(closes.length).toBeGreaterThan(0);
    for (const f of closes) {
      // The tick before: under half a percent left. Once closed, there is nothing to close.
      expect(room[0]![f.i - 1]!, `tick ${f.i}`).toBeLessThan(50);
      expect(room[0]![f.i]!).toBe(10_000);
    }
    // While flat, nothing can be closed by force; while holding, there is room to read.
    view.pos[view.bots[0]!.unit]!.forEach((p, t) => {
      if (p === 0) expect(room[0]![t]).toBe(10_000);
    });
    expect(room[0]!.some((v) => v > 0 && v < 10_000)).toBe(true);
  });

  it('gives a spot bot no room to read: it is never closed by force', () => {
    const view = starter('C1');
    expect(view.coin!.room[0]!.every((v) => v === 10_000)).toBe(true);
    // A stock level's run has no coin view at all.
    expect(starter('L3').coin).toBeUndefined();
  });
});

describe('the results of a coin level', () => {
  it('gives the third star’s verdict with no forced close on the hidden days', () => {
    for (const id of ['C2', 'C5']) {
      const lv = LEVEL_BY_ID.get(id)!;
      const third = lv.stars[2]!;
      expect(third.kind).toBe('hiddenNoForcedClose');
      for (const [entry, earns] of [
        [starterLoadout(lv), false],
        [CRYPTO_SOLUTIONS[id]![0]!, true],
      ] as const) {
        const shown = run(id, entry);
        const got = stars(id, entry, shown.metrics);
        const verdict = hiddenVerdict(third, got.days, lv);
        // The verdict agrees with the star itself.
        expect(verdict.ok, `${id} ${earns}`).toBe(got.stars[2]!.earned);
        expect(verdict.ok, `${id} ${earns}`).toBe(earns);
        expect(verdict.text).toMatch(
          /^A profit on \d+ of 10 days, and (no forced close|\d+ forced closes?)\. /,
        );
      }
    }
  });

  it('names a coin level as one of its own campaign, and the last has no next', () => {
    const c3 = LEVEL_BY_ID.get('C3')!;
    expect(levelName(c3)).toBe('Crypto level 3');
    expect(nextLevel(c3)?.id).toBe('C4');
    expect(nextLevel(LEVEL_BY_ID.get('C6')!)).toBeUndefined();
    expect(nextLevel(LEVEL_BY_ID.get('L10')!)).toBeUndefined();
  });
});
