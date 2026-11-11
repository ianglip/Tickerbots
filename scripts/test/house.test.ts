import { readFileSync } from 'node:fs';
import { LEVELS } from '@tb/content';
import { checkFund, houseBots, lessonFund } from '@tb/ladder';
import { describe, expect, it } from 'vitest';
import { HOUSE_PATH, houseText } from '../house.ts';

describe('the house bots', () => {
  it('are the funds the lessons end with: run `npm run house` after the marks change', () => {
    expect(readFileSync(HOUSE_PATH, 'utf8')).toBe(houseText());
  });

  it('pass every arena’s own check, and there are several in each', () => {
    for (const lv of LEVELS) {
      const built = lessonFund(lv.id);
      expect(built, lv.id).not.toBeNull();
      expect(checkFund(lv, JSON.parse(JSON.stringify(built))).problems, lv.id).toEqual([]);
      const bots = houseBots(lv);
      expect(bots.length, lv.id).toBeGreaterThanOrEqual(3);
      expect(new Set(bots.map((b) => b.name)).size, lv.id).toBe(bots.length);
    }
  });
});
