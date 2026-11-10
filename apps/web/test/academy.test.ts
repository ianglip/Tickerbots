/**
 * The Academy curriculum must stay teachable. Every lesson's bot is a valid playbook
 * of its level's class at every knob setting, the start setting fails the
 * understanding run, a known setting inside the passing band passes it, and each
 * knob moves the metric the lab plots. A balance change that breaks a lesson fails
 * here before it reaches a player.
 */
import { LEVEL_BY_ID } from '@tb/content';
import { validate } from '@tb/playbook';
import { describe, expect, it } from 'vitest';
import { CHAPTERS, LESSONS } from '../src/academy/lessons.ts';
import { METRICS, measure, meets } from '../src/academy/metrics.ts';
import { LAB_DAYS, LAB_FIRST, type Lesson, type LessonParam } from '../src/academy/types.ts';
import { profile } from '../src/sim/compute.ts';

/** A setting inside each lesson's passing band on the lab's hidden days. */
const SOLUTIONS: Record<string, Record<string, number>> = {
  a01: { size: 4 },
  a02: { every: 4, size: 4 },
  a03: { stop: 35 },
  a04: { size: 7, stop: 35 },
  a05: { off: 5 },
  a06: { width: 2 },
  a07: { size: 10 },
  a08: { skew: 120 },
  a09: { edge: 20 },
  a10: { wait: 40 },
  a11: { move: 16, dir: -1 },
  a12: { skew: 120, size: 6 },
  a13: { wide: 55 },
};

type Setting = Record<string, number>;

/** Every value a knob can take, stepped the way a slider steps: min + k × step. */
function values(q: LessonParam): number[] {
  const n = Math.round((q.max - q.min) / q.step);
  return Array.from({ length: n + 1 }, (_, k) => q.min + k * q.step);
}

function grid(l: Lesson): Setting[] {
  return l.params.reduce<Setting[]>(
    (acc, q) => acc.flatMap((p) => values(q).map((v) => ({ ...p, [q.id]: v }))),
    [{}],
  );
}

const startOf = (l: Lesson): Setting => Object.fromEntries(l.params.map((q) => [q.id, q.start]));

const onGrid = (q: LessonParam, v: number) =>
  v >= q.min && v <= q.max && Math.abs((v - q.min) / q.step - Math.round((v - q.min) / q.step)) < 1e-9;

function lab(l: Lesson, p: Setting) {
  return measure(profile(l.levelId, l.bot(p), LAB_DAYS, LAB_FIRST).days);
}

describe('academy curriculum', () => {
  it('is well formed: ids, chapters, levels, knobs, metrics, goals and text', () => {
    expect(new Set(LESSONS.map((l) => l.id)).size).toBe(LESSONS.length);
    expect(CHAPTERS.map((c) => c.n)).toEqual(CHAPTERS.map((_, k) => k + 1));
    expect(LESSONS.map((l) => l.chapter)).toEqual(LESSONS.map((l) => l.chapter).sort((a, b) => a - b));
    expect(Object.keys(SOLUTIONS).sort()).toEqual(LESSONS.map((l) => l.id).sort());
    for (const l of LESSONS) {
      const at = l.id;
      expect(
        CHAPTERS.some((c) => c.n === l.chapter),
        at,
      ).toBe(true);
      expect(LEVEL_BY_ID.has(l.levelId), at).toBe(true);
      expect(l.params.length, at).toBeGreaterThanOrEqual(1);
      expect(l.params.length, at).toBeLessThanOrEqual(2);
      expect(new Set(l.params.map((q) => q.id)).size, at).toBe(l.params.length);
      for (const q of l.params) {
        expect(q.step, `${at}.${q.id}`).toBeGreaterThan(0);
        expect(onGrid(q, q.start), `${at}.${q.id} start`).toBe(true);
        expect(onGrid(q, q.max), `${at}.${q.id} max`).toBe(true);
        expect(q.hint.length, `${at}.${q.id} hint`).toBeGreaterThan(0);
        expect(onGrid(q, SOLUTIONS[l.id]![q.id]!), `${at}.${q.id} solution`).toBe(true);
      }
      expect(l.metrics.length, at).toBeGreaterThan(0);
      for (const id of [...l.metrics, ...l.goals.map((g) => g.metric)])
        expect(METRICS[id], `${at} ${id}`).toBeDefined();
      expect(l.goals.length, at).toBeGreaterThan(0);
      for (const t of l.tiers) {
        expect(t.paragraphs.length, `${at} ${t.title}`).toBeGreaterThanOrEqual(2);
        expect(t.paragraphs.length, `${at} ${t.title}`).toBeLessThanOrEqual(4);
      }
      expect(l.explore, at).toBeGreaterThanOrEqual(1);
      expect(l.explore, at).toBeLessThanOrEqual(grid(l).length);
      if (l.predict) {
        expect(l.predict.answer, at).toBeGreaterThanOrEqual(0);
        expect(l.predict.answer, at).toBeLessThan(l.predict.options.length);
      }
    }
  });

  for (const l of LESSONS) {
    describe(`${l.id} ${l.title}`, () => {
      it("builds a valid playbook of the level's class at every knob setting", () => {
        const cls = LEVEL_BY_ID.get(l.levelId)!.cls;
        for (const p of grid(l)) {
          const pb = l.bot(p);
          expect(validate(pb), JSON.stringify(p)).toEqual([]);
          expect(pb.cls).toBe(cls);
        }
      });

      it('starts on a setting that fails at least one goal', () => {
        const m = lab(l, startOf(l));
        const failed = l.goals.filter((g) => !meets(g.op, m[g.metric], g.value));
        expect(failed.length).toBeGreaterThan(0);
      });

      it('passes every goal at a known setting', () => {
        const m = lab(l, SOLUTIONS[l.id]!);
        for (const g of l.goals)
          expect(meets(g.op, m[g.metric], g.value), `${g.label}: ${m[g.metric]}`).toBe(true);
      });

      it('moves the plotted metric with every knob', () => {
        const first = l.metrics[0]!;
        for (const q of l.params) {
          const lo = lab(l, { ...startOf(l), [q.id]: q.min })[first];
          const hi = lab(l, { ...startOf(l), [q.id]: q.max })[first];
          expect(lo, `${q.id}: ${first} at min and max`).not.toBe(hi);
        }
      });
    });
  }
});
