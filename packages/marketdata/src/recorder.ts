/**
 * The live recorder (Node-only): subscribe the universe on the IEX stream,
 * append every raw message to data/iex/{date}/{SYM}/{HHmm}.jsonl.gz (one gzip
 * member per minute, flushed when the minute rolls), feed a FrameBuilder per
 * symbol, and write data/frames/live/{date}.tf1.gz every minute, at the session
 * end and on SIGINT/SIGTERM (via `signal`). `fake` records the 24/7 test stream
 * (FAKEPACA) on a virtual session starting at the current minute.
 *
 * Frames are sealed on the wall clock minus an adaptive grace delay (~300 ms);
 * a live frame never changes once sealed. Stream gaps are re-fetched over REST
 * (feed=iex) into gap-*.jsonl.gz files for the raw archive.
 */
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { type FrameSeries, type FrameSource, Q16_ONE } from '@tb/engine';
import { fetchQuotesPage, fetchTradesPage } from './alpaca/api.ts';
import { AlpacaHttp, paginate } from './alpaca/http.ts';
import { AlpacaStream, type SocketFactory } from './alpaca/stream.ts';
import { normQuote, normStatus, normTrade, type RawQuote, type RawTrade } from './alpaca/types.ts';
import {
  framesPath,
  minuteLogPath,
  readAllVolStats,
  readSeriesFile,
  streamLockPath,
  writeFileAtomic,
  writeSeriesFile,
} from './archive-fs.ts';
import { sessionForDate } from './calendar.ts';
import { type Clock, systemClock, type Timers } from './clock.ts';
import { type MarketDataEnv, requireKeys } from './env.ts';
import { FrameBuilder, type RSource } from './frames.ts';
import { PidLock } from './lock.ts';
import { type Pulse, PulseTracker } from './pulse.ts';
import { etClock, etDate, etHHmm, etWallToEpochMs, isoMs, type SessionInfo } from './session.ts';
import { FAKE_SYMBOL, UNIVERSE } from './universe.ts';
import { scaleBuckets, vsByTick } from './volscale.ts';

export interface RecorderOptions {
  env: MarketDataEnv;
  /** Record the test stream (FAKEPACA) on a virtual session. */
  fake?: boolean;
  /** Stop at this ET wall-clock time today, "HH:MM" (default: session close). */
  until?: string | null;
  symbols?: readonly string[];
  rSource?: RSource;
  /** Re-fetch stream gaps over REST into the raw archive (default true; never for fake). */
  gapFill?: boolean;
  /** Minimum grace before sealing a frame (default 300 ms; grows with observed latency). */
  graceMs?: number;
  /** Abort to stop early (SIGINT/SIGTERM). */
  signal?: AbortSignal;
  log?: (line: string) => void;
  // Injectables (tests)
  clock?: Clock & Timers;
  socket?: SocketFactory;
  http?: AlpacaHttp | null;
  session?: SessionInfo;
  /** Lock file path; null disables the lock. Default data/.stream.lock. */
  lockPath?: string | null;
  /** Main-loop period (default 250 ms). */
  tickMs?: number;
  /**
   * Live consumers (the league) receive each newly sealed window of frames, in
   * order, from the same single stream connection the recorder owns.
   */
  onFrames?: (window: FrameSeries) => void;
  /** Per-second snapshots of every symbol (last trade, IEX bid/ask, activity), for display. */
  onPulse?: (pulse: Pulse) => void;
}

export interface RecorderResult {
  session: SessionInfo | null;
  framesPath: string | null;
  tick0: number;
  ticks: number;
  messages: number;
  gaps: Array<{ fromMs: number; toMs: number }>;
  reason: string;
}

/** Buffers raw lines per stream key and minute; each minute becomes one gzip member. */
export class MinuteLogs {
  private readonly bufs = new Map<string, { minute: number; hhmm: string; lines: string[] }>();
  private readonly root: string;
  private readonly feedDir: string;
  private readonly date: string;
  written = 0;

  constructor(root: string, feedDir: string, date: string) {
    this.root = root;
    this.feedDir = feedDir;
    this.date = date;
  }

  add(key: string, minute: number, hhmm: string, line: string): void {
    let b = this.bufs.get(key);
    if (b && b.minute !== minute) {
      this.flushOne(key, b);
      b = undefined;
    }
    if (!b) {
      b = { minute, hhmm, lines: [] };
      this.bufs.set(key, b);
    }
    b.lines.push(line);
  }

  /** Flush every buffer whose minute is before `minute` (the minute rolled). */
  flushBefore(minute: number): void {
    for (const [key, b] of this.bufs) if (b.minute < minute) this.flushOne(key, b);
  }

  flushAll(): void {
    for (const [key, b] of this.bufs) this.flushOne(key, b);
  }

  private flushOne(key: string, b: { minute: number; hhmm: string; lines: string[] }): void {
    this.bufs.delete(key);
    if (b.lines.length === 0) return;
    const path = minuteLogPath(this.root, this.feedDir, this.date, key, b.hhmm);
    mkdirSync(dirname(path), { recursive: true });
    // Appending a gzip member keeps earlier data if the minute is written twice (restart, late flush).
    appendFileSync(path, gzipSync(`${b.lines.join('\n')}\n`));
    this.written += b.lines.length;
  }
}

/** Adaptive seal delay: a decaying maximum of observed feed latency, plus margin. */
export class GraceTracker {
  private peak = 0;
  private readonly minMs: number;

  constructor(minMs = 300) {
    this.minMs = minMs;
  }

  observe(latencyMs: number): void {
    const x = Math.max(0, Math.min(latencyMs, 5_000));
    this.peak = Math.max(x, this.peak * 0.999);
  }

  get ms(): number {
    return Math.min(2_000, Math.max(this.minMs, Math.round(this.peak + 100)));
  }
}

/** A virtual session for the 24/7 test stream: tick 0 at the current minute. */
export function fakeSession(nowMs: number, untilMs: number | null): SessionInfo {
  const openMs = Math.floor(nowMs / 60_000) * 60_000;
  const end = untilMs ?? openMs + 390 * 60_000;
  const sessionTicks = Math.max(1, Math.ceil((end - openMs) / 5_000));
  const closeMs = openMs + sessionTicks * 5_000;
  const hm = (ms: number) => {
    const s = etHHmm(ms);
    return `${s.slice(0, 2)}:${s.slice(2)}`;
  };
  return {
    date: etDate(nowMs),
    open: hm(openMs),
    close: hm(closeMs),
    openMs,
    closeMs,
    sessionTicks,
    early: false,
  };
}

export async function runRecorder(o: RecorderOptions): Promise<RecorderResult> {
  const clock = o.clock ?? systemClock;
  const log = o.log ?? (() => {});
  const keys = requireKeys(o.env);
  const root = o.env.dataDir;
  const fake = o.fake ?? false;
  const startMs = clock.now();
  const http =
    o.http !== undefined
      ? o.http
      : new AlpacaHttp({ ...keys, dataUrl: o.env.dataUrl, tradingUrl: o.env.tradingUrl, clock });
  const result: RecorderResult = {
    session: null,
    framesPath: null,
    tick0: 0,
    ticks: 0,
    messages: 0,
    gaps: [],
    reason: '',
  };

  const today = etDate(startMs);
  const untilMs = o.until ? etWallToEpochMs(today, o.until) : null;
  const resolved: SessionInfo | null =
    o.session ??
    (fake
      ? fakeSession(startMs, untilMs)
      : http
        ? await sessionForDate(today, { root, http, clock })
        : await sessionForDate(today, { root, clock }));
  if (!resolved) {
    result.reason = `market closed on ${today}`;
    return result;
  }
  const session: SessionInfo = resolved;
  result.session = session;
  const stopMs = untilMs ?? session.closeMs + 2_000;
  if (stopMs <= startMs) {
    result.reason = 'stop time already passed';
    return result;
  }

  const date = session.date;
  const source: FrameSource = fake ? 'fake' : 'live';
  const feedDir = fake ? 'fake' : 'iex';
  const symbols = fake ? [FAKE_SYMBOL] : [...(o.symbols ?? UNIVERSE)];
  const outPath = fake
    ? framesPath(root, 'fake', date, `-${etHHmm(session.openMs)}`)
    : framesPath(root, 'live', date);
  const volDays = fake ? [] : readAllVolStats(root);
  const builders = new Map<string, FrameBuilder>();
  for (const sym of symbols) {
    builders.set(
      sym,
      new FrameBuilder({
        session,
        symbol: sym,
        vs: fake ? Q16_ONE : vsByTick(scaleBuckets(sym, session.sessionTicks, volDays)),
        rSource: o.rSource ?? 'quote',
      }),
    );
  }
  // The first frame recorded from its start (a frame we joined midway is incomplete).
  let tick0 = Math.min(session.sessionTicks, Math.max(0, Math.ceil((startMs - session.openMs) / 5_000)));
  if (!fake && existsSync(outPath)) {
    const prev = readSeriesFile(outPath);
    if (prev.date === date && prev.source === 'live' && prev.sessionTicks === session.sessionTicks) {
      prev.symbols.forEach((sym, j) => {
        builders.get(sym)?.resume(prev.cols[j]!, prev.tick0, prev.ticks);
      });
      tick0 = Math.min(tick0, prev.tick0);
      log(`resuming: ${prev.ticks} frames from ${outPath}`);
    }
  }

  const logs = new MinuteLogs(root, feedDir, date);
  const grace = new GraceTracker(o.graceMs ?? 300);
  const pulse = o.onPulse ? new PulseTracker(symbols) : null;
  let lastMinute = -1;
  let lastHHmm = '';
  const minuteOf = (ms: number) => {
    const m = Math.floor(ms / 60_000);
    if (m !== lastMinute) {
      lastMinute = m;
      lastHHmm = etHHmm(ms);
    }
    return m;
  };

  const gapJobs: Promise<void>[] = [];
  const fillGap = async (fromMs: number, toMs: number) => {
    if (!http) return;
    const tag = `${etClock(fromMs).replaceAll(':', '')}-${etClock(toMs).replaceAll(':', '')}`;
    for (const sym of symbols) {
      const q = {
        symbol: sym,
        feed: 'iex' as const,
        start: isoMs(fromMs),
        end: isoMs(toMs),
        priority: 'live' as const,
      };
      const lines: string[] = [];
      for await (const page of paginate((token) => fetchTradesPage(http, { ...q, token }))) {
        for (const t of page.items as RawTrade[])
          lines.push(JSON.stringify({ T: 't', S: sym, ...t, _gap: 1 }));
      }
      for await (const page of paginate((token) => fetchQuotesPage(http, { ...q, token }))) {
        for (const x of page.items as RawQuote[])
          lines.push(JSON.stringify({ T: 'q', S: sym, ...x, _gap: 1 }));
      }
      if (lines.length > 0) {
        writeFileAtomic(
          join(root, feedDir, date, sym, `gap-${tag}.jsonl.gz`),
          gzipSync(`${lines.join('\n')}\n`),
        );
      }
    }
    log(`gap ${tag} re-fetched over REST for ${symbols.length} symbols`);
  };

  const stream = new AlpacaStream({
    url: fake ? o.env.testStreamUrl : o.env.streamUrl,
    key: keys.keyId,
    secret: keys.secretKey,
    subscription: {
      trades: symbols,
      quotes: symbols,
      statuses: fake ? [] : symbols,
      lulds: fake ? [] : symbols,
    },
    ...(o.socket ? { socket: o.socket } : {}),
    timers: clock,
    lock: o.lockPath === null ? null : new PidLock(o.lockPath ?? streamLockPath(root)),
    onRaw: (m, recv) => {
      result.messages++;
      const minute = minuteOf(recv);
      logs.add(
        typeof m.S === 'string' ? m.S : '_stream',
        minute,
        lastHHmm,
        JSON.stringify({ ...m, _r: recv }),
      );
    },
    onTrade: (m, recv) => {
      const b = builders.get(m.S);
      if (!b) return;
      const tr = normTrade(m);
      grace.observe(recv - tr.t / 1_000);
      b.addTrade(tr);
      pulse?.addTrade(m.S, tr);
    },
    onQuote: (m, recv) => {
      const b = builders.get(m.S);
      if (!b) return;
      const q = normQuote(m);
      grace.observe(recv - q.t / 1_000);
      b.addQuote(q);
      pulse?.addQuote(m.S, q);
    },
    onStatus: (m) => builders.get(m.S)?.addStatus(normStatus(m)),
    onGap: (fromMs, toMs) => {
      result.gaps.push({ fromMs, toMs });
      log(`stream gap ${etClock(fromMs)}-${etClock(toMs)} ET`);
      if (!fake && o.gapFill !== false && http) {
        gapJobs.push(fillGap(fromMs, toMs).catch((err: Error) => log(`gap re-fetch failed: ${err.message}`)));
      }
    },
    onState: (state, detail) => log(`stream ${state}: ${detail}`),
    onError: (err) => log(err.message),
  });

  const writeFrames = () => {
    let end = session.sessionTicks;
    for (const b of builders.values()) end = Math.min(end, b.sealed);
    if (end <= tick0) return;
    const series: FrameSeries = {
      date,
      source,
      tick0,
      ticks: end - tick0,
      sessionTicks: session.sessionTicks,
      symbols,
      cols: symbols.map((s) => builders.get(s)!.window(tick0, end)),
    };
    writeSeriesFile(outPath, series);
    result.framesPath = outPath;
    result.tick0 = tick0;
    result.ticks = end - tick0;
  };

  log(
    `recording ${symbols.join(',')} for ${date} (${session.open}-${session.close} ET, ${session.sessionTicks} ticks) until ${etClock(stopMs)} ET`,
  );
  stream.start();
  const tickMs = o.tickMs ?? 250;
  let lastWrite = clock.now();
  let emitted = tick0;
  const emitFrames = () => {
    if (!o.onFrames) return;
    let end = session.sessionTicks;
    for (const b of builders.values()) end = Math.min(end, b.sealed);
    if (end <= emitted) return;
    o.onFrames({
      date,
      source,
      tick0: emitted,
      ticks: end - emitted,
      sessionTicks: session.sessionTicks,
      symbols,
      cols: symbols.map((s) => builders.get(s)!.window(emitted, end)),
    });
    emitted = end;
  };
  try {
    for (;;) {
      const now = clock.now();
      const sealUs = (now - grace.ms) * 1_000;
      for (const b of builders.values()) b.advanceTo(sealUs);
      emitFrames();
      if (pulse) for (const p of pulse.release(now - grace.ms)) o.onPulse!(p);
      logs.flushBefore(Math.floor(now / 60_000));
      if (now - lastWrite >= 60_000) {
        writeFrames();
        lastWrite = now;
      }
      if (o.signal?.aborted) {
        result.reason = 'stopped by signal';
        break;
      }
      if (now >= stopMs) {
        result.reason = 'reached stop time';
        break;
      }
      if (stream.state === 'failed') {
        result.reason = 'stream failed';
        break;
      }
      await clock.sleep(tickMs);
    }
  } finally {
    stream.stop();
    logs.flushAll();
    // Past the bell nothing more can arrive for the session: seal it all.
    const now = clock.now();
    const sealUs = (now >= session.closeMs ? session.closeMs : now - grace.ms) * 1_000;
    for (const b of builders.values()) b.advanceTo(sealUs);
    writeFrames();
    await Promise.allSettled(gapJobs);
  }
  return result;
}
