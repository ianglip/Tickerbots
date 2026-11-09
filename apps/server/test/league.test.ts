import { LEVEL_BY_ID, levelSeries } from '@tb/content';
import { emptyColumns, hex32, Match } from '@tb/engine';
import { describe, expect, it } from 'vitest';
import { LiveLeague, liveConfig } from '../src/live/league.ts';
import { barAt, type FrameSource, type SealedFrame } from '../src/live/source.ts';

/** Delivers every frame synchronously: the live path without the wall clock. */
class Immediate implements FrameSource {
  readonly kind = 'replay' as const;
  readonly date: string;
  readonly symbols: string[];
  readonly sessionTicks: number;
  private readonly frames: SealedFrame[];
  constructor(series: ReturnType<typeof levelSeries>) {
    this.date = series.date;
    this.symbols = series.symbols;
    this.sessionTicks = series.ticks;
    this.frames = Array.from({ length: series.ticks }, (_, k) => ({
      k,
      bars: series.symbols.map((_, s) => barAt(series, s, k)),
    }));
  }
  start(onFrame: (f: SealedFrame) => void, onEnd: () => void): void {
    for (const f of this.frames) onFrame(f);
    onEnd();
  }
  stop(): void {}
}

describe('live league', () => {
  const lv = LEVEL_BY_ID.get('L3')!;
  const series = levelSeries(lv, 0);

  it('hashes identically to an offline re-simulation, and replays from its own record', () => {
    const league = new LiveLeague(new Immediate(series), 'MSFT', lv.starter, 'maker');
    let closed = false;
    league.start(() => {
      closed = true;
    });
    expect(closed).toBe(true);
    expect(league.deltas).toHaveLength(series.ticks);

    const offline = new Match({ ...liveConfig(series.date, 'MSFT', lv.starter, 'maker'), series }).run();
    expect(league.hash()).toBe(hex32(offline.hash));

    // Rebuild the session from the recorded frames alone.
    const rec = league.record();
    const cols = rec.meta.sessionTicks;
    const rebuilt = { ...series, cols: series.symbols.map(() => emptyColumns(cols)) };
    for (const f of rec.frames) {
      f.bars.forEach((b, s) => {
        const c = rebuilt.cols[s]!;
        for (const key of ['r', 'o', 'h', 'l', 'c', 'vwap', 'v', 'n', 'vs', 'bid', 'ask', 'flags'] as const) {
          c[key][f.k] = b[key];
        }
      });
    }
    const replay = new Match({
      ...liveConfig(series.date, 'MSFT', lv.starter, 'maker'),
      series: rebuilt,
    }).run();
    expect(hex32(replay.hash)).toBe(rec.hash);
  });

  it('broadcasts one delta per tick with the player trace', () => {
    const league = new LiveLeague(new Immediate(series), 'MSFT', lv.starter, 'maker');
    const ticks: number[] = [];
    league.subscribe((m) => {
      const msg = m as { type: string; d?: { i: number } };
      if (msg.type === 'tick') ticks.push(msg.d!.i);
    });
    league.start();
    expect(ticks).toEqual(Array.from({ length: series.ticks }, (_, k) => k));
    expect(league.deltas.some((d) => d.trace !== null)).toBe(true);
  });
});
