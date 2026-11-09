/**
 * The live feed: the one market-data stream connection Alpaca allows per
 * account. It runs the recorder (raw archive + sealed 5-second frames) and
 * fans out to any number of consumers: the per-second pulse for spectators and
 * the terminal watcher, and a FeedSource per live league. Leagues come and go;
 * the feed keeps recording until the close or until it is stopped.
 */
import type { FrameSeries } from '@tb/engine';
import {
  type AlpacaHttp,
  type Clock,
  etDate,
  etWallToEpochMs,
  fakeSession,
  type MarketDataEnv,
  type Pulse,
  PulseRing,
  runRecorder,
  type SessionInfo,
  type SocketFactory,
  sessionForDate,
  systemClock,
  type Timers,
} from '@tb/marketdata';
import { barAt, type FrameSource, type SealedFrame } from './source.ts';

export interface LiveFeedOptions {
  env: MarketDataEnv;
  /** Alpaca's 24/7 test stream (FAKEPACA) on a virtual session, for checking the pipeline any time. */
  fake: boolean;
  symbols: string[];
  /** Fake sessions only: end at this ET wall-clock time, "HH:MM" (default 6.5 h). */
  until?: string | null;
  http?: AlpacaHttp | null;
  log?: (line: string) => void;
  // Injectables for tests.
  clock?: Clock & Timers;
  socket?: SocketFactory;
  lockPath?: string | null;
}

export interface FeedInfo {
  kind: 'iex' | 'fake';
  date: string;
  symbols: string[];
  open: string;
  close: string;
  status: 'running' | 'stopped';
  /** Frames sealed so far (session tick index of the next frame). */
  sealed: number;
  sessionTicks: number;
}

export class LiveFeed {
  readonly kind: 'iex' | 'fake';
  readonly date: string;
  readonly symbols: string[];
  readonly session: SessionInfo;
  /** The last 15 minutes of per-second pulses, for late joiners. */
  readonly pulses = new PulseRing(900);
  /** First frame the recorder records whole (it skips the frame it joined midway). */
  readonly firstTick: number;
  readonly ended: Promise<void>;
  status: 'running' | 'stopped' = 'running';
  sealed = 0;
  private readonly o: LiveFeedOptions;
  private readonly clock: Clock & Timers;
  private readonly abort = new AbortController();
  private readonly frameFns = new Set<(w: FrameSeries) => void>();
  private readonly pulseFns = new Set<(p: Pulse) => void>();
  private readonly endFns = new Set<() => void>();
  private started = false;
  private resolveEnded: () => void = () => {};

  /** Resolve today's session; null when the market is closed today. */
  static async create(o: LiveFeedOptions): Promise<LiveFeed | null> {
    const clock = o.clock ?? systemClock;
    const now = clock.now();
    const today = etDate(now);
    const session = o.fake
      ? fakeSession(now, o.until ? etWallToEpochMs(today, o.until) : null)
      : await sessionForDate(today, { root: o.env.dataDir, clock, ...(o.http ? { http: o.http } : {}) });
    if (!session || now >= session.closeMs) return null;
    return new LiveFeed(o, session, clock);
  }

  private constructor(o: LiveFeedOptions, session: SessionInfo, clock: Clock & Timers) {
    this.o = o;
    this.session = session;
    this.clock = clock;
    this.kind = o.fake ? 'fake' : 'iex';
    this.date = session.date;
    this.symbols = o.fake ? ['FAKEPACA'] : o.symbols;
    this.firstTick = Math.max(0, Math.ceil((clock.now() - session.openMs) / 5_000));
    this.ended = new Promise((resolve) => {
      this.resolveEnded = resolve;
    });
  }

  info(): FeedInfo {
    return {
      kind: this.kind,
      date: this.date,
      symbols: this.symbols,
      open: this.session.open,
      close: this.session.close,
      status: this.status,
      sealed: this.sealed,
      sessionTicks: this.session.sessionTicks,
    };
  }

  now(): number {
    return this.clock.now();
  }

  onFrames(fn: (w: FrameSeries) => void): () => void {
    this.frameFns.add(fn);
    return () => this.frameFns.delete(fn);
  }

  onPulse(fn: (p: Pulse) => void): () => void {
    this.pulseFns.add(fn);
    return () => this.pulseFns.delete(fn);
  }

  onEnd(fn: () => void): () => void {
    this.endFns.add(fn);
    return () => this.endFns.delete(fn);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    const log = this.o.log ?? (() => {});
    runRecorder({
      env: this.o.env,
      fake: this.o.fake,
      // The session already ends at `until`; the recorder runs past its close so every frame seals.
      until: null,
      symbols: this.symbols,
      session: this.session,
      signal: this.abort.signal,
      log,
      ...(this.o.http !== undefined ? { http: this.o.http } : {}),
      ...(this.o.clock ? { clock: this.o.clock } : {}),
      ...(this.o.socket ? { socket: this.o.socket } : {}),
      ...(this.o.lockPath !== undefined ? { lockPath: this.o.lockPath } : {}),
      onFrames: (w) => {
        this.sealed = w.tick0 + w.ticks;
        for (const fn of this.frameFns) fn(w);
      },
      onPulse: (p) => {
        this.pulses.push(p);
        for (const fn of this.pulseFns) fn(p);
      },
    })
      .then(
        (r) => log(`recorder finished: ${r.reason}`),
        (err: Error) => log(`recorder failed: ${err.message}`),
      )
      .finally(() => {
        this.status = 'stopped';
        for (const fn of this.endFns) fn();
        this.resolveEnded();
      });
  }

  stop(): void {
    this.abort.abort();
    if (!this.started) {
      this.status = 'stopped';
      this.resolveEnded();
    }
  }
}

/**
 * A live league's view of the feed: the frames from the one in progress when
 * the league joined (or the feed's first whole frame) to the close, renumbered
 * from 0. Stopping it detaches the league; the feed keeps running.
 */
export class FeedSource implements FrameSource {
  readonly kind: 'iex' | 'fake';
  readonly date: string;
  readonly symbols: string[];
  readonly sessionTicks: number;
  private readonly feed: LiveFeed;
  private readonly startTick: number;
  private detach: Array<() => void> = [];

  constructor(feed: LiveFeed) {
    this.feed = feed;
    this.kind = feed.kind;
    this.date = feed.date;
    this.symbols = feed.symbols;
    const s = feed.session;
    const joined = Math.floor((feed.now() - s.openMs) / 5_000);
    this.startTick = Math.min(s.sessionTicks - 1, Math.max(feed.firstTick, joined, feed.sealed));
    this.sessionTicks = Math.max(1, s.sessionTicks - this.startTick);
  }

  start(onFrame: (f: SealedFrame) => void, onEnd: () => void): void {
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      this.stop();
      onEnd();
    };
    this.detach.push(
      this.feed.onFrames((w) => {
        for (let i = 0; i < w.ticks && !done; i++) {
          const k = w.tick0 + i - this.startTick;
          if (k < 0) continue;
          onFrame({ k, bars: w.symbols.map((_, s) => barAt(w, s, i)) });
          if (k === this.sessionTicks - 1) end();
        }
      }),
      this.feed.onEnd(end),
    );
  }

  stop(): void {
    for (const d of this.detach.splice(0)) d();
  }
}
