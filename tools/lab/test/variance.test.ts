import { describe, expect, it } from 'vitest';
import { rankScores } from '../src/sessions.ts';
import { randNormal, rng32 } from '../src/stats.ts';
import {
  anova3,
  cardScores,
  fieldShare,
  fieldShareCard,
  iccCard,
  iccWithSeeds,
  skillShare,
  topVsMedian,
} from '../src/variance.ts';

/** y[i][j][k] = α_i + β_j + γ_k + (αβ)_ij + (βγ)_jk + ε with the given standard deviations. */
function synth(
  dims: [number, number, number],
  sd: { a: number; b: number; c: number; ab: number; bc: number; e: number },
  seed: number,
): number[][][] {
  const [A, B, C] = dims;
  const r = rng32(seed);
  const draw = (n: number, s: number) => Array.from({ length: n }, () => randNormal(r) * s);
  const a = draw(A, sd.a);
  const b = draw(B, sd.b);
  const c = draw(C, sd.c);
  const ab = Array.from({ length: A }, () => draw(B, sd.ab));
  const bc = Array.from({ length: B }, () => draw(C, sd.bc));
  return Array.from({ length: A }, (_, i) =>
    Array.from({ length: B }, (_, j) =>
      Array.from(
        { length: C },
        (_, k) => 50 + a[i]! + b[j]! + c[k]! + ab[i]![j]! + bc[j]![k]! + randNormal(r) * sd.e,
      ),
    ),
  );
}

describe('crossed three-way ANOVA', () => {
  const sd = { a: 3, b: 5, c: 0, ab: 2, bc: 1.5, e: 1 };
  const y = synth([60, 40, 5], sd, 42);
  const an = anova3(y);

  it('recovers known variance components', () => {
    expect(an.var.a).toBeGreaterThan(9 * 0.7);
    expect(an.var.a).toBeLessThan(9 * 1.3);
    expect(an.var.b).toBeGreaterThan(25 * 0.65);
    expect(an.var.b).toBeLessThan(25 * 1.35);
    expect(an.var.ab).toBeGreaterThan(4 * 0.9);
    expect(an.var.ab).toBeLessThan(4 * 1.1);
    expect(an.var.bc).toBeGreaterThan(2.25 * 0.8);
    expect(an.var.bc).toBeLessThan(2.25 * 1.2);
    expect(an.var.abc).toBeGreaterThan(0.95);
    expect(an.var.abc).toBeLessThan(1.05);
    // No seed main effect and no strategy×seed interaction were planted.
    expect(an.var.c).toBeLessThan(0.3);
    expect(an.var.ac).toBeLessThan(0.05);
    expect(an.grandMean).toBeGreaterThan(45);
  });

  it('turns components into skill and field shares', () => {
    // Within-session ICC: 9 / (9 + 4 + 0 + 1) ≈ 0.64; over everything: 9 / (9 + 25 + 4 + 2.25 + 1) ≈ 0.22.
    const s = skillShare(an);
    expect(s.icc).toBeGreaterThan(0.56);
    expect(s.icc).toBeLessThan(0.72);
    expect(s.iccTotal).toBeGreaterThan(0.16);
    expect(s.iccTotal).toBeLessThan(0.29);
    const f = fieldShare(an);
    expect(f.share).toBeCloseTo((an.var.a + an.var.ab + an.var.ac + an.var.abc) / an.total, 12);
  });

  it('projects a house-contest card: more rounds tame strategy×window, more runs the residual', () => {
    // 9 / (9 + 4/4 + 0 + 1/16) ≈ 0.89 for a 4 × 4 card, vs ≈ 0.64 for one session.
    expect(iccCard(an, 1, 1)).toBeCloseTo(skillShare(an).icc, 12);
    expect(iccCard(an, 1, 8)).toBeCloseTo(iccWithSeeds(an, 8), 12);
    expect(iccCard(an, 4, 4)).toBeGreaterThan(0.84);
    expect(iccCard(an, 4, 4)).toBeLessThan(0.93);
    expect(iccCard(an, 4, 4)).toBeGreaterThan(iccCard(an, 2, 4));
    // One window, one seed: the card share is the session share.
    expect(fieldShareCard(an, 1, 1)).toBeCloseTo(fieldShare(an).share, 12);
    // Averaging windows strips the big window main effect, so the "field" (here a) share grows.
    expect(fieldShareCard(an, 4, 4)).toBeGreaterThan(fieldShare(an).share);
  });

  it('builds card scores: rounds of windows, each the mean of a group of seeds', () => {
    const y = [
      [
        [1, 3, 10, 10],
        [2, 4, 0, 0],
        [5, 5, 5, 5],
      ],
    ];
    // Two rounds per card (one card, the third window left over), two runs per round.
    expect(cardScores(y, 2, 2)).toEqual([[[2 + 3, 10 + 0]]]);
    expect(() => cardScores(y, 4, 2)).toThrow();
  });

  it('has no strategy effect when strategies are interchangeable', () => {
    const z = synth([20, 30, 4], { a: 0, b: 5, c: 1, ab: 0, bc: 2, e: 1 }, 7);
    expect(skillShare(anova3(z)).icc).toBeLessThan(0.05);
  });

  it('ranks within sessions, sharing ties', () => {
    const r = rankScores([[[3]], [[1]], [[3]], [[0]]]);
    expect(r.map((p) => p[0]![0])).toEqual([3.5, 2, 3.5, 1]);
  });
});

describe('top vs median bootstrap', () => {
  const y = synth([9, 24, 3], { a: 2, b: 4, c: 0, ab: 2, bc: 1, e: 2 }, 3);
  const ids = y.map((_, i) => `s${i}`);

  it('is deterministic for a fixed seed', () => {
    const a = topVsMedian(ids, y, { reps: 500, seed: 11 });
    const b = topVsMedian(ids, y, { reps: 500, seed: 11 });
    expect(b).toEqual(a);
    const c = topVsMedian(ids, y, { reps: 500, seed: 12 });
    expect(c.winRate).toBe(a.winRate); // the point estimate does not depend on the seed
    expect(c.top).toBe(a.top);
  });

  it('gives coherent probabilities', () => {
    const t = topVsMedian(ids, y, { reps: 1_000, seed: 5 });
    expect(t.sessions).toBe(72);
    expect(t.winRate).toBeGreaterThan(0.5);
    expect(t.ci[0]).toBeLessThanOrEqual(t.winRate);
    expect(t.ci[1]).toBeGreaterThanOrEqual(t.winRate);
    // A better-than-even single-session edge compounds in a best-of-5.
    expect(t.bestOf5).toBeGreaterThan(t.winRate - 0.05);
    expect(t.bestOf5).toBeLessThanOrEqual(1);
  });
});
