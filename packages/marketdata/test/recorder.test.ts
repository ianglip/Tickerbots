import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { BarFlag } from '@tb/engine';
import { afterEach, describe, expect, it } from 'vitest';
import { framesPath, readSeriesFile, streamLockPath } from '../src/archive-fs.ts';
import { FakeClock } from '../src/clock.ts';
import { describeEnv, loadEnv, type MarketDataEnv } from '../src/env.ts';
import { fakeSession, GraceTracker, MinuteLogs, runRecorder } from '../src/recorder.ts';
import { sessionFor } from '../src/session.ts';
import { DEFAULT_IEX_VS_Q16, scaleBuckets, type VolStatsDay, vsByTick } from '../src/volscale.ts';
import { socketFactory, tempDir } from './helpers.ts';

const dirs: Array<() => void> = [];
afterEach(() => {
  for (const d of dirs.splice(0)) d();
});

function root(): string {
  const t = tempDir();
  dirs.push(t.cleanup);
  return t.dir;
}

function readLines(path: string): Array<Record<string, unknown>> {
  return gunzipSync(readFileSync(path))
    .toString('utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

describe('recorder', () => {
  it('records the test stream through a forced disconnect into minute logs and frames', async () => {
    const data = root();
    const clock = new FakeClock(Date.UTC(2026, 0, 2, 14, 30, 0)); // 09:30:00 ET
    const f = socketFactory();
    const env: MarketDataEnv = {
      ...loadEnv({ vars: {} }),
      keyId: 'k',
      secretKey: 's',
      dataDir: data,
    };
    const log: string[] = [];
    const run = runRecorder({
      env,
      fake: true,
      until: '09:32',
      socket: f.create,
      clock,
      http: null,
      log: (l) => log.push(l),
    });
    expect(existsSync(streamLockPath(data))).toBe(true);
    f.sockets[0]!.handshake();
    const iso = (ms: number) => new Date(ms).toISOString();
    for (let s = 1; s <= 125; s++) {
      await clock.advance(1_000);
      const ws = f.sockets.at(-1)!;
      if (s === 60) {
        ws.drop(); // forced disconnect
        continue;
      }
      if (s === 61) ws.handshake();
      const px = 100 + s / 100;
      ws.emit({
        T: 'q',
        S: 'FAKEPACA',
        bx: 'V',
        bp: px - 0.01,
        bs: 1,
        ax: 'V',
        ap: px + 0.01,
        as: 1,
        c: ['R'],
        t: iso(clock.now() - 40),
        z: 'C',
      });
      if (s % 3 === 0) {
        ws.emit({
          T: 't',
          S: 'FAKEPACA',
          i: s,
          x: 'V',
          p: px,
          s: 10,
          c: ['@'],
          t: iso(clock.now() - 30),
          z: 'C',
        });
      }
    }
    const r = await run;
    expect(r.reason).toBe('reached stop time');
    expect(r.gaps).toHaveLength(1);
    expect(f.sockets).toHaveLength(2);
    expect(existsSync(streamLockPath(data))).toBe(false);

    const path = framesPath(data, 'fake', '2026-01-02', '-0930');
    expect(r.framesPath).toBe(path);
    const series = readSeriesFile(path);
    expect(series).toMatchObject({
      source: 'fake',
      date: '2026-01-02',
      tick0: 0,
      ticks: 24,
      sessionTicks: 24,
    });
    const c = series.cols[0]!;
    expect(series.symbols).toEqual(['FAKEPACA']);
    expect(Array.from(c.r).every((x) => x > 0)).toBe(true);
    expect(c.r[2]).toBe(1_001_500); // mid of the last quote stamped in [10 s, 15 s): 100.14 / 100.16
    expect(c.flags[2]! & BarFlag.STALE).toBe(0);
    expect(c.v.reduce((a, x) => a + x, 0)).toBeGreaterThan(0);

    const dir = join(data, 'fake', '2026-01-02');
    const minute0 = readLines(join(dir, 'FAKEPACA', '0930.jsonl.gz'));
    const minute1 = readLines(join(dir, 'FAKEPACA', '0931.jsonl.gz'));
    expect(minute0.length).toBeGreaterThan(50);
    expect(minute1.length).toBeGreaterThan(50);
    expect(minute0[0]).toMatchObject({ T: 'q', S: 'FAKEPACA' });
    expect(typeof minute0[0]!._r).toBe('number');
    const control = readLines(join(dir, '_stream', '0930.jsonl.gz'));
    expect(control.map((m) => m.T)).toContain('subscription');
    expect(log.some((l) => l.includes('stream gap'))).toBe(true);
  });

  it('writes one gzip member per minute and appends on a second flush', () => {
    const data = root();
    const logs = new MinuteLogs(data, 'iex', '2026-01-02');
    logs.add('SPY', 1, '0931', '{"a":1}');
    logs.add('SPY', 1, '0931', '{"a":2}');
    logs.add('SPY', 2, '0932', '{"a":3}'); // minute rolled: 0931 flushed
    const p31 = join(data, 'iex', '2026-01-02', 'SPY', '0931.jsonl.gz');
    expect(readLines(p31)).toEqual([{ a: 1 }, { a: 2 }]);
    logs.add('SPY', 1, '0931', '{"a":4}'); // a late line for 0931 (and 0932 flushes)
    logs.flushAll();
    expect(readLines(p31)).toEqual([{ a: 1 }, { a: 2 }, { a: 4 }]);
    expect(logs.written).toBe(4);
  });

  it('adapts the grace delay to observed latency', () => {
    const g = new GraceTracker(300);
    expect(g.ms).toBe(300);
    g.observe(900);
    expect(g.ms).toBe(1_000);
    for (let i = 0; i < 5_000; i++) g.observe(10);
    expect(g.ms).toBe(300);
    g.observe(60_000);
    expect(g.ms).toBe(2_000);
  });

  it('builds a virtual session for the test stream', () => {
    const s = fakeSession(Date.UTC(2026, 0, 2, 3, 7, 31), Date.UTC(2026, 0, 2, 3, 37, 0));
    expect(s).toMatchObject({ date: '2026-01-01', open: '22:07', close: '22:37', sessionTicks: 360 });
  });
});

describe('volume scale', () => {
  const S = sessionFor('2026-01-05');
  const day = (date: string, sip: number[], iex: number[]): VolStatsDay => ({
    date,
    sessionTicks: S.sessionTicks,
    symbols: { SPY: { sip, iex } },
  });

  it('takes the median SIP / IEX ratio per 30-minute bucket', () => {
    const z = new Array(10).fill(0);
    const days = [
      day('a', [100, 100, 100, ...z], [2, 4, 0, ...z]),
      day('b', [100, 100, 100, ...z], [4, 5, 0, ...z]),
      day('c', [100, 100, 100, ...z], [5, 2, 0, ...z]),
    ];
    const b = scaleBuckets('SPY', S.sessionTicks, days);
    expect(b).toHaveLength(13);
    expect(b[0]).toBe(25 * 65_536); // ratios 50, 25, 20
    expect(b[1]).toBe(25 * 65_536); // ratios 25, 20, 50
    // bucket 2 has no IEX volume anywhere: fall back to the median whole-day ratio
    expect(b[2]).toBe(Math.round((300 / 7) * 65_536)); // day ratios 50, 33.3, 42.9
    expect(scaleBuckets('QQQ', S.sessionTicks, days)[0]).toBe(DEFAULT_IEX_VS_Q16);
    const vs = vsByTick(b);
    expect(vs(0)).toBe(b[0]);
    expect(vs(360)).toBe(b[1]);
    expect(vs(4_679)).toBe(b[12]);
  });

  it('uses the same day when no history exists', () => {
    const same = day('d', [300, ...new Array(12).fill(0)], [10, ...new Array(12).fill(0)]);
    expect(scaleBuckets('SPY', S.sessionTicks, [], same)[0]).toBe(30 * 65_536);
  });
});

describe('env', () => {
  it('reads typed config with allowlisted defaults and never exposes secrets', () => {
    const env = loadEnv({
      vars: { ALPACA_KEY_ID: ' abc ', ALPACA_SECRET_KEY: 'shh', TB_DATA_DIR: '/tmp/tbdata' },
    });
    expect(env).toMatchObject({
      keyId: 'abc',
      secretKey: 'shh',
      dataUrl: 'https://data.alpaca.markets',
      tradingUrl: 'https://paper-api.alpaca.markets',
      streamUrl: 'wss://stream.data.alpaca.markets/v2/iex',
      testStreamUrl: 'wss://stream.data.alpaca.markets/v2/test',
      dataDir: '/tmp/tbdata',
    });
    const shown = JSON.stringify(describeEnv(env));
    expect(shown).not.toContain('abc');
    expect(shown).not.toContain('shh');
  });
});
