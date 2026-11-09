import { describe, expect, it } from 'vitest';
import { format, poolFor } from '../src/entrants.ts';
import { analyzeGame } from '../src/nash.ts';
import { closePool } from '../src/pool.ts';
import { SyntheticSource } from '../src/series.ts';
import { runTournament } from '../src/tournament.ts';

describe('tournament smoke test', () => {
  it('runs 2 entrants over 2 windows of 120 ticks into an antisymmetric payoff', async () => {
    const windows = await new SyntheticSource(3).windows(2, 120);
    const opts = {
      format: format('maker-cup'),
      pool: ['maya', 'idle'],
      windows,
      seeds: 2,
      field: false,
      params: {},
      workers: 0,
      quiet: true,
    };
    const t = await runTournament(opts);
    expect(t.matches).toBe(4);
    expect(t.payoff[0]![1]).toBe(-t.payoff[1]![0]!);
    expect(t.payoff[0]![0]).toBe(0);
    expect(Number.isFinite(t.payoff[0]![1])).toBe(true);
    // Idle never trades. In the Maker Cup it still pays the full quoting-obligation
    // penalty (70 points short x $200), so sitting out is never free.
    expect(t.score[1]).toBe(-14_000);
    expect(t.payoff[0]![1]).toBeCloseTo(t.score[0]! - t.score[1]!, 9);
    const meta = analyzeGame(t.pool, t.payoff, t.se, t.winRate);
    expect(meta.support.length).toBeGreaterThanOrEqual(1);
    // Deterministic: the same specs give the same numbers.
    const again = await runTournament(opts);
    expect(again.payoff).toEqual(t.payoff);
  });

  it('gives the same results in worker threads as inline', async () => {
    const windows = await new SyntheticSource(4).windows(2, 120);
    const fmt = format('pit-fight');
    const base = {
      format: fmt,
      pool: poolFor(fmt, ['quinn', 'larry', 'smart']),
      windows,
      seeds: 1,
      field: true,
      params: { 'street.kSigmaQ16': 49_152 },
      quiet: true,
    };
    try {
      const inline = await runTournament({ ...base, workers: 0 });
      const pooled = await runTournament({ ...base, workers: 2 });
      expect(pooled.payoff).toEqual(inline.payoff);
      expect(pooled.winRate).toEqual(inline.winRate);
    } finally {
      await closePool();
    }
  });
});
