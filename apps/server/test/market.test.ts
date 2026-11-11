import { mkdtempSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BarFlag, emptyColumns, type FrameSeries } from '@tb/engine';
import { framesPath, type NewsItem, writeNewsDay, writeSeriesFile } from '@tb/marketdata';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MarketDays } from '../src/live/market.ts';

const $ = (d: number) => Math.round(d * 10_000);

/**
 * A day of SPY in 5-second frames: minute 0 trades from $100 up to $101, minute 1 trades down to
 * $100.50 (with one stale frame at a wild price, which must not count), and minute 2 has no trade, only
 * quotes. The quotes are a cent wide throughout.
 */
function day(date: string, ticks: number, closeAt = 100.5): FrameSeries {
  const c = emptyColumns(ticks);
  for (let i = 0; i < ticks; i++) {
    const minute = Math.floor(i / 12);
    const px = minute === 0 ? 100 + (i / 11) * 1 : minute === 1 ? closeAt : 100.4;
    c.r[i] = $(px);
    c.bid[i] = $(px - 0.005);
    c.ask[i] = $(px + 0.005);
    if (minute >= 2) continue;
    c.o[i] = $(px);
    c.h[i] = $(px + 0.02);
    c.l[i] = $(px - 0.02);
    c.c[i] = $(px);
    c.vwap[i] = $(px);
    c.v[i] = 100;
    c.n[i] = 2;
  }
  // A stale frame: carried forward, its prices are not trades.
  c.o[13] = $(500);
  c.h[13] = $(500);
  c.flags[13] = BarFlag.STALE;
  return { date, source: 'live', tick0: 0, ticks, sessionTicks: 4680, symbols: ['SPY'], cols: [c] };
}

function news(id: string, at: string, symbols: string[], headline: string): NewsItem {
  return {
    id,
    at,
    updatedAt: at,
    symbols,
    headline,
    summary: 'x'.repeat(600),
    body: '',
    source: 'wire',
    url: 'https://example.com/a',
    tick: 0,
  };
}

let root = '';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tb-market-'));
  writeSeriesFile(framesPath(root, 'live', '2026-11-09'), day('2026-11-09', 24, 99));
  writeSeriesFile(framesPath(root, 'live', '2026-11-10'), day('2026-11-10', 36));
  writeNewsDay(root, {
    date: '2026-11-10',
    symbols: ['SPY', 'AAPL'],
    fetchedAt: '2026-11-10T22:00:00.000Z',
    items: [
      news('1', '2026-11-10T14:31:00.000Z', ['SPY'], 'Early'),
      news('2', '2026-11-10T14:40:00.000Z', ['AAPL'], 'Not about the fund'),
      news('3', '2026-11-10T15:00:00.000Z', ['SPY', 'QQQ'], 'Later'),
    ],
  });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('the recorded day', () => {
  it('sums a symbol’s day from its frames, and finds the close of the day before', () => {
    const m = new MarketDays(root, () => null);
    const { date, symbols } = m.summaries();
    expect(date).toBe('2026-11-10');
    const s = symbols[0]!;
    expect(s.sym).toBe('SPY');
    expect(s.open).toBe($(100));
    expect(s.last).toBe($(100.4));
    // The stale frame's $500 is not a trade.
    expect(s.high).toBe($(101.02));
    expect(s.low).toBe($(99.98));
    // Shares and trades count as the archive counts them, the stale frame's too.
    expect(s.volume).toBe(2400);
    expect(s.trades).toBe(48);
    expect(s.prevClose).toBe($(99));
    expect(s.prevDate).toBe('2026-11-09');
    expect(s.minutes).toBe(3);
    expect(s.lastMinute).toBe(2);
    // A cent wide on a $100 share is one basis point.
    expect(s.spreadBp).toBeCloseTo(1, 0);
  });

  it('gives minute bars, with a quoted price for a minute without trades', async () => {
    const d = (await new MarketDays(root, () => null).detail('SPY'))!;
    expect(d.bars.m).toEqual([0, 1, 2]);
    expect(d.bars.o[0]).toBe($(100));
    expect(d.bars.c[0]).toBe($(101));
    expect(d.bars.v).toEqual([1200, 1200, 0]);
    expect(d.bars.c[2]).toBe($(100.4));
    expect(Math.abs(d.bars.spread[0]! - $(0.01))).toBeLessThanOrEqual(1);
  });

  it('lists only headlines tagged with the symbol, newest first, from the archive', async () => {
    const d = (await new MarketDays(root, () => null).detail('SPY'))!;
    expect(d.news.map((h) => h.headline)).toEqual(['Later', 'Early']);
    expect(d.news[0]!.also).toEqual(['QQQ']);
    expect(d.news[0]!.summary.length).toBeLessThanOrEqual(420);
    expect(d.newsFrom).toBe('archive');
  });

  it('answers nothing for a symbol it never recorded', async () => {
    expect(await new MarketDays(root, () => null).detail('TSLA')).toBeNull();
  });

  it('reads the file again when the recorder rewrites it', () => {
    const m = new MarketDays(root, () => null);
    expect(m.summaries().symbols[0]!.minutes).toBe(3);
    const path = framesPath(root, 'live', '2026-11-10');
    writeSeriesFile(path, day('2026-11-10', 48));
    utimesSync(path, new Date(), new Date(Date.now() + 5_000));
    expect(m.summaries().symbols[0]!.minutes).toBe(4);
  });
});
