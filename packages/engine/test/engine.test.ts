import { describe, expect, it } from 'vitest';
import { hex32, Match, results, STREET } from '../src/index.ts';
import { MILLION, mixedMatch, spySeries } from './fixtures.ts';
import { GOLDEN_ENGINE_HASH } from './golden.ts';
import { checkInvariants } from './invariants.ts';

describe('match engine', () => {
  it('holds every invariant on every tick of a busy session', () => {
    const m = mixedMatch(11, 600);
    while (m.step()) checkInvariants(m);
    for (const u of m.units) expect(u.pos).toBe(0); // flattened at the end
  });

  it('is deterministic and resumes exactly from a snapshot', () => {
    const a = mixedMatch(5, 400).run();
    const b = mixedMatch(5, 400).run();
    expect(b.hash).toBe(a.hash);

    const c = mixedMatch(5, 400);
    for (let k = 0; k < 137; k++) c.step();
    const snap = c.snapshot();
    const d = mixedMatch(5, 400);
    d.restore(snap);
    d.run();
    expect(d.hash).toBe(a.hash);
    expect(mixedMatch(6, 400).run().hash).not.toBe(a.hash);
  });

  it('pays nothing to a unit that never trades', () => {
    const m = mixedMatch(3, 300).run();
    const idleFund = results(m).find((f) => f.name === 'idle')!;
    expect(idleFund.pnl).toBe(0);
    expect(idleFund.score).toBe(0);
  });

  it('makes the lazy maker the sniper’s prey', () => {
    let larrySwept = 0;
    let quinnTake = 0;
    for (const seed of [1, 2, 3, 4]) {
      const m = mixedMatch(seed, 720).run();
      const r = results(m);
      larrySwept += r.find((f) => f.name === 'larry')!.split.swept;
      quinnTake += r.find((f) => f.name === 'quinn')!.split.take;
    }
    expect(larrySwept).toBeLessThan(0);
    expect(quinnTake).toBeGreaterThan(0);
  });

  it('lets an attentive maker earn spread from retail', () => {
    let spread = 0;
    for (const seed of [1, 2, 3]) {
      const r = results(mixedMatch(seed, 720).run());
      spread += r.find((f) => f.name === 'smart')!.split.spread;
    }
    expect(spread).toBeGreaterThan(0);
  });

  it('routes retail to the Street when no player quotes', () => {
    const m = new Match({
      seed: 1,
      series: spySeries(1, 50),
      pits: [{ symbol: 'SPY' }],
      funds: [
        {
          name: 'idle',
          units: [
            { name: 'idle', cls: 'scalper', pit: 0, capital: MILLION, controller: { decide: () => {} } },
          ],
        },
      ],
      record: true,
    }).run();
    expect(m.rec!.fills.length).toBeGreaterThan(0);
    expect(m.rec!.fills.every((f) => f.maker === STREET)).toBe(true);
  });

  it('pins a golden hash for the reference session', () => {
    const m = mixedMatch(42, 720).run();
    expect(hex32(m.hash)).toBe(GOLDEN_ENGINE_HASH);
  });
});
