import { describe, expect, it } from 'vitest';
import { FillKind, hex32, Match, results, STREET } from '../src/index.ts';
import { MILLION, mixedMatch, spySeries } from './fixtures.ts';
import { GOLDEN_ENGINE_HASH } from './golden.ts';

function checkInvariants(m: Match): void {
  // Shares and cash are conserved across units and pseudo-participants.
  let shares = 0;
  let cash = 0;
  for (const u of m.units) {
    shares += u.pos;
    cash += u.cash;
  }
  for (const p of m.pseudo.values()) {
    shares += p.pos;
    cash += p.cash;
  }
  expect(shares).toBe(0);
  expect(cash).toBe(m.units.reduce((s, u) => s + u.capital, 0));
  for (const u of m.units) {
    // The P&L split adds up exactly.
    const pnl = m.equity(u) - u.capital;
    expect(pnl).toBe(u.spread + u.swept + u.take + u.weather - u.fees + u.rebates - u.closeFees);
    // Position caps hold.
    expect(Math.abs(u.pos)).toBeLessThanOrEqual(u.maxPos);
  }
  for (const pit of m.pits) {
    // The book is never crossed, never through the Street, and sorted.
    if (pit.bids.length && pit.asks.length) expect(pit.bids[0]!.px).toBeLessThan(pit.asks[0]!.px);
    for (let k = 1; k < pit.bids.length; k++)
      expect(pit.bids[k - 1]!.px).toBeGreaterThanOrEqual(pit.bids[k]!.px);
    for (let k = 1; k < pit.asks.length; k++)
      expect(pit.asks[k - 1]!.px).toBeLessThanOrEqual(pit.asks[k]!.px);
    for (const o of pit.bids) expect(o.px).toBeLessThan(pit.askStreet.best);
    for (const o of pit.asks) expect(o.px).toBeGreaterThan(pit.bidStreet.best);
    // Per-unit order limits.
    const perUnit = new Map<string, number>();
    for (const o of [...pit.bids, ...pit.asks]) {
      const k = `${o.unit}:${o.side}`;
      perUnit.set(k, (perUnit.get(k) ?? 0) + 1);
      expect(o.qty).toBeGreaterThan(0);
    }
    for (const n of perUnit.values()) expect(n).toBeLessThanOrEqual(m.params.rules.maxOrdersPerSide);
  }
  for (const f of m.tickFills) {
    expect(f.qty).toBeGreaterThan(0);
    if (f.taker === -1) {
      // Retail never pays worse than R ± maxSlip half-spreads (better prices are fine).
      const pit = m.pits[f.pit]!;
      expect(f.side * (f.px - f.r)).toBeLessThanOrEqual(m.params.retail.maxSlipHalves * pit.half);
    }
    if (f.kind === FillKind.TAKE && f.maker >= 0 && f.taker >= 0) {
      expect(m.units[f.maker]!.fund).not.toBe(m.units[f.taker]!.fund);
    }
  }
}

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
