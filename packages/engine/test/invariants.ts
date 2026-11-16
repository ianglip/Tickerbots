/** The properties every match must hold on every tick. */
import { expect } from 'vitest';
import { FillKind, type Match } from '../src/index.ts';

export function checkInvariants(m: Match): void {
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
    expect(pnl).toBe(
      u.spread +
        u.swept +
        u.take +
        u.weather -
        u.fees +
        u.rebates -
        u.closeFees -
        u.carry -
        u.desk +
        u.funding,
    );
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
