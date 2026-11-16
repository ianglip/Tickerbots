import { describe, expect, it } from 'vitest';
import { betterWay, formatMetric, METRICS, type MetricId, measure, meets } from '../src/academy/metrics.ts';
import type { DayStats } from '../src/sim/types.ts';

function day(pnl: number, weather: number, extra: Partial<DayStats> = {}): DayStats {
  return {
    variant: 0,
    scoreUsd: pnl - 10,
    pnlUsd: pnl,
    botPnlUsd: [pnl],
    split: {
      spread: 50,
      swept: -20,
      take: pnl - weather - 30,
      weather,
      fees: 0,
      carry: 0,
      desk: 0,
      funding: 0,
      risk: -10,
      penalty: 0,
    },
    fills: 12,
    passivePct: 40,
    maxAbsPos: 300,
    sniped: 2,
    losingSnipes: 0,
    pickedBy: {},
    liquidations: 0,
    signals: 0,
    rightCalls: 0,
    wrongCalls: 0,
    falseAlarms: 0,
    ...extra,
  };
}

describe('academy metrics', () => {
  it('summarises hidden days: averages, tails, consistency and luck share', () => {
    const m = measure([day(100, 80), day(-50, -60), day(250, 240), day(-100, -90)]);
    expect(m.mean).toBe(50);
    expect(m.score).toBe(40);
    expect(m.worst).toBe(-100);
    expect(m.best).toBe(250);
    expect(m.winRate).toBe(50);
    expect(m.sd).toBeCloseTo(158.11, 1);
    expect(m.sharpe).toBeCloseTo(50 / 158.11, 3);
    expect(m.spread).toBe(50);
    expect(m.risk).toBe(-10);
    expect(m.fills).toBe(12);
    expect(m.inventory).toBe(300);
    // Weather moves almost one for one with P&L here: luck explains nearly all of the swing.
    expect(m.luck).toBeGreaterThan(90);
    expect(m.luck).toBeLessThanOrEqual(100);
  });

  it('is calm about empty or flat days', () => {
    const empty = measure([]);
    expect(empty.mean).toBe(0);
    expect(empty.sharpe).toBe(0);
    const flat = measure([day(0, 0), day(0, 0)]);
    expect(flat.sd).toBe(0);
    expect(flat.luck).toBe(0);
  });

  it('compares and formats in the player’s units', () => {
    expect(meets('>=', -1_400, -1_500)).toBe(true);
    expect(meets('<=', 4, 3)).toBe(false);
    expect(formatMetric('worst', -1_240.4)).toBe('−$1,240');
    expect(formatMetric('passive', 61.6)).toBe('62%');
    expect(formatMetric('inventory', 480)).toBe('480 sh');
    expect(formatMetric('sharpe', 0.714)).toBe('0.71');
    expect(formatMetric('sniped', 3.42)).toBe('3.4');
    expect(formatMetric('falseAlarms', 0.25)).toBe('0.3');
    expect(formatMetric('forced', 4)).toBe('4');
    expect(formatMetric('carry', -24.4)).toBe('−$24');
    expect(formatMetric('teamDays', 91.67)).toBe('92%');
  });

  it('counts what a fund adds: the desk’s calls and bill, borrowing, forced closes and each bot', () => {
    const split = day(0, 0).split;
    const days = [
      day(900, 0, {
        botPnlUsd: [1_000, -100],
        rightCalls: 5,
        wrongCalls: 1,
        falseAlarms: 3,
        liquidations: 2,
        split: { ...split, carry: -30, desk: -40 },
      }),
      day(700, 0, {
        botPnlUsd: [500, 200],
        rightCalls: 6,
        wrongCalls: 0,
        falseAlarms: 0,
        liquidations: 1,
        split: { ...split, carry: -10, desk: -20 },
      }),
    ];
    const m = measure(days);
    expect(m.rightCalls).toBe(5.5);
    expect(m.wrongCalls).toBe(0.5);
    expect(m.falseAlarms).toBe(1.5);
    expect(m.deskBill).toBe(-30);
    expect(m.carry).toBe(-20);
    // Forced closes are a total over the days, so one in twelve days still reads as 1.
    expect(m.forced).toBe(3);
    expect(m.bot1).toBe(750);
    expect(m.bot2).toBe(50);
    // Only the second day had every bot in profit.
    expect(m.teamDays).toBe(50);
    // A lone bot is its fund: the first bot's day is the fund's, and there is no second bot.
    const solo = measure([day(100, 80), day(-50, -60)]);
    expect(solo.bot1).toBe(solo.mean);
    expect(solo.bot2).toBe(0);
    expect(solo.teamDays).toBe(50);
  });

  it('knows which way each metric should move', () => {
    expect(betterWay('falseAlarms')).toBe('down');
    expect(betterWay('forced')).toBe('down');
    expect(betterWay('rightCalls')).toBe('up');
    expect(betterWay('bot2')).toBe('up');
    // Costs are negative numbers, so less of one is a move up.
    expect(betterWay('carry')).toBe('up');
    expect(betterWay('deskBill')).toBe('up');
    expect(betterWay('weather')).toBeNull();
    for (const id of Object.keys(METRICS)) expect(METRICS[id as MetricId].about.length).toBeGreaterThan(10);
  });
});
