import { describe, expect, it } from 'vitest';
import { analyzeGame, exploitability, payoffVsColumns, solveZeroSum } from '../src/nash.ts';
import { randNormal, rng32 } from '../src/stats.ts';

const RPS = [
  [0, -1, 1],
  [1, 0, -1],
  [-1, 1, 0],
];

/** A random antisymmetric matrix (a symmetric zero-sum game). */
function randomGame(n: number, seed: number): number[][] {
  const r = rng32(seed);
  const A = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const v = randNormal(r) * 100;
      A[i]![j] = v;
      A[j]![i] = -v;
    }
  }
  return A;
}

describe('zero-sum simplex', () => {
  it('solves rock-paper-scissors to the uniform mixture', () => {
    const s = solveZeroSum(RPS);
    for (const p of s.x) expect(p).toBeCloseTo(1 / 3, 9);
    for (const p of s.y) expect(p).toBeCloseTo(1 / 3, 9);
    expect(s.value).toBeCloseTo(0, 9);
    expect(exploitability(RPS, s.x, s.value)).toBeLessThan(1e-9);
  });

  it('plays a strictly dominant strategy purely', () => {
    // Strategy 0 beats everything; 1 beats 2.
    const A = [
      [0, 2, 5],
      [-2, 0, 1],
      [-5, -1, 0],
    ];
    const s = solveZeroSum(A);
    expect(s.x[0]).toBeCloseTo(1, 9);
    expect(s.x[1]).toBeCloseTo(0, 9);
    expect(s.x[2]).toBeCloseTo(0, 9);
    expect(s.value).toBeCloseTo(0, 9);
    const meta = analyzeGame(['a', 'b', 'c'], A);
    expect(meta.strictlyDominant).toEqual(['a']);
    expect(meta.condorcet).toBe('a');
    expect(meta.support.map((x) => x.id)).toEqual(['a']);
    expect(meta.cycles).toBe(0);
  });

  it('finds the value of a non-symmetric game', () => {
    // Row mixes 3/7 : 4/7, column 2/7 : 5/7; value 1/7.
    const A = [
      [3, -1],
      [-2, 1],
    ];
    const s = solveZeroSum(A);
    expect(s.value).toBeCloseTo(1 / 7, 9);
    expect(s.x[0]).toBeCloseTo(3 / 7, 9);
    expect(s.y[0]).toBeCloseTo(2 / 7, 9);
    for (const v of payoffVsColumns(A, s.x)) expect(v).toBeGreaterThanOrEqual(s.value - 1e-9);
  });

  it('is unexploitable on random symmetric games up to n = 64', () => {
    for (const [n, seed] of [
      [5, 1],
      [12, 2],
      [33, 3],
      [64, 4],
    ] as const) {
      const A = randomGame(n, seed);
      const s = solveZeroSum(A);
      expect(s.value).toBeCloseTo(0, 6);
      expect(s.x.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
      for (const p of s.x) expect(p).toBeGreaterThanOrEqual(0);
      expect(exploitability(A, s.x, 0)).toBeLessThan(1e-6);
    }
  });

  it('reports support, entropy and the rock-paper-scissors cycle', () => {
    const meta = analyzeGame(['rock', 'paper', 'scissors'], RPS);
    expect(meta.support).toHaveLength(3);
    expect(meta.entropyBits).toBeCloseTo(Math.log2(3), 9);
    expect(meta.cycles).toBe(1);
    expect(meta.strictlyDominant).toEqual([]);
    expect(meta.weaklyDominant).toEqual([]);
    expect(meta.condorcet).toBeNull();
    expect(meta.exploitabilityRel).toBeLessThan(1e-9);
  });

  it('flags a weakly dominant strategy', () => {
    // a ties b against c but beats b head-to-head.
    const A = [
      [0, 1, 1],
      [-1, 0, 1],
      [-1, -1, 0],
    ];
    const meta = analyzeGame(['a', 'b', 'c'], A);
    expect([...meta.strictlyDominant, ...meta.weaklyDominant]).toEqual(['a']);
  });
});
