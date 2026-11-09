/**
 * Per-second live pulse: for every wall-clock second, each symbol's last
 * R-eligible trade, best IEX bid/ask, and the shares, prints and quote updates
 * seen in that second. Display and monitoring only: the game still trades on
 * sealed 5-second frames, and the raw archive keeps every message.
 *
 * Messages are bucketed by event time (exchange timestamp) and a second is
 * released once the wall clock passes it by the recorder's grace delay, so a
 * pulse is normally complete when published. A message for a second already
 * released counts toward the oldest open second instead of being dropped.
 */

import { classifyTrade } from './conditions.ts';
import type { Quote, Trade } from './frames.ts';

export interface PulseRow {
  sym: string;
  /** Last R-eligible trade price so far (units, 1 = $0.0001); 0 before the first. */
  last: number;
  /** Best IEX bid and ask (units); 0 when that side is empty. */
  bid: number;
  ask: number;
  /** Shares and volume-eligible prints in this second, and quote updates. */
  vol: number;
  trades: number;
  quotes: number;
}

export interface Pulse {
  /** Epoch second the rows describe. */
  sec: number;
  rows: PulseRow[];
}

/** One symbol's activity within one second. Price fields keep the latest event (by exchange time). */
interface Slot {
  last: number;
  lastT: number;
  bid: number;
  ask: number;
  quoteT: number;
  vol: number;
  trades: number;
  quotes: number;
}

const emptySlot = (): Slot => ({
  last: 0,
  lastT: -1,
  bid: 0,
  ask: 0,
  quoteT: -1,
  vol: 0,
  trades: 0,
  quotes: 0,
});

export class PulseTracker {
  private readonly symbols: string[];
  private readonly buckets = new Map<number, Map<string, Slot>>();
  private readonly state = new Map<string, { last: number; bid: number; ask: number }>();
  private next = -1;

  constructor(symbols: readonly string[]) {
    this.symbols = [...symbols];
    for (const s of symbols) this.state.set(s, { last: 0, bid: 0, ask: 0 });
  }

  private slot(sym: string, us: number): Slot | null {
    if (!this.state.has(sym)) return null;
    let sec = Math.floor(us / 1_000_000);
    if (this.next >= 0 && sec < this.next) sec = this.next;
    let b = this.buckets.get(sec);
    if (!b) {
      b = new Map();
      this.buckets.set(sec, b);
    }
    let s = b.get(sym);
    if (!s) {
      s = emptySlot();
      b.set(sym, s);
    }
    return s;
  }

  addTrade(sym: string, tr: Trade): void {
    if (tr.u) return;
    const s = this.slot(sym, tr.t);
    if (!s) return;
    const cls = classifyTrade(tr.c, tr.z);
    if (cls.vol) {
      s.vol += tr.s;
      s.trades++;
    }
    if (cls.r && tr.t >= s.lastT) {
      s.last = tr.p;
      s.lastT = tr.t;
    }
  }

  addQuote(sym: string, q: Quote): void {
    const s = this.slot(sym, q.t);
    if (!s) return;
    s.quotes++;
    if (q.t >= s.quoteT) {
      s.bid = q.bs > 0 ? q.bp : 0;
      s.ask = q.as > 0 ? q.ap : 0;
      s.quoteT = q.t;
    }
  }

  private apply(sec: number): Map<string, Slot> | undefined {
    const b = this.buckets.get(sec);
    this.buckets.delete(sec);
    if (!b) return undefined;
    for (const [sym, s] of b) {
      const st = this.state.get(sym)!;
      if (s.lastT >= 0) st.last = s.last;
      if (s.quoteT >= 0) {
        st.bid = s.bid;
        st.ask = s.ask;
      }
    }
    return b;
  }

  /**
   * Pulses for every whole second before `sealMs` not yet released. The first
   * call sets the starting second (earlier messages only seed prices). Quiet
   * seconds still emit, with zero counts, so a chart's time axis has no holes.
   */
  release(sealMs: number): Pulse[] {
    const upTo = Math.floor(sealMs / 1_000);
    if (this.next < 0) {
      for (const sec of [...this.buckets.keys()].sort((a, b) => a - b)) {
        if (sec < upTo) this.apply(sec);
      }
      this.next = upTo;
      return [];
    }
    const out: Pulse[] = [];
    while (this.next < upTo) {
      const b = this.apply(this.next);
      out.push({
        sec: this.next,
        rows: this.symbols.map((sym) => {
          const st = this.state.get(sym)!;
          const s = b?.get(sym);
          return {
            sym,
            last: st.last,
            bid: st.bid,
            ask: st.ask,
            vol: s?.vol ?? 0,
            trades: s?.trades ?? 0,
            quotes: s?.quotes ?? 0,
          };
        }),
      });
      this.next++;
    }
    return out;
  }
}

/** The most recent pulses (default 15 minutes), for late joiners. */
export class PulseRing {
  readonly capacity: number;
  private readonly buf: Pulse[] = [];

  constructor(capacity = 900) {
    this.capacity = capacity;
  }

  push(p: Pulse): void {
    this.buf.push(p);
    if (this.buf.length > this.capacity) this.buf.splice(0, this.buf.length - this.capacity);
  }

  all(): Pulse[] {
    return this.buf.slice();
  }

  clear(): void {
    this.buf.length = 0;
  }
}
