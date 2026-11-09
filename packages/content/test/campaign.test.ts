/**
 * Every star in every level must stay earnable. Stars accumulate across attempts,
 * so each level lists known solutions that together earn all three. A balance
 * change that breaks one of these fails here before it reaches a player.
 */
import { act, type Playbook, playbook, s, validate, when } from '@tb/playbook';
import { describe, expect, it } from 'vitest';
import { evaluateStars, LEVEL_BY_ID, LEVELS, runLevel } from '../src/index.ts';

const SOLUTIONS: Record<string, Playbook[]> = {
  L1: [
    LEVEL_BY_ID.get('L1')!.starter,
    playbook('l1-sized', 'Sized with a stop', 'scalper', [
      when(s('upnl'), '<', '-15', [act('close', { pct: '100' })]),
      when(s('position'), '==', '0', [when(s('clock'), '<', '3', [act('take', { side: 'buy', size: '4' })])]),
    ]),
  ],
  L2: [
    playbook('l2-post', 'Post both sides', 'scalper', [
      when(s('position'), '<', '10', [act('post', { side: 'buy', off: '2', size: '5' })]),
      when(s('position'), '>', '-10', [act('post', { side: 'sell', off: '2', size: '5' })]),
    ]),
  ],
  L3: [
    playbook('l3-skew', 'Skewed quotes', 'maker', [act('quote', { width: '1.5', skew: '200', size: '4' })]),
  ],
  L4: [
    playbook('l4-snipe', 'Snipe, exit at the Street', 'scalper', [
      when(s('edge', { side: -1 }), '>', '1', [
        act('take', { side: 'buy', size: '30', vs: 'real', limit: '-1' }),
      ]),
      when(s('edge', { side: 1 }), '>', '1', [
        act('take', { side: 'sell', size: '30', vs: 'real', limit: '-1' }),
      ]),
      when(s('position'), '!=', '0', [act('close', { pct: '100', mode: 'street' })]),
    ]),
  ],
  L5: [
    playbook('l5-wide', 'Wide and skewed', 'maker', [act('quote', { width: '2.5', skew: '100', size: '6' })]),
    playbook('l5-safe', 'Out of reach', 'maker', [act('quote', { width: '3', skew: '100', size: '6' })]),
  ],
};

describe('campaign', () => {
  for (const lv of LEVELS) {
    it(`${lv.id} ${lv.title}: every star is earnable, and the starter does not earn them all`, () => {
      const earned = [false, false, false];
      for (const pb of SOLUTIONS[lv.id]!) {
        expect(validate(pb, { tier: lv.tier, budget: lv.budget }), pb.id).toEqual([]);
        const stars = evaluateStars(lv, pb, runLevel(lv, pb).metrics);
        stars.forEach((st, k) => {
          earned[k] ||= st.earned;
        });
      }
      expect(earned).toEqual([true, true, true]);
      const starter = evaluateStars(lv, lv.starter, runLevel(lv, lv.starter).metrics);
      expect(starter.every((st) => st.earned)).toBe(false);
    });
  }
});
