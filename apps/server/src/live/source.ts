/**
 * Frame sources for live sessions. A source delivers sealed 5-second frames in
 * order. ReplayAsLive pushes a recorded (or synthetic) series through the exact
 * live path at a chosen speed, so the whole pipeline can be exercised any time
 * of day; the IEX source (from @tb/marketdata) plugs into the same interface.
 */
import type { FrameSeries } from '@tb/engine';

export interface Bar {
  r: number;
  o: number;
  h: number;
  l: number;
  c: number;
  vwap: number;
  v: number;
  n: number;
  vs: number;
  bid: number;
  ask: number;
  flags: number;
}

export interface SealedFrame {
  /** Index within the session (0 = 09:30:00 ET). */
  k: number;
  /** One bar per symbol, in `symbols` order. */
  bars: Bar[];
}

export interface FrameSource {
  readonly kind: 'replay' | 'iex' | 'fake';
  readonly date: string;
  readonly symbols: string[];
  readonly sessionTicks: number;
  start(onFrame: (f: SealedFrame) => void, onEnd: () => void): void;
  stop(): void;
}

export function barAt(s: FrameSeries, sym: number, i: number): Bar {
  const c = s.cols[sym]!;
  return {
    r: c.r[i]!,
    o: c.o[i]!,
    h: c.h[i]!,
    l: c.l[i]!,
    c: c.c[i]!,
    vwap: c.vwap[i]!,
    v: c.v[i]!,
    n: c.n[i]!,
    vs: c.vs[i]!,
    bid: c.bid[i]!,
    ask: c.ask[i]!,
    flags: c.flags[i]!,
  };
}

/** Plays a series through the live path, one frame every 5 s / speed. */
export class ReplayAsLive implements FrameSource {
  readonly kind = 'replay' as const;
  readonly date: string;
  readonly symbols: string[];
  readonly sessionTicks: number;
  private readonly series: FrameSeries;
  private readonly speed: number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private k = 0;

  constructor(series: FrameSeries, speed = 1) {
    this.series = series;
    this.speed = speed;
    this.date = series.date;
    this.symbols = series.symbols;
    this.sessionTicks = series.ticks;
  }

  start(onFrame: (f: SealedFrame) => void, onEnd: () => void): void {
    const interval = Math.max(5, 5_000 / this.speed);
    const t0 = Date.now();
    const next = () => {
      if (this.k >= this.series.ticks) {
        this.timer = null;
        onEnd();
        return;
      }
      const k = this.k++;
      onFrame({ k, bars: this.series.symbols.map((_, s) => barAt(this.series, s, k)) });
      // Absolute schedule so timer drift never accumulates.
      this.timer = setTimeout(next, Math.max(0, t0 + this.k * interval - Date.now()));
    };
    next();
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
