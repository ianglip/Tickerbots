import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type FrameSeries, synthSeries } from '@tb/engine';
import { describe, expect, it } from 'vitest';
import { applyOverrides, parseOverrides } from '../src/overrides.ts';
import {
  ArchiveSource,
  DEFAULT_SYNTH_RANGES,
  fsArchiveReader,
  loadWindow,
  SyntheticSource,
  setArchiveReader,
} from '../src/series.ts';
import { runMatch } from '../src/sim.ts';

describe('synthetic windows', () => {
  it('vary price, volatility and volume deterministically', async () => {
    const a = await new SyntheticSource(1).windows(32, 240);
    const b = await new SyntheticSource(1).windows(32, 240);
    expect(b).toEqual(a);
    const g = DEFAULT_SYNTH_RANGES;
    const prices = new Set<number>();
    for (const w of a) {
      if (w.kind !== 'synth') throw new Error('expected synth');
      expect(w.price).toBeGreaterThanOrEqual(g.priceUsd[0] * 10_000 - 50);
      expect(w.price).toBeLessThanOrEqual(g.priceUsd[1] * 10_000 + 50);
      expect(w.sigmaPpm).toBeGreaterThanOrEqual(g.sigmaPpm[0]);
      expect(w.sigmaPpm).toBeLessThanOrEqual(g.sigmaPpm[1]);
      expect(w.volumePerTick).toBeGreaterThanOrEqual(g.sharesPerTick[0]);
      expect(w.volumePerTick).toBeLessThanOrEqual(g.sharesPerTick[1]);
      prices.add(w.price);
    }
    expect(prices.size).toBe(32);
    const s = await loadWindow(a[0]!);
    expect(s.ticks).toBe(240);
    expect(s.symbols).toEqual(['SYN']);
  });
});

describe('archive windows', () => {
  it('draw real-format frame files through @tb/marketdata', async () => {
    const root = mkdtempSync(join(tmpdir(), 'tb-lab-'));
    const spec = '@tb/marketdata';
    const md = (await import(spec)) as {
      framesPath(root: string, source: string, date: string): string;
      writeSeriesFile(path: string, s: FrameSeries): number;
    };
    try {
      for (const [k, date] of ['2026-11-02', '2026-11-03'].entries()) {
        const day = synthSeries({
          seed: k + 1,
          ticks: 600,
          date,
          symbols: [
            { symbol: 'SPY', price: 6_000_000, volumePerTick: 15_000, sigmaPpm: 250 },
            { symbol: 'NVDA', price: 1_300_000, volumePerTick: 40_000, sigmaPpm: 450 },
          ],
        });
        md.writeSeriesFile(md.framesPath(root, 'sip', date), day);
      }
      setArchiveReader(await fsArchiveReader(root));
      const ws = await new ArchiveSource({ source: 'sip', seed: 3 }).windows(4, 240);
      expect(ws).toEqual(await new ArchiveSource({ source: 'sip', seed: 3 }).windows(4, 240));
      for (const w of ws) {
        if (w.kind !== 'archive') throw new Error('expected archive');
        expect(['2026-11-02', '2026-11-03']).toContain(w.date);
        expect(['SPY', 'NVDA']).toContain(w.symbol);
        expect(w.from % 12).toBe(0);
        expect(w.from + w.ticks).toBeLessThanOrEqual(600);
        const s = await loadWindow(w);
        expect(s.symbols).toEqual([w.symbol]);
        expect(s.ticks).toBe(240);
        expect(s.tick0).toBe(w.from);
      }
      const out = await runMatch({
        window: ws[0]!,
        seed: 1,
        entrants: ['maya', 'quinn'],
        field: ['larry'],
        jitterSeed: 1,
        capitalUsd: 1_000_000,
      });
      expect(out.funds).toHaveLength(3);
      expect(out.funds.every((f) => Number.isFinite(f.score))).toBe(true);
    } finally {
      setArchiveReader(null);
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('param overrides', () => {
  it('apply to a copy of the defaults and reject unknown paths', () => {
    const o = parseOverrides(['street.kSigmaQ16=49152,retail.participationPpm=30_000']);
    const p = applyOverrides(o);
    expect(p.street.kSigmaQ16).toBe(49_152);
    expect(p.retail.participationPpm).toBe(30_000);
    expect(applyOverrides(null).street.kSigmaQ16).toBe(65_536);
    expect(() => parseOverrides(['street.nope=1'])).toThrow(/unknown param/);
    expect(() => parseOverrides(['street.kSigmaQ16=0.5'])).toThrow(/integers/);
    expect(() => applyOverrides({ 'fees.rebatePerShare': 40 })).toThrow(/rebate/);
  });
});
