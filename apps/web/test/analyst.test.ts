/**
 * The analyst toolset: every sentence must follow from the measured numbers.
 * Uses real profiles from the same compute functions the worker runs.
 */
import { evaluateStars, LEVEL_BY_ID } from '@tb/content';
import { act, playbook, s, when } from '@tb/playbook';
import { describe, expect, it } from 'vitest';
import {
  entriesPerDay,
  forecastStar,
  hasStop,
  type Measured,
  paired,
  restsOrders,
  runTools,
} from '../src/analyst/tools.ts';
import { profile } from '../src/sim/compute.ts';
import type { DayStats } from '../src/sim/types.ts';

const L1 = LEVEL_BY_ID.get('L1')!;
const L3 = LEVEL_BY_ID.get('L3')!;

/** Stop placed after the entry: it closes, then the bot buys straight back in. */
const CHURN = playbook('churn', 'Stop and rebuy', 'scalper', [
  when(s('position'), '==', '0', [act('take', { side: 'buy', size: '25' })]),
  when(s('upnl'), '<', '-20', [act('close', { pct: '100' })]),
]);

/** The campaign's known L1 solution: stop first, buy once near the open, small size. */
const SOLVED = playbook('l1-sized', 'Sized with a stop', 'scalper', [
  when(s('upnl'), '<', '-15', [act('close', { pct: '100' })]),
  when(s('position'), '==', '0', [when(s('clock'), '<', '3', [act('take', { side: 'buy', size: '4' })])]),
]);

/** A ticket that can never pass: position is never above 1000%. */
const DEAD = playbook('dead', 'Dead branch', 'scalper', [
  when(s('position'), '>', '1000', [act('close', { pct: '100' })]),
  when(s('position'), '==', '0', [act('take', { side: 'buy', size: '25' })]),
]);

function day(scoreUsd: number, variant: number): DayStats {
  return {
    variant,
    scoreUsd,
    pnlUsd: scoreUsd,
    botPnlUsd: [scoreUsd],
    split: {
      spread: 0,
      swept: 0,
      take: 0,
      weather: scoreUsd,
      fees: 0,
      carry: 0,
      desk: 0,
      funding: 0,
      risk: 0,
      penalty: 0,
    },
    fills: 1,
    passivePct: 0,
    maxAbsPos: 100,
    sniped: 0,
    losingSnipes: 0,
    pickedBy: {},
    liquidations: 0,
    signals: 0,
    rightCalls: 0,
    wrongCalls: 0,
    falseAlarms: 0,
  };
}

describe('paired comparison', () => {
  it('pairs day by day and matches the A/B suite’s interval formula', () => {
    const a: Measured = { variants: [1, 2, 3, 4], days: [10, 20, 30, 40].map((x, k) => day(x, k + 1)) };
    const b: Measured = { variants: [1, 2, 3, 4], days: [0, 30, 10, 20].map((x, k) => day(x, k + 1)) };
    const p = paired(a, b)!;
    expect(p.diffs).toEqual([10, -10, 20, 20]);
    expect(p.mean).toBe(10);
    expect(p.wins).toBe(3);
    expect(p.losses).toBe(1);
    const sd = Math.sqrt(((0 ** 2 + 20 ** 2 + 10 ** 2 + 10 ** 2) as number) / 3);
    expect(p.ci).toBeCloseTo((3.182 * sd) / 2, 6);
  });

  it('refuses to pair measurements of different days', () => {
    const a: Measured = { variants: [1, 2], days: [day(1, 1), day(2, 2)] };
    const b: Measured = { variants: [3, 4], days: [day(1, 3), day(2, 4)] };
    expect(paired(a, b)).toBeNull();
  });
});

describe('playbook readers', () => {
  it('finds stops, resting orders and churn', () => {
    expect(hasStop(L1.starter)).toBe(false);
    expect(hasStop(CHURN)).toBe(true);
    expect(hasStop(SOLVED)).toBe(true);
    expect(restsOrders(L1.starter)).toBe(false);
    expect(restsOrders(L3.starter)).toBe(true);
    expect(entriesPerDay(CHURN, profile('L1', CHURN))).toBeGreaterThan(3);
    expect(entriesPerDay(SOLVED, profile('L1', SOLVED))).toBeLessThanOrEqual(1);
  });
});

describe('the tools on real profiles', () => {
  it('reads the L1 starter honestly: luck-driven, a deep worst day, nothing to compare yet', () => {
    const p = profile('L1', L1.starter);
    const r = Object.fromEntries(
      runTools({ level: L1, pb: L1.starter, draft: p, base: p, baseName: 'the starter bot' }).map((x) => [
        x.id,
        x,
      ]),
    );
    expect(r.impact!.status).toBe('idle');
    expect(r.sources!.status).toBe('fix');
    expect(r.sources!.headline).toMatch(/luck/);
    expect(r.worst!.status).toBe('fix');
    expect(r.worst!.try).toMatch(/Add a stop/);
    expect(r.pickoffs!.status).toBe('idle');
  });

  it('calls out the stop-and-rebuy trap and shows the edit made things worse', () => {
    const draft = profile('L1', CHURN);
    const base = profile('L1', L1.starter);
    const r = Object.fromEntries(
      runTools({ level: L1, pb: CHURN, draft, base, baseName: 'the starter bot' }).map((x) => [x.id, x]),
    );
    const p = paired(draft, base)!;
    expect(r.impact!.status).toBe(p.mean + p.ci < 0 ? 'fix' : p.mean - p.ci > 0 ? 'good' : 'note');
    expect(r.worst!.try).toMatch(/buys straight back in/);
  });

  it('flags a ticket that never fires', () => {
    const p = profile('L1', DEAD);
    const t = runTools({ level: L1, pb: DEAD, draft: p, base: null, baseName: '' }, ['tickets'])[0]!;
    expect(t.status).toBe('fix');
    expect(t.headline).toMatch(/never/);
    if (t.chart?.kind !== 'tickets') throw new Error('expected a tickets chart');
    expect(t.chart.rows.filter((x) => x.dead).map((x) => x.label)).toEqual([
      expect.stringMatching(/Position > 1000/),
      expect.stringMatching(/Close 100%/),
    ]);
  });

  it('forecasts the shown-day stars exactly as the star check scores them', () => {
    for (const pb of [L1.starter, SOLVED, CHURN]) {
      const p = profile('L1', pb);
      const real = evaluateStars(L1, pb, p.shownMetrics);
      L1.stars.forEach((def, k) => {
        if (/^hidden/.test(def.kind)) return;
        expect(forecastStar(def, L1, pb, p).status, `${pb.id} star ${k + 1}`).toBe(
          real[k]!.earned ? 'good' : 'fix',
        );
      });
    }
  });

  it('every reading has a name, a question and a sentence', () => {
    const p = profile('L3', L3.starter);
    for (const r of runTools({ level: L3, pb: L3.starter, draft: p, base: null, baseName: '' })) {
      expect(r.name.length).toBeGreaterThan(2);
      expect(r.question).toMatch(/\?$/);
      expect(r.headline.length).toBeGreaterThan(10);
      expect(r.headline).not.toMatch(/NaN|undefined|Infinity/);
      expect(r.about.length).toBeGreaterThan(20);
    }
  });
});
