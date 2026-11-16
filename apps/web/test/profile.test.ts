/**
 * The impact view's data layer, through the same functions the simulation worker
 * exposes: profiles over hidden days, per-day stats and the star evaluation.
 */
import { evaluateStars, LEVEL_BY_ID, LEVELS, runLevel } from '@tb/content';
import { act, compile, type Playbook, playbook, s, when } from '@tb/playbook';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addUsage,
  clearProfiles,
  dayStats,
  emptyUsage,
  measureDay,
  profile,
  run,
  STREET_SWEEP,
  stars,
  usageShares,
} from '../src/sim/compute.ts';
import type { DayStats } from '../src/sim/types.ts';

const level = (id: string) => LEVEL_BY_ID.get(id)!;
const range = (from: number, n: number) => Array.from({ length: n }, (_, k) => from + k);

const SNIPER = playbook('l4-snipe', 'Snipe, exit at the Street', 'scalper', [
  when(s('edge', { side: -1 }), '>', '1', [
    act('take', { side: 'buy', size: '30', vs: 'real', limit: '-1' }),
  ]),
  when(s('edge', { side: 1 }), '>', '1', [
    act('take', { side: 'sell', size: '30', vs: 'real', limit: '-1' }),
  ]),
  when(s('position'), '!=', '0', [act('close', { pct: '100', mode: 'street' })]),
]);

/** Every check of one measured day that does not depend on the playbook. */
function checkDay(d: DayStats): void {
  const x = d.split;
  // Running-total rounding makes both identities exact in whole dollars.
  const pnl = x.spread + x.swept + x.take + x.weather + x.fees + x.carry + x.desk + x.funding;
  expect(pnl, `pnl, day ${d.variant}`).toBe(d.pnlUsd);
  expect(pnl + x.risk + x.penalty, `score, day ${d.variant}`).toBe(d.scoreUsd);
  expect(d.botPnlUsd.length).toBeGreaterThan(0);
  expect(x.carry).toBeLessThanOrEqual(0);
  expect(x.desk).toBeLessThanOrEqual(0);
  expect(x.swept).toBeLessThanOrEqual(0);
  expect(x.risk).toBeLessThanOrEqual(0);
  expect(x.penalty).toBeLessThanOrEqual(0);
  // Pick-offs are the stale fills behind `sniped`, and part of what `swept` lost.
  const picked = Object.values(d.pickedBy);
  expect(picked.length > 0).toBe(d.sniped > 0);
  for (const v of picked) expect(v).toBeGreaterThanOrEqual(0);
  expect(picked.reduce((a, v) => a + v, 0)).toBeLessThanOrEqual(-x.swept + picked.length * 0.5 + 1);
}

describe('profile', () => {
  beforeEach(() => clearProfiles());

  it('is deterministic, and a cache hit returns the same data', () => {
    const pb = level('L3').starter;
    const a = profile('L3', pb);
    expect(profile('L3', pb)).toBe(a);
    expect(profile('L3', structuredClone(pb))).toBe(a);
    clearProfiles();
    const b = profile('L3', structuredClone(pb));
    expect(b).not.toBe(a);
    expect({ ...b, ms: 0 }).toEqual({ ...a, ms: 0 });
  });

  it('measures days 101–120 by default, the days the A/B suite uses', () => {
    const pb = level('L2').starter;
    const p = profile('L2', pb);
    expect(p.variants).toEqual(range(101, 20));
    expect(p.days.map((d) => d.variant)).toEqual(p.variants);
    const q = profile('L2', pb, 3, 7);
    expect(q.variants).toEqual([7, 8, 9]);
    expect(q.key).not.toBe(p.key);
  });

  it('keeps 24 profiles and forgets the least recently used', () => {
    const pb = level('L2').starter;
    const first = profile('L2', pb, 1, 1);
    const second = profile('L2', pb, 1, 2);
    for (let k = 3; k <= 24; k++) profile('L2', pb, 1, k);
    expect(profile('L2', pb, 1, 1)).toBe(first); // a hit, and now the most recently used
    profile('L2', pb, 1, 25); // the 25th evicts the least recently used: day 2's
    expect(profile('L2', pb, 1, 1)).toBe(first);
    expect(profile('L2', pb, 1, 2)).not.toBe(second);
  });

  for (const lv of LEVELS) {
    it(`${lv.id}: the split adds up and usage shares are consistent`, () => {
      const p = profile(lv.id, lv.starter);
      for (const d of [...p.days, p.shown]) checkDay(d);
      expect(p.decisions).toBeGreaterThan(0);
      const ids = compile(lv.starter).ids;
      expect(Object.keys(p.usage)).toEqual(ids);
      for (const u of Object.values(p.usage)) {
        expect(u.reached).toBeGreaterThanOrEqual(0);
        expect(u.reached).toBeLessThanOrEqual(1);
        expect(u.passed).toBeGreaterThanOrEqual(0);
        expect(u.ran).toBeGreaterThanOrEqual(0);
        expect(u.ran).toBeLessThanOrEqual(u.passed);
        expect(u.passed).toBeLessThanOrEqual(u.reached);
      }
      expect(p.usage[lv.starter.root]).toEqual({ reached: 1, passed: 1, ran: 0 });
    });
  }

  it('names who picked you off: rivals by fund, the arbitrage as the Street sweep', () => {
    const p = profile('L5', level('L5').starter);
    const who = new Set(p.days.flatMap((d) => Object.keys(d.pickedBy)));
    expect(who.has('Quick Quinn')).toBe(true);
    expect(who.has(STREET_SWEEP)).toBe(true);
  });

  it('keeps the shown window apart, with the exact metrics evaluateStars uses', () => {
    const lv = level('L4');
    const p = profile('L4', SNIPER, 3);
    expect(p.shown.variant).toBe(0);
    expect(p.shownMetrics).toEqual(runLevel(lv, SNIPER, 0).metrics);
    expect(p.shown).toEqual(dayStats(lv, SNIPER, 0));
    expect(p.variants).not.toContain(0);
    // Usage and decisions cover the hidden days only.
    const c = compile(SNIPER);
    const sum = emptyUsage(c.ids.length);
    for (const v of p.variants) addUsage(sum, measureDay(lv, SNIPER, v).usage);
    expect(p.decisions).toBe(sum.decisions);
    expect(p.usage).toEqual(usageShares(c.ids, sum));
  });

  it('marks a ticket that can never be reached', () => {
    const pb = playbook('dead', 'Dead tickets', 'maker', [
      when(s('position'), '>', '150', [act('cancel')], { note: 'never: position is capped at 100%' }),
      act('quote', { width: '1', skew: '0', size: '20' }),
      act('hold'),
      act('cancel'), // never: hold always runs
    ]);
    const u = profile('L3', pb).usage;
    expect(u.n1).toEqual({ reached: 1, passed: 0, ran: 0 });
    expect(u.n2).toEqual({ reached: 0, passed: 0, ran: 0 });
    expect(u.n3!.reached).toBe(1);
    expect(u.n3!.ran).toBeGreaterThan(0);
    expect(u.n4!.ran).toBe(u.n4!.reached);
    expect(u.n3!.ran + u.n4!.ran).toBeCloseTo(1, 12);
    expect(u.n5).toEqual({ reached: 0, passed: 0, ran: 0 });
  });
});

describe('run', () => {
  it('carries the shown day, measured on the same run', () => {
    const lv = level('L5');
    const view = run('L5', lv.starter);
    expect(view.metrics).toEqual(runLevel(lv, lv.starter, 0).metrics);
    expect(view.day).toEqual(dayStats(lv, lv.starter, 0));
    checkDay(view.day!);
  });
});

describe('stars', () => {
  const cases: [string, Playbook][] = [
    ['L1', level('L1').starter],
    ['L3', level('L3').starter],
    ['L4', SNIPER],
  ];
  for (const [id, pb] of cases) {
    it(`${id} ${pb.name}: same stars as evaluateStars, and returns the hidden days`, () => {
      const lv = level(id);
      const shown = runLevel(lv, pb).metrics;
      const r = stars(id, pb, shown);
      expect(r.stars).toEqual(evaluateStars(lv, pb, shown));
      expect(r.days.map((d) => d.variant)).toEqual(range(1, lv.hiddenWindows));
      r.days.forEach((d, k) => {
        expect(d.pnlUsd).toBe(runLevel(lv, pb, k + 1).metrics.pnlUsd || 0); // DayStats drops a −0
        checkDay(d);
      });
    });
  }

  it('refuses hidden metrics for the wrong number of days', () => {
    const lv = level('L1');
    const shown = runLevel(lv, lv.starter).metrics;
    expect(() => evaluateStars(lv, lv.starter, shown, [shown])).toThrow(/hidden windows/);
  });
});
