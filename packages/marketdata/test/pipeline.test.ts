import { existsSync } from 'node:fs';
import { BarFlag, Q16_ONE } from '@tb/engine';
import { afterEach, describe, expect, it } from 'vitest';
import { AlpacaHttp, type FetchLike, TokenBucket } from '../src/alpaca/http.ts';
import {
  checkpointPath,
  framesPath,
  partPath,
  rawDir,
  readSeriesFile,
  readVolStats,
  writeFileAtomic,
  writeJsonAtomic,
} from '../src/archive-fs.ts';
import { FakeClock } from '../src/clock.ts';
import type { Trade } from '../src/frames.ts';
import { buildDayFrames, compareBars, validateDay } from '../src/pipeline.ts';
import { encodeTrades } from '../src/rawcodec.ts';
import { sessionFor } from '../src/session.ts';
import { jsonResponse, tempDir } from './helpers.ts';

const S = sessionFor('2025-04-09');
const dirs: Array<() => void> = [];
afterEach(() => {
  for (const d of dirs.splice(0)) d();
});

/** 30 minutes of prints every 2 s, alternating IEX ('V') and Arca ('P'); every 7th is an odd lot. */
function dayTrades(base: number, z: string): Trade[] {
  const out: Trade[] = [];
  for (let k = 0; k < 900; k++) {
    const odd = k % 7 === 3;
    out.push({
      t: (S.openMs + k * 2_000) * 1_000 + 17,
      ns: 0,
      x: k % 2 === 0 ? 'V' : 'P',
      p: base + ((k * 37) % 101) * 100,
      s: odd ? 37 : 100 * (1 + (k % 4)),
      c: odd ? ['@', 'I'] : ['@'],
      i: k + 1,
      z,
    });
  }
  return out;
}

/** VWAP of frame 0's R-eligible prints, rounded half up. */
function vwap0(trades: Trade[]): number {
  const f0 = trades.filter((t) => t.t < (S.openMs + 5_000) * 1_000);
  const num = f0.reduce((a, t) => a + t.p * t.s, 0);
  const den = f0.reduce((a, t) => a + t.s, 0);
  return Math.floor((2 * num + den) / (2 * den));
}

function writeSymbol(root: string, symbol: string, trades: Trade[], done = true): void {
  const dir = rawDir(root, 'sip', S.date, symbol);
  const parts = [trades.slice(0, 400), trades.slice(400)];
  parts.forEach((p, n) => {
    writeFileAtomic(partPath(dir, n), encodeTrades({ symbol, feed: 'sip' }, p));
  });
  writeJsonAtomic(checkpointPath(dir), { v: 1, parts: parts.length, done, token: null });
}

function setup() {
  const t = tempDir();
  dirs.push(t.cleanup);
  const spy = dayTrades(5_500_000, 'B');
  const qqq = dayTrades(4_700_000, 'C');
  writeSymbol(t.dir, 'SPY', spy);
  writeSymbol(t.dir, 'QQQ', qqq);
  return { root: t.dir, spy, qqq };
}

describe('offline frames', () => {
  it('builds sip frames and records the volume stats', () => {
    const { root, spy } = setup();
    const r = buildDayFrames({ root, session: S, source: 'sip', symbols: ['SPY', 'QQQ'] });
    expect(r.path).toBe(framesPath(root, 'sip', S.date));
    const back = readSeriesFile(r.path!);
    expect(back).toMatchObject({ source: 'sip', ticks: 4_680, sessionTicks: 4_680, symbols: ['SPY', 'QQQ'] });
    const c = back.cols[0]!;
    expect(c.r[0]).toBe(vwap0(spy)); // prints at 0, 2 and 4 s
    expect(c.vs[0]).toBe(Q16_ONE);
    expect(c.v.reduce((a, x) => a + x, 0)).toBe(spy.reduce((a, t) => a + t.s, 0));
    expect(c.flags[400]! & BarFlag.STALE).toBe(BarFlag.STALE); // 33 min in: no more prints
    const vol = readVolStats(root, S.date)!;
    expect(vol.symbols.SPY!.sip[0]).toBe(spy.reduce((a, t) => a + t.s, 0));
    expect(vol.symbols.SPY!.iex[0]).toBe(spy.filter((t) => t.x === 'V').reduce((a, t) => a + t.s, 0));
  });

  it('builds iexsim from IEX-venue prints with the SIP / IEX volume scale', () => {
    const { root, spy } = setup();
    buildDayFrames({ root, session: S, source: 'sip', symbols: ['SPY', 'QQQ'] });
    const r = buildDayFrames({ root, session: S, source: 'iexsim', symbols: ['SPY', 'QQQ'] });
    const c = r.series.cols[0]!;
    const sip = spy.reduce((a, t) => a + t.s, 0);
    const iex = spy.filter((t) => t.x === 'V').reduce((a, t) => a + t.s, 0);
    expect(c.v.reduce((a, x) => a + x, 0)).toBe(iex);
    expect(c.vs[0]).toBe(Math.round((sip / iex) * Q16_ONE));
    expect(c.vs[4_679]).toBe(c.vs[0]); // empty buckets fall back to the day ratio
    expect(c.r[0]).toBe(vwap0(spy.filter((t) => t.x === 'V'))); // IEX prints at 0 and 4 s
    expect(r.withQuotes).toEqual([]);
    expect(existsSync(framesPath(root, 'iexsim', S.date))).toBe(true);
  });

  it('refuses incomplete backfills unless asked', () => {
    const { root } = setup();
    writeSymbol(root, 'AAPL', dayTrades(2_000_000, 'C'), false);
    expect(() => buildDayFrames({ root, session: S, source: 'sip', symbols: ['SPY', 'AAPL'] })).toThrow(
      /AAPL/,
    );
    const r = buildDayFrames({
      root,
      session: S,
      source: 'sip',
      symbols: ['SPY', 'AAPL'],
      allowPartial: true,
    });
    expect(r.series.symbols).toEqual(['SPY']);
    expect(r.missing).toEqual(['AAPL']);
  });
});

describe('validation against 1-minute bars', () => {
  /** Vendor-style bars computed straight from the prints (official rules: odd lots not in OHLC). */
  function vendorBars(trades: Trade[]) {
    const bars = new Map<
      number,
      { t: string; o: number; h: number; l: number; c: number; v: number; n: number; vw: number }
    >();
    for (const tr of trades) {
      const m = Math.floor((tr.t / 1_000 - S.openMs) / 60_000);
      const b = bars.get(m) ?? {
        t: new Date(S.openMs + m * 60_000).toISOString(),
        o: 0,
        h: 0,
        l: 0,
        c: 0,
        v: 0,
        n: 0,
        vw: 0,
      };
      b.v += tr.s;
      b.n += 1;
      if (!tr.c.includes('I')) {
        const px = tr.p / 10_000;
        if (b.o === 0) {
          b.o = px;
          b.h = px;
          b.l = px;
        }
        b.h = Math.max(b.h, px);
        b.l = Math.min(b.l, px);
        b.c = px;
      }
      bars.set(m, b);
    }
    return [...bars.values()];
  }

  it('matches vendor bars built from the same prints', async () => {
    const { root, spy, qqq } = setup();
    const clock = new FakeClock();
    const calls: string[] = [];
    const fetch: FetchLike = async (url) => {
      calls.push(url);
      const u = new URL(url);
      expect(u.pathname).toBe('/v2/stocks/bars');
      expect(u.searchParams.get('timeframe')).toBe('1Min');
      expect(u.searchParams.get('feed')).toBe('sip');
      return jsonResponse({ bars: { SPY: vendorBars(spy), QQQ: vendorBars(qqq) }, next_page_token: null });
    };
    const http = new AlpacaHttp({
      keyId: 'k',
      secretKey: 's',
      fetch,
      clock,
      bucket: new TokenBucket({ clock }),
    });
    const rows = await validateDay({ root, http, session: S, symbols: ['SPY', 'QQQ'] });
    expect(calls).toHaveLength(1);
    for (const r of rows) {
      expect(r).toMatchObject({ compared: 30, onlyVendor: 0, onlyOurs: 0, exactOhlc: 1 });
      expect(r.high.max).toBe(0);
      expect(r.volumeRel.max).toBe(0);
      expect(r.count.max).toBe(0);
    }
  });

  it('reports deviations', () => {
    const ours = [{ minute: 0, o: 100, h: 110, l: 90, c: 105, vwap: 101, v: 1_000, n: 10, tradedFrames: 3 }];
    const v = compareBars('X', ours, [
      { minute: 0, o: 100, h: 112, l: 90, c: 105, v: 1_100, n: 11, vw: 101 },
      { minute: 1, o: 1, h: 1, l: 1, c: 1, v: 1, n: 1, vw: 1 },
    ]);
    expect(v).toMatchObject({ compared: 1, onlyVendor: 1, onlyOurs: 0, exactOhlc: 0 });
    expect(v.high).toEqual({ max: 2, mean: 2 });
    expect(v.volumeRel.max).toBeCloseTo(100 / 1_100);
  });
});
