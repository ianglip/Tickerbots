/**
 * What a lab measures: numbers over the hidden days of one profile, each with a
 * plain-English meaning. Money is whole dollars per day unless the unit says
 * otherwise. The labs on news, trade types and teams add what a fund has that a
 * lone bot does not: the news desk's calls and its bill, what borrowing cost,
 * forced closes, funding on a perpetual, and each bot's own result.
 */
import type { DayStats } from '../sim/types.ts';

export type MetricId =
  | 'mean'
  | 'score'
  | 'worst'
  | 'best'
  | 'winRate'
  | 'sd'
  | 'sharpe'
  | 'spread'
  | 'swept'
  | 'take'
  | 'weather'
  | 'fees'
  | 'risk'
  | 'fills'
  | 'passive'
  | 'inventory'
  | 'sniped'
  | 'losingSnipes'
  | 'luck'
  | 'rightCalls'
  | 'wrongCalls'
  | 'falseAlarms'
  | 'deskBill'
  | 'carry'
  | 'forced'
  | 'funding'
  | 'bot1'
  | 'bot2'
  | 'teamDays';

/** `count` is an average per day, shown to one decimal; `total` is a whole number over all the days. */
export type MetricUnit = 'usd' | 'pct' | 'count' | 'shares' | 'ratio' | 'total';

export interface MetricDef {
  label: string;
  unit: MetricUnit;
  /** One line: what the number means. */
  about: string;
  /** Which way is better, for colouring changes; omitted when it depends on the lesson. */
  better?: 'up' | 'down';
}

const UP: Partial<Record<MetricId, true>> = {
  mean: true,
  score: true,
  worst: true,
  best: true,
  winRate: true,
  sharpe: true,
  spread: true,
  swept: true,
  take: true,
  fees: true,
  risk: true,
  passive: true,
  rightCalls: true,
  deskBill: true,
  carry: true,
  funding: true,
  bot1: true,
  bot2: true,
  teamDays: true,
};
const DOWN: Partial<Record<MetricId, true>> = {
  sd: true,
  inventory: true,
  sniped: true,
  losingSnipes: true,
  luck: true,
  wrongCalls: true,
  falseAlarms: true,
  forced: true,
};

/** Which way a metric should move, or null when either can be right. */
export function betterWay(id: MetricId): 'up' | 'down' | null {
  return UP[id] ? 'up' : DOWN[id] ? 'down' : null;
}

export const METRICS: Record<MetricId, MetricDef> = {
  mean: {
    label: 'Average day',
    unit: 'usd',
    about: 'Mean P&L per hidden day: what the bot makes on a typical day.',
  },
  score: {
    label: 'Average score',
    unit: 'usd',
    about: 'Mean of P&L minus the risk charge: the number the game ranks you by.',
  },
  worst: {
    label: 'Worst day',
    unit: 'usd',
    about: 'The single worst hidden day: the tail that ends careers.',
  },
  best: { label: 'Best day', unit: 'usd', about: 'The single best hidden day.' },
  winRate: { label: 'Winning days', unit: 'pct', about: 'Share of hidden days that finished in profit.' },
  sd: {
    label: 'Day-to-day swing',
    unit: 'usd',
    about: 'Standard deviation of daily P&L: how much one day differs from the next.',
  },
  sharpe: {
    label: 'Consistency',
    unit: 'ratio',
    about: 'Average day divided by the day-to-day swing (a daily Sharpe ratio). Above 0.5 is steady.',
  },
  spread: {
    label: 'Spread earned',
    unit: 'usd',
    about: 'Paid to you by traders who crossed your resting orders.',
  },
  swept: {
    label: 'Picked off',
    unit: 'usd',
    about: 'Lost when stale orders were hit after the real price moved past them.',
  },
  take: {
    label: 'Taking',
    unit: 'usd',
    about: 'Result of the trades your bot took: crossing the spread costs, sniping pays.',
  },
  weather: {
    label: 'Market moves',
    unit: 'usd',
    about: 'Inventory times the real price change: direction you did not choose, mostly luck.',
  },
  fees: {
    label: 'Fees',
    unit: 'usd',
    about: 'Taker fees and the closing fee, minus rebates for resting orders.',
  },
  risk: {
    label: 'Risk charge',
    unit: 'usd',
    about: 'The charge for carrying inventory through volatility: (exposure × σ)² per tick.',
  },
  fills: { label: 'Fills a day', unit: 'count', about: 'Trades your bot made per day, taking or resting.' },
  passive: {
    label: 'Passive fills',
    unit: 'pct',
    about: 'Share of your fills that came from resting orders others hit.',
  },
  inventory: {
    label: 'Peak inventory',
    unit: 'shares',
    about: 'Largest position held on a typical day, either way.',
  },
  sniped: {
    label: 'Times sniped',
    unit: 'count',
    about: 'Times a day a rival or the arbitrage hit your stale quote.',
  },
  losingSnipes: {
    label: 'Losing snipes',
    unit: 'count',
    about: 'Snipes you took that lost money after fees, per day.',
  },
  luck: {
    label: 'Luck share',
    unit: 'pct',
    about: 'Share of the day-to-day swing explained by market moves you did not choose.',
  },
  rightCalls: {
    label: 'Right calls',
    unit: 'count',
    about: 'Signals a day that pointed the way the price then went.',
  },
  wrongCalls: {
    label: 'Wrong calls',
    unit: 'count',
    about: 'Signals a day that pointed the wrong way: the model was fooled.',
  },
  falseAlarms: {
    label: 'False alarms',
    unit: 'count',
    about: 'Signals a day about news that moved nothing. The bot trades each one and pays for it.',
  },
  deskBill: {
    label: 'Desk bill',
    unit: 'usd',
    about: 'What the news desk’s models charged to read the day’s items. Items a filter drops cost nothing.',
  },
  carry: {
    label: 'Borrowing',
    unit: 'usd',
    about:
      'Carrying cost: the fee for borrowed shares while short, and interest on borrowed money while long.',
  },
  forced: {
    label: 'Forced closes',
    unit: 'total',
    about: 'Times the exchange closed a losing position by force, counted over all the hidden days.',
  },
  funding: {
    label: 'Funding',
    unit: 'usd',
    about: 'What the fund was paid in funding a day, less what it paid.',
  },
  bot1: {
    label: 'First bot’s day',
    unit: 'usd',
    about: 'Mean P&L per hidden day of the fund’s first bot.',
  },
  bot2: {
    label: 'Second bot’s day',
    unit: 'usd',
    about: 'Mean P&L per hidden day of the fund’s second bot.',
  },
  teamDays: {
    label: 'Days every bot wins',
    unit: 'pct',
    about: 'Share of hidden days on which every bot in the fund finished in profit.',
  },
};

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

function variance(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = avg(xs);
  return xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1);
}

/** Every metric over a set of hidden days. */
export function measure(days: readonly DayStats[]): Record<MetricId, number> {
  const pnl = days.map((d) => d.pnlUsd);
  const sd = Math.sqrt(variance(pnl));
  const vp = variance(pnl);
  return {
    mean: avg(pnl),
    score: avg(days.map((d) => d.scoreUsd)),
    worst: pnl.length ? Math.min(...pnl) : 0,
    best: pnl.length ? Math.max(...pnl) : 0,
    winRate: days.length ? (100 * pnl.filter((p) => p > 0).length) / days.length : 0,
    sd,
    sharpe: sd > 0 ? avg(pnl) / sd : 0,
    spread: avg(days.map((d) => d.split.spread)),
    swept: avg(days.map((d) => d.split.swept)),
    take: avg(days.map((d) => d.split.take)),
    weather: avg(days.map((d) => d.split.weather)),
    fees: avg(days.map((d) => d.split.fees)),
    risk: avg(days.map((d) => d.split.risk)),
    fills: avg(days.map((d) => d.fills)),
    passive: avg(days.map((d) => d.passivePct)),
    inventory: avg(days.map((d) => d.maxAbsPos)),
    sniped: avg(days.map((d) => d.sniped)),
    losingSnipes: avg(days.map((d) => d.losingSnipes)),
    luck: vp > 0 ? Math.min(100, (100 * variance(days.map((d) => d.split.weather))) / vp) : 0,
    rightCalls: avg(days.map((d) => d.rightCalls)),
    wrongCalls: avg(days.map((d) => d.wrongCalls)),
    falseAlarms: avg(days.map((d) => d.falseAlarms)),
    deskBill: avg(days.map((d) => d.split.desk)),
    carry: avg(days.map((d) => d.split.carry)),
    forced: days.reduce((a, d) => a + d.liquidations, 0),
    funding: avg(days.map((d) => d.split.funding)),
    bot1: avg(days.map((d) => d.botPnlUsd[0] ?? 0)),
    bot2: avg(days.map((d) => d.botPnlUsd[1] ?? 0)),
    teamDays: days.length
      ? (100 * days.filter((d) => d.botPnlUsd.every((v) => v > 0)).length) / days.length
      : 0,
  };
}

export function meets(op: '>=' | '<=', value: number, target: number): boolean {
  return op === '>=' ? value >= target : value <= target;
}

/** A metric value in the player's units: "−$1,240", "62%", "3.4", "480 sh", "0.71", "2". */
export function formatMetric(id: MetricId, v: number): string {
  const unit = METRICS[id].unit;
  if (unit === 'usd') {
    const r = Math.round(v);
    return `${r < 0 ? '−' : ''}$${Math.abs(r).toLocaleString('en-US')}`;
  }
  if (unit === 'pct') return `${Math.round(v)}%`;
  if (unit === 'shares') return `${Math.round(v).toLocaleString('en-US')} sh`;
  if (unit === 'ratio') return v.toFixed(2);
  if (unit === 'total') return Math.round(v).toLocaleString('en-US');
  return v < 10 ? v.toFixed(1) : Math.round(v).toLocaleString('en-US');
}
