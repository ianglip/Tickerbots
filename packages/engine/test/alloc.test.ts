import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { waterfill } from '../src/index.ts';

describe('waterfill', () => {
  it('allocates min(supply, demand), never more than asked, max-min fair', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 10_000 }), { minLength: 1, maxLength: 12 }),
        fc.integer({ min: 0, max: 50_000 }),
        fc.integer(),
        (reqs, supply, seed) => {
          const keys = reqs.map((_, i) => (seed * 31 + i * 7919) >>> 0);
          const a = waterfill(reqs, supply, keys);
          const total = a.reduce((s, x) => s + x, 0);
          const demand = reqs.reduce((s, x) => s + x, 0);
          expect(total).toBe(Math.min(supply, demand));
          a.forEach((x, i) => {
            expect(x).toBeGreaterThanOrEqual(0);
            expect(x).toBeLessThanOrEqual(reqs[i]!);
          });
          // Max-min fairness: anyone left short got at least as much as anyone else, minus 1 for remainders.
          const maxGiven = Math.max(...a);
          a.forEach((x, i) => {
            if (x < reqs[i]!) expect(x).toBeGreaterThanOrEqual(maxGiven - 1);
          });
        },
      ),
      { numRuns: 3_000 },
    );
  });

  it('oversizing buys nothing: a huge request gets the same as a fair one', () => {
    const a = waterfill([50, 1_000_000], 150, [1, 2]);
    expect(a).toEqual([50, 100]);
    const b = waterfill([300, 1_000_000], 150, [1, 2]);
    expect(b).toEqual([75, 75]);
  });
});
