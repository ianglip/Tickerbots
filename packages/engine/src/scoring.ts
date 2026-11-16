/** Session results: fund scores, the P&L split, rank points and obligations. */
import { mulDiv } from './det/fixed.ts';
import type { FundState, Match, UnitState } from './engine.ts';

export interface PnlSplit {
  spread: number;
  swept: number;
  take: number;
  weather: number;
  fees: number;
  rebates: number;
  closeFees: number;
  /** Borrow fees on shorts and interest on borrowed money. */
  carry: number;
  /** The news desk's bill. */
  desk: number;
  /** Funding on perpetual contracts: what was received, less what was paid. */
  funding: number;
}

export interface UnitResult extends PnlSplit {
  id: number;
  name: string;
  pnl: number;
  /** Times the unit's account force-closed it. */
  liquidations: number;
  passiveQty: number;
  takenQty: number;
  fills: number;
  /** Maker quoting obligation met on this share of ticks (bps); -1 for non-makers. */
  obligationBps: number;
}

export interface FundResult {
  id: number;
  name: string;
  npc: boolean;
  pnl: number;
  risk: number;
  /** Quoting-obligation penalty (units), when the format enforces one. */
  penalty: number;
  score: number;
  rank: number;
  points: number;
  split: PnlSplit;
  units: UnitResult[];
}

export const RANK_POINTS = [10, 6, 4, 3, 2, 1] as const;

function unitResult(m: Match, u: UnitState): UnitResult {
  return {
    id: u.id,
    name: u.name,
    pnl: m.equity(u) - u.capital,
    spread: u.spread,
    swept: u.swept,
    take: u.take,
    weather: u.weather,
    fees: u.fees,
    rebates: u.rebates,
    closeFees: u.closeFees,
    carry: u.carry,
    desk: u.desk,
    funding: u.funding,
    liquidations: u.liqs,
    passiveQty: u.passiveQty,
    takenQty: u.takenQty,
    fills: u.fillCount,
    obligationBps: u.cls === 'maker' ? (u.activeTicks ? mulDiv(u.obligTicks, 10_000, u.activeTicks) : 0) : -1,
  };
}

function sumSplit(units: UnitResult[]): PnlSplit {
  const s: PnlSplit = {
    spread: 0,
    swept: 0,
    take: 0,
    weather: 0,
    fees: 0,
    rebates: 0,
    closeFees: 0,
    carry: 0,
    desk: 0,
    funding: 0,
  };
  for (const u of units) {
    s.spread += u.spread;
    s.swept += u.swept;
    s.take += u.take;
    s.weather += u.weather;
    s.fees += u.fees;
    s.rebates += u.rebates;
    s.closeFees += u.closeFees;
    s.carry += u.carry;
    s.desk += u.desk;
    s.funding += u.funding;
  }
  return s;
}

/** Points a maker fell short of the quoting obligation, times the format's penalty per point. */
function obligationPenalty(m: Match, units: UnitResult[]): number {
  const rules = m.params.rules;
  if (rules.obligationPenaltyPerPt <= 0) return 0;
  let p = 0;
  for (const u of units) {
    if (u.obligationBps < 0) continue;
    const shortBps = Math.max(0, rules.obligationBps - u.obligationBps);
    p += mulDiv(shortBps, rules.obligationPenaltyPerPt, 100);
  }
  return p;
}

/** Score = P&L marked at R (net of fees) − risk charge − obligation penalty. Ranks ties by fund order. */
export function results(m: Match): FundResult[] {
  const out = m.funds.map((f: FundState) => {
    const units = f.units.map((id) => unitResult(m, m.units[id]!));
    const pnl = units.reduce((s, u) => s + u.pnl, 0);
    const penalty = obligationPenalty(m, units);
    return {
      id: f.id,
      name: f.name,
      npc: f.npc,
      pnl,
      risk: f.risk,
      penalty,
      score: pnl - f.risk - penalty,
      rank: 0,
      points: 0,
      split: sumSplit(units),
      units,
    };
  });
  const order = out.slice().sort((a, b) => b.score - a.score || a.id - b.id);
  order.forEach((r, k) => {
    r.rank = k + 1;
    r.points = RANK_POINTS[k] ?? 0;
  });
  return out;
}
