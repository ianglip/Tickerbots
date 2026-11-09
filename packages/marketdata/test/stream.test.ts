import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AlpacaStream, type AlpacaStreamOptions, type StreamError } from '../src/alpaca/stream.ts';
import { FakeClock } from '../src/clock.ts';
import { PidLock, pidAlive, StreamLockError } from '../src/lock.ts';
import { socketFactory, tempDir } from './helpers.ts';

const URL_IEX = 'wss://stream.data.alpaca.markets/v2/iex';

function setup(extra: Partial<AlpacaStreamOptions> = {}) {
  const clock = new FakeClock();
  const f = socketFactory();
  const events: string[] = [];
  const errors: StreamError[] = [];
  const gaps: Array<[number, number]> = [];
  const trades: Array<{ S: string; recv: number }> = [];
  const stream = new AlpacaStream({
    url: URL_IEX,
    key: 'key-id',
    secret: 'secret-key',
    subscription: { trades: ['SPY', 'AAPL'], quotes: ['SPY', 'AAPL'], statuses: ['SPY'], lulds: ['SPY'] },
    socket: f.create,
    timers: clock,
    random: () => 0.5,
    onState: (s) => events.push(s),
    onError: (e) => errors.push(e),
    onGap: (a, b) => gaps.push([a, b]),
    onTrade: (m, recv) => trades.push({ S: m.S, recv }),
    ...extra,
  });
  return { clock, f, stream, events, errors, gaps, trades };
}

const TRADE = {
  T: 't',
  S: 'SPY',
  i: 1,
  x: 'V',
  p: 550.12,
  s: 100,
  c: ['@'],
  t: '2026-01-02T14:30:01.5Z',
  z: 'B',
};

describe('AlpacaStream', () => {
  it('authenticates, subscribes and dispatches data', () => {
    const { f, stream, trades, clock } = setup();
    stream.start();
    const ws = f.sockets[0]!;
    expect(ws.url).toBe(URL_IEX);
    expect(ws.binaryType).toBe('arraybuffer');
    ws.emit({ T: 'success', msg: 'connected' });
    expect(ws.sent[0]).toEqual({ action: 'auth', key: 'key-id', secret: 'secret-key' });
    expect(stream.state).toBe('authenticating');
    ws.emit({ T: 'success', msg: 'authenticated' });
    expect(ws.sent[1]).toEqual({ action: 'subscribe', trades: ['SPY', 'AAPL'], quotes: ['SPY', 'AAPL'] });
    ws.emit({ T: 'subscription', trades: ['SPY', 'AAPL'], quotes: ['SPY', 'AAPL'] });
    expect(stream.state).toBe('live');
    expect(ws.sent[2]).toEqual({ action: 'subscribe', statuses: ['SPY'], lulds: ['SPY'] });
    ws.emit({ T: 'subscription', trades: ['SPY'], quotes: ['SPY'], statuses: ['SPY'], lulds: ['SPY'] });
    expect(stream.optional).toBe('ok');
    ws.emit([TRADE, { ...TRADE, S: 'AAPL' }]);
    expect(trades).toEqual([
      { S: 'SPY', recv: clock.now() },
      { S: 'AAPL', recv: clock.now() },
    ]);
    stream.stop();
    expect(stream.state).toBe('stopped');
    expect(ws.closed?.code).toBe(1000);
  });

  it('drops statuses/lulds gracefully when the feed refuses them', () => {
    const { f, stream, errors } = setup();
    stream.start();
    const ws = f.sockets[0]!;
    ws.handshake();
    ws.emit({ T: 'error', code: 410, msg: 'invalid subscribe action for this feed' });
    expect(stream.state).toBe('live');
    expect(stream.optional).toBe('unsupported');
    expect(errors.map((e) => [e.code, e.fatal])).toEqual([[410, false]]);
    stream.stop();
  });

  it('reconnects after 30 s of silence with backoff and reports the gap', async () => {
    const { f, stream, clock, gaps, events } = setup();
    stream.start();
    f.sockets[0]!.handshake();
    f.sockets[0]!.emit({ T: 'error', code: 409, msg: 'insufficient subscription' });
    await clock.advance(5_000);
    f.sockets[0]!.emit(TRADE);
    const lastMsg = clock.now();
    await clock.advance(30_000);
    expect(f.sockets).toHaveLength(1); // 30 s of silence is not yet "more than 30 s"
    await clock.advance(1_000);
    expect(f.sockets[0]!.closed?.code).toBe(4000);
    expect(stream.state).toBe('backoff');
    // backoff(0) = 1000 ms cap, equal jitter with random 0.5 -> 750 ms
    await clock.advance(749);
    expect(f.sockets).toHaveLength(1);
    await clock.advance(1);
    expect(f.sockets).toHaveLength(2);
    const ws2 = f.sockets[1]!;
    ws2.emit({ T: 'success', msg: 'connected' });
    ws2.emit({ T: 'success', msg: 'authenticated' });
    expect(gaps).toEqual([]);
    ws2.emit({ T: 'subscription', trades: ['SPY', 'AAPL'], quotes: ['SPY', 'AAPL'] });
    expect(gaps).toEqual([[lastMsg, clock.now()]]);
    expect(ws2.sent.filter((m) => m.statuses)).toEqual([]); // unsupported channels are not retried
    expect(events.filter((e) => e === 'live')).toHaveLength(2);
    stream.stop();
  });

  it('backs off exponentially with jitter while the server is unreachable', async () => {
    const { f, stream, clock, gaps } = setup({ backoffBaseMs: 1_000, backoffMaxMs: 8_000 });
    expect([0, 1, 2, 3, 4, 5].map((n) => stream.backoffDelay(n))).toEqual([
      750, 1500, 3000, 6000, 6000, 6000,
    ]);
    stream.start();
    f.sockets[0]!.handshake();
    f.sockets[0]!.drop();
    const opened: number[] = [];
    let t = 0;
    for (const wait of [750, 1_500, 3_000, 6_000, 6_000]) {
      await clock.advance(wait);
      t += wait;
      opened.push(f.sockets.length);
      f.sockets.at(-1)!.drop(); // refused again
    }
    expect(opened).toEqual([2, 3, 4, 5, 6]);
    expect(gaps).toEqual([]);
    await clock.advance(6_000);
    f.sockets.at(-1)!.handshake();
    expect(gaps).toHaveLength(1); // one gap for the whole outage
    expect(stream.state).toBe('live');
    expect(t).toBe(17_250);
    stream.stop();
  });

  it('retries a connection-limit error but gives up on bad credentials', async () => {
    const a = setup();
    a.stream.start();
    a.f.sockets[0]!.emit({ T: 'success', msg: 'connected' });
    a.f.sockets[0]!.emit({ T: 'error', code: 406, msg: 'connection limit exceeded' });
    expect(a.stream.state).toBe('backoff');
    await a.clock.advance(750);
    expect(a.f.sockets).toHaveLength(2);
    a.stream.stop();

    const b = setup();
    b.stream.start();
    b.f.sockets[0]!.emit({ T: 'success', msg: 'connected' });
    b.f.sockets[0]!.emit({ T: 'error', code: 402, msg: 'auth failed' });
    expect(b.stream.state).toBe('failed');
    expect(b.errors.at(-1)).toMatchObject({ code: 402, fatal: true });
    await b.clock.advance(120_000);
    expect(b.f.sockets).toHaveLength(1);
  });

  it('refuses non-stream URLs', () => {
    expect(() => setup({ url: 'wss://paper-api.alpaca.markets/stream' })).toThrow(/not an allowed stream/);
  });
});

describe('stream PID lock', () => {
  const dirs: Array<() => void> = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) d();
  });

  function lockPath() {
    const t = tempDir();
    dirs.push(t.cleanup);
    return join(t.dir, 'data', '.stream.lock');
  }

  it('lets one process stream and refuses a second', () => {
    const path = lockPath();
    const mine = new PidLock(path, { pid: 1001, isAlive: () => true });
    mine.acquire();
    expect(readFileSync(path, 'utf8').split('\n')[0]).toBe('1001');
    const other = new PidLock(path, { pid: 1002, isAlive: () => true });
    expect(() => other.acquire()).toThrow(StreamLockError);
    const { stream } = setup({ lock: other });
    expect(() => stream.start()).toThrow(StreamLockError);
    mine.release();
    expect(existsSync(path)).toBe(false);
    other.acquire();
    expect(other.held).toBe(true);
    other.release();
  });

  it('clears a stale lock whose process is gone', () => {
    const path = lockPath();
    const first = new PidLock(path, { pid: 2001 });
    first.acquire();
    writeFileSync(path, '999999999\n2026-01-01T00:00:00.000Z\n'); // a PID that cannot exist
    expect(pidAlive(999_999_999)).toBe(false);
    const next = new PidLock(path);
    next.acquire();
    expect(next.holder()).toBe(process.pid);
    expect(pidAlive(process.pid)).toBe(true);
    next.release();
  });

  it('releases the lock when the stream stops or fails', () => {
    const path = lockPath();
    const { stream, f } = setup({ lock: new PidLock(path) });
    stream.start();
    expect(existsSync(path)).toBe(true);
    f.sockets[0]!.emit({ T: 'success', msg: 'connected' });
    f.sockets[0]!.emit({ T: 'error', code: 402, msg: 'auth failed' });
    expect(existsSync(path)).toBe(false);
  });
});
