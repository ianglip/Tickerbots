import { hex32, Match, results, synthSeries } from '@tb/engine';
import { describe, expect, it } from 'vitest';
import { buildLanes, cardScore, FORMAT_BY_ID, LEVEL_BY_ID, runSeed } from '../src/index.ts';

const series = (seed: number) =>
  synthSeries({
    seed,
    ticks: 240,
    symbols: [{ symbol: 'SPY', price: 6_000_000, volumePerTick: 15_000, sigmaPpm: 300 }],
  });

describe('house contests', () => {
  const cup = FORMAT_BY_ID.get('maker-cup')!;
  const maker = LEVEL_BY_ID.get('L3')!.starter;
  const other = LEVEL_BY_ID.get('L2')!.starter;

  it('the Maker Cup is a house contest and Pit Fight is not', () => {
    expect(cup.contest).toBe('house');
    expect(cup.card!.rounds).toBeGreaterThan(1);
    expect(cup.card!.runs).toBeGreaterThan(1);
    expect(FORMAT_BY_ID.get('pit-fight')!.contest).toBe('field');
    expect(() => buildLanes(FORMAT_BY_ID.get('pit-fight')!, series(1), 'SPY', [], { seed: 1 })).toThrow();
  });

  it('gives every entry its own lanes, one per run, on common random numbers', () => {
    const entries = [
      { name: 'A', playbooks: [maker] },
      { name: 'B', playbooks: [other] },
    ];
    const lanes = buildLanes(cup, series(3), 'SPY', entries, { seed: 77, jitterSeed: 77, record: true });
    expect(lanes).toHaveLength(2);
    expect(lanes[0]).toHaveLength(cup.card!.runs);
    for (let r = 0; r < cup.card!.runs; r++) {
      const [a, b] = [lanes[0]![r]!, lanes[1]![r]!];
      // One player fund per lane, then the whole house.
      expect(a.funds.map((f) => f.name)).toEqual(['A', ...cup.rivals.map((_, k) => b.funds[k + 1]!.name)]);
      expect(a.seed).toBe(b.seed);
      expect(a.record).toBe(r === 0);
    }
    expect(lanes[0]![0]!.seed).toBe(77);
    expect(new Set(lanes[0]!.map((c) => c.seed)).size).toBe(cup.card!.runs);
  });

  it('identical bots score identically in their own lanes, and the house is jittered per run', () => {
    const entries = [
      { name: 'A', playbooks: [maker] },
      { name: 'B', playbooks: [maker] },
    ];
    const lanes = buildLanes(cup, series(5), 'SPY', entries, { seed: 9 });
    const play = (cfg: (typeof lanes)[0][0]) => new Match(cfg).run();
    const a0 = play(lanes[0]![0]!);
    const b0 = play(lanes[1]![0]!);
    expect(hex32(a0.hash)).toBe(hex32(b0.hash));
    const a1 = play(lanes[0]![1]!);
    expect(hex32(a1.hash)).not.toBe(hex32(a0.hash));
    expect(results(a0)[0]!.name).toBe('A');
  });

  it('scores a card as the sum over rounds of each round’s mean run', () => {
    expect(cardScore([[10, 20], [-5, -5, -5], []])).toBe(10);
    expect(runSeed(123, 0)).toBe(123);
    expect(runSeed(123, 1)).not.toBe(runSeed(123, 2));
    expect(runSeed(123, 1)).toBe(runSeed(123, 1));
  });
});
