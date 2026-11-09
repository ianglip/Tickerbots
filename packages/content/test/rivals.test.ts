import { Match, results, synthSeries } from '@tb/engine';
import { validate } from '@tb/playbook';
import { describe, expect, it } from 'vitest';
import { buildMatch, FORMAT_BY_ID, jitter, RIVALS } from '../src/index.ts';

const series = (seed: number) =>
  synthSeries({
    seed,
    ticks: 720,
    symbols: [{ symbol: 'SPY', price: 6_000_000, volumePerTick: 15_000, sigmaPpm: 300 }],
  });

describe('rivals', () => {
  it('are valid playbooks, and stay valid after jitter', () => {
    for (const r of RIVALS) {
      expect(validate(r.playbook), r.id).toEqual([]);
      for (const seed of [1, 2, 3]) expect(validate(jitter(r.playbook, seed)), `${r.id}/${seed}`).toEqual([]);
    }
  });

  it('jitter is deterministic and changes magnitudes only', () => {
    const larry = RIVALS.find((r) => r.id === 'larry')!.playbook;
    expect(jitter(larry, 5)).toEqual(jitter(larry, 5));
    expect(JSON.stringify(jitter(larry, 5))).not.toBe(JSON.stringify(jitter(larry, 6)));
    expect(Object.keys(jitter(larry, 5).nodes)).toEqual(Object.keys(larry.nodes));
  });

  it('play their tells in a Pit Fight: Quinn feeds on Larry', () => {
    const fmt = FORMAT_BY_ID.get('pit-fight')!;
    let larrySwept = 0;
    let quinnEdgeOnLarry = 0;
    for (const seed of [1, 2, 3, 4, 5]) {
      const cfg = buildMatch(fmt, series(seed), 'SPY', [], { seed, jitterSeed: seed, record: true });
      const m = new Match(cfg).run();
      const unitOf = (name: string) => m.units.find((u) => m.funds[u.fund]!.name === name)!.id;
      const larry = unitOf('Lazy Larry');
      const quinn = unitOf('Quick Quinn');
      for (const f of m.rec!.fills) {
        if (f.taker === quinn && f.maker === larry) quinnEdgeOnLarry += f.side * (f.r - f.px) * f.qty;
      }
      larrySwept += results(m).find((f) => f.name === 'Lazy Larry')!.split.swept;
    }
    // Larry's stale quotes get picked off, and when Quinn takes them she trades at a better price than real.
    expect(larrySwept).toBeLessThan(0);
    expect(quinnEdgeOnLarry).toBeGreaterThan(0);
  });
});
