/**
 * The pit on a coin level: prices and sizes said as a coin's, funding paid and received, the room a
 * perpetual has before a forced close, and the waves of forced closes. A stock level's pit is unchanged.
 */
import { LEVEL_BY_ID, starterLoadout } from '@tb/content';
import { describe, expect, it } from 'vitest';
import type { TermKey } from '../src/analyst/glossary.ts';
import { coinOfRun, heldText, px, termCard } from '../src/arena/panels.tsx';
import { run } from '../src/sim/compute.ts';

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
