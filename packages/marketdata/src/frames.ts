/**
 * The 5-second frame builder: time-ordered trades, quotes and status messages in,
 * engine `SymbolColumns` out. Pure (no node: imports).
 *
 * Tick k covers [09:30:00 + 5k s, +5 s) ET; an event exactly on a boundary
 * belongs to the later frame. A frame is sealed when an event from a later frame
 * arrives, when `advanceTo()` passes its end (live: wall clock minus a grace
 * delay), or at `finish()`. Sealed frames never change; events that arrive for a
 * sealed frame are counted in `stats.late` and dropped.
 *
 * R (the reference price), in order of preference:
 *  1. the mid of the last quote, when it is two-sided and sane (bid > 0,
 *     ask > bid, spread < 1% of mid) -- only with rSource 'quote';
 *  2. the VWAP of the frame's R-eligible trades;
 *  3. the previous R carried forward, flagged STALE.
 * Frames before the first known R take the pre-open seed (last pre-open print or
 * `seedR`), else the first R of the day; both are flagged STALE.
 */
import {
  BarFlag,
  divRound,
  emptyColumns,
  type FrameSeries,
  type FrameSource,
  Q16_ONE,
  type SymbolColumns,
  TICKS_PER_MINUTE,
} from '@tb/engine';
import {
  classifyTrade,
  defaultListingExchange,
  HALT_STATUS,
  RESUME_STATUS,
  type TradeClass,
} from './conditions.ts';
import { type SessionInfo, TICK_US } from './session.ts';

/** A normalized trade. Prices are units (1/10,000 $). */
export interface Trade {
  /** Epoch microseconds. */
  t: number;
  /** Nanoseconds within the microsecond (0..999), when known. */
  ns?: number;
  /** Exchange (participant) code; 'V' is IEX. */
  x: string;
  p: number;
  /** Shares. */
  s: number;
  c: readonly string[];
  /** Exchange trade id. */
  i: number;
  /** Tape: 'A' | 'B' | 'C'. */
  z: string;
  /** Historical update status: 'canceled' and 'incorrect' prints are ignored. */
  u?: string;
}

/** A normalized quote. Prices are units; 0 means no active bid/ask. */
export interface Quote {
  t: number;
  ns?: number;
  bx: string;
  bp: number;
  bs: number;
  ax: string;
  ap: number;
  as: number;
  c: readonly string[];
  z: string;
}

/** A trading-status message (Alpaca `sc` codes: CTA '2'/'3', UTP 'H'/'P'/'Q'/'T'). */
export interface Status {
  t: number;
  sc: string;
  rc?: string;
}

/** A known halt, in epoch ms, [fromMs, toMs). */
export interface HaltWindow {
  fromMs: number;
  toMs: number;
}

export type RSource = 'quote' | 'trade';

/**
 * What to do with the listing market's closing-cross print, which is stamped at
 * or after the session end and so lies outside every frame:
 *  - 'none': ignore it;
 *  - 'flag': set CLOSE on the last frame (if still unsealed);
 *  - 'fold': also fold its price and volume into the last frame.
 */
export type ClosingMode = 'none' | 'flag' | 'fold';

export interface FrameBuilderOptions {
  session: SessionInfo;
  symbol?: string;
  /** Volume scale, Q16 (65536 = the observed volume is the whole market). */
  vs?: number | ((tick: number) => number);
  /** 'quote' (default): quote mid first; 'trade': trade VWAP only (quotes still fill bid/ask). */
  rSource?: RSource;
  /** Odd lots may set R (default true). They always count toward volume. */
  oddLotsSetR?: boolean;
  /** Caller-provided halts (e.g. a curated halts list). */
  halts?: readonly HaltWindow[];
  closing?: ClosingMode;
  /** How long after the session end a closing-cross print is accepted (default 10 min). */
  closeGraceMs?: number;
  /** A quote is sane when its spread is below this many bps of the mid (default 100 = 1%). */
  maxSpreadBps?: number;
  /** Initial R carried into the first frames (e.g. the previous close). */
  seedR?: number;
  /** Venue whose opening/closing prints set OPEN/CLOSE; default by tape (N, P, Q); null = any venue. */
  listingExchange?: string | null;
}

export interface BuilderStats {
  trades: number;
  /** Trades that set R/OHLC/VWAP. */
  rTrades: number;
  /** Trades counted in volume. */
  volTrades: number;
  quotes: number;
  statuses: number;
  /** Events for frames that were already sealed. */
  late: number;
  /** Trades after the session end (other than an accepted closing cross). */
  outside: number;
  canceled: number;
  preOpen: number;
  /** Quotes older than the quote already applied. */
  staleQuotes: number;
  /** Prints by unknown condition code (treated as not R-eligible). */
  unknown: Record<string, number>;
}

export class FrameBuilder {
  readonly session: SessionInfo;
  readonly symbol: string;
  readonly cols: SymbolColumns;
  readonly stats: BuilderStats = {
    trades: 0,
    rTrades: 0,
    volTrades: 0,
    quotes: 0,
    statuses: 0,
    late: 0,
    outside: 0,
    canceled: 0,
    preOpen: 0,
    staleQuotes: 0,
    unknown: {},
  };

  private readonly ticks: number;
  private readonly openUs: number;
  private readonly graceEndUs: number;
  private readonly vsAt: (tick: number) => number;
  private readonly rSource: RSource;
  private readonly oddLotsSetR: boolean;
  private readonly closing: ClosingMode;
  private readonly maxSpreadBps: number;
  private readonly halts: readonly HaltWindow[];
  private readonly listing: string | null | undefined;

  /** Index of the open (unsealed) frame = number of sealed frames. */
  private cur = 0;
  private begun = false;
  private fN = 0;
  private fV = 0;
  private fRs = 0;
  private fPv = 0;
  private fPvBig: bigint | null = null;
  private fO = 0;
  private fH = 0;
  private fL = 0;
  private fC = 0;
  private fFlags = 0;

  private lastR = 0;
  private seedPx = 0;
  private firstR = -1;
  private bid = 0;
  private ask = 0;
  private quoteT = Number.NEGATIVE_INFINITY;
  private halted = false;
  private openSeen = false;
  private closeSeen = false;

  constructor(opts: FrameBuilderOptions) {
    this.session = opts.session;
    this.symbol = opts.symbol ?? '';
    this.ticks = opts.session.sessionTicks;
    this.cols = emptyColumns(this.ticks);
    this.openUs = opts.session.openMs * 1_000;
    this.graceEndUs = this.openUs + this.ticks * TICK_US + (opts.closeGraceMs ?? 600_000) * 1_000;
    const vs = opts.vs ?? Q16_ONE;
    this.vsAt = typeof vs === 'number' ? () => vs : vs;
    this.rSource = opts.rSource ?? 'quote';
    this.oddLotsSetR = opts.oddLotsSetR ?? true;
    this.closing = opts.closing ?? 'flag';
    this.maxSpreadBps = opts.maxSpreadBps ?? 100;
    this.halts = opts.halts ?? [];
    this.listing = opts.listingExchange;
    this.lastR = opts.seedR ?? 0;
  }

  /** Number of sealed frames; frames [0, sealed) are final. */
  get sealed(): number {
    return this.cur;
  }

  tickOf(us: number): number {
    return Math.floor((us - this.openUs) / TICK_US);
  }

  addTrade(tr: Trade): void {
    const st = this.stats;
    st.trades++;
    if (tr.u === 'canceled' || tr.u === 'incorrect') {
      st.canceled++;
      return;
    }
    const cls = classifyTrade(tr.c, tr.z, { oddLotsSetR: this.oddLotsSetR });
    if (cls.unknown !== null) st.unknown[cls.unknown] = (st.unknown[cls.unknown] ?? 0) + 1;
    const k = this.tickOf(tr.t);
    if (k < 0) {
      st.preOpen++;
      if (cls.vol && tr.p > 0) this.seedPx = tr.p;
      return;
    }
    if (k >= this.ticks) {
      this.afterClose(tr, cls);
      return;
    }
    if (k < this.cur) {
      st.late++;
      return;
    }
    this.sealBefore(k);
    this.beginFrame();
    if (cls.open && !this.openSeen && this.isListing(tr)) {
      this.openSeen = true;
      this.fFlags |= BarFlag.OPEN;
    }
    // A closing cross can only fall in the last frame (or after the bell; see afterClose).
    if (cls.close && k === this.ticks - 1 && !this.closeSeen && this.isListing(tr)) {
      this.closeSeen = true;
      this.fFlags |= BarFlag.CLOSE;
    }
    this.accumulate(tr, cls);
  }

  addQuote(q: Quote): void {
    this.stats.quotes++;
    const k = this.tickOf(q.t);
    if (k >= this.ticks) {
      // After the close: time has moved on, but post-close quotes must not set the last R.
      this.sealBefore(this.ticks - 1);
      return;
    }
    if (k >= this.cur) {
      this.sealBefore(k);
      this.beginFrame();
    }
    if (q.t < this.quoteT) {
      this.stats.staleQuotes++;
      return;
    }
    // A late quote (its frame already sealed) is still the newest state for later frames.
    this.quoteT = q.t;
    this.bid = q.bp;
    this.ask = q.ap;
  }

  addStatus(s: Status): void {
    this.stats.statuses++;
    const k = this.tickOf(s.t);
    if (k >= this.ticks) return;
    if (k >= 0 && k >= this.cur) {
      this.sealBefore(k);
      this.beginFrame();
    }
    if (HALT_STATUS.has(s.sc)) {
      this.halted = true;
      // In-session (even if late) the halt is in effect for the open frame; a pre-open
      // halt reaches frame 0 through beginFrame() unless that frame already began.
      if (k >= 0 || this.begun) this.fFlags |= BarFlag.HALT;
    } else if (RESUME_STATUS.has(s.sc)) {
      this.halted = false;
    }
  }

  /** Seal every frame that ends at or before `us` (epoch microseconds). */
  advanceTo(us: number): void {
    const ended = Math.min(this.ticks, Math.floor((us - this.openUs) / TICK_US));
    if (ended > this.cur) this.sealBefore(ended);
  }

  /** Seal the whole session and return its columns (leading unknown-R frames back-filled). */
  finish(): SymbolColumns {
    this.sealBefore(this.ticks);
    this.backfillLeading(this.cols, 0, this.ticks);
    return this.cols;
  }

  /** A copy of the sealed frames [from, to), with leading unknown-R frames back-filled. */
  window(from: number, to: number): SymbolColumns {
    if (from < 0 || to > this.cur || from > to)
      throw new Error(`window ${from}..${to} outside sealed 0..${this.cur}`);
    const out = sliceColumns(this.cols, from, to);
    this.backfillLeading(out, 0, to - from);
    return out;
  }

  /**
   * Continue after a restart: adopt previously sealed frames [tick0, tick0 + n)
   * (e.g. read back from the live archive). Frames between them and the next
   * event are sealed as STALE carries, like any other outage.
   */
  resume(src: SymbolColumns, tick0: number, n: number): void {
    if (tick0 < 0 || n < 0 || tick0 + n > this.ticks) throw new Error(`resume ${tick0}+${n} outside session`);
    if (tick0 + n <= this.cur) return;
    const c = this.cols;
    for (const key of COLUMN_KEYS) {
      const dst = c[key];
      const from = src[key];
      for (let j = 0; j < n; j++) dst[tick0 + j] = from[j]!;
    }
    for (let j = 0; j < n; j++) {
      const r = c.r[tick0 + j]!;
      if (r > 0) {
        if (this.firstR < 0 || tick0 + j < this.firstR) this.firstR = tick0 + j;
        this.lastR = r;
      }
    }
    this.cur = tick0 + n;
    this.resetFrame();
  }

  private isListing(tr: Trade): boolean {
    const want = this.listing !== undefined ? this.listing : defaultListingExchange(tr.z);
    return want === null || tr.x === want;
  }

  private afterClose(tr: Trade, cls: TradeClass): void {
    this.sealBefore(this.ticks - 1);
    const accept =
      this.closing !== 'none' &&
      cls.close &&
      tr.t < this.graceEndUs &&
      this.cur === this.ticks - 1 &&
      this.isListing(tr);
    if (!accept) {
      this.stats.outside++;
      return;
    }
    this.beginFrame();
    if (!this.closeSeen) {
      this.closeSeen = true;
      this.fFlags |= BarFlag.CLOSE;
    }
    if (this.closing === 'fold') this.accumulate(tr, cls);
  }

  private accumulate(tr: Trade, cls: TradeClass): void {
    if (cls.vol) {
      this.fV += tr.s;
      this.fN++;
      this.stats.volTrades++;
    }
    if (!cls.r || tr.s <= 0 || tr.p <= 0) return;
    this.stats.rTrades++;
    const p = tr.p;
    if (this.fRs === 0) {
      this.fO = p;
      this.fH = p;
      this.fL = p;
    } else {
      if (p > this.fH) this.fH = p;
      if (p < this.fL) this.fL = p;
    }
    this.fC = p;
    this.fRs += tr.s;
    if (this.fPvBig !== null) {
      this.fPvBig += BigInt(p) * BigInt(tr.s);
      return;
    }
    const prod = p * tr.s;
    const next = this.fPv + prod;
    if (Number.isSafeInteger(prod) && next <= MAX_EXACT_PV) this.fPv = next;
    else this.fPvBig = BigInt(this.fPv) + BigInt(p) * BigInt(tr.s);
  }

  private frameVwap(): number {
    if (this.fPvBig === null) return divRound(this.fPv, this.fRs);
    const d = BigInt(this.fRs);
    return Number((2n * this.fPvBig + d) / (2n * d));
  }

  private saneMid(): number {
    const b = this.bid;
    const a = this.ask;
    if (b <= 0 || a <= b) return 0;
    if ((a - b) * 20_000 >= this.maxSpreadBps * (a + b)) return 0;
    return divRound(a + b, 2);
  }

  /** The halted state at the start of the open frame applies to the whole frame. */
  private beginFrame(): void {
    if (this.begun) return;
    this.begun = true;
    if (this.halted) this.fFlags |= BarFlag.HALT;
  }

  private sealBefore(k: number): void {
    const end = Math.min(k, this.ticks);
    while (this.cur < end) this.sealCurrent();
  }

  private sealCurrent(): void {
    this.beginFrame();
    const i = this.cur;
    const c = this.cols;
    let flags = this.fFlags;
    const has = this.fRs > 0;
    const vwap = has ? this.frameVwap() : 0;
    let r = this.rSource === 'quote' ? this.saneMid() : 0;
    if (r === 0 && has) r = vwap;
    if (r === 0) {
      r = this.lastR > 0 ? this.lastR : this.seedPx;
      flags |= BarFlag.STALE;
    }
    if (this.halts.length > 0 && this.overlapsHalt(i)) flags |= BarFlag.HALT;
    c.r[i] = r;
    c.o[i] = has ? this.fO : r;
    c.h[i] = has ? this.fH : r;
    c.l[i] = has ? this.fL : r;
    c.c[i] = has ? this.fC : r;
    c.vwap[i] = has ? vwap : r;
    c.v[i] = this.fV;
    c.n[i] = this.fN;
    c.vs[i] = this.vsAt(i);
    c.bid[i] = this.bid;
    c.ask[i] = this.ask;
    c.flags[i] = flags;
    if (r > 0) {
      if (this.firstR < 0) this.firstR = i;
      this.lastR = r;
    }
    this.cur = i + 1;
    this.resetFrame();
  }

  private resetFrame(): void {
    this.begun = false;
    this.fN = 0;
    this.fV = 0;
    this.fRs = 0;
    this.fPv = 0;
    this.fPvBig = null;
    this.fO = 0;
    this.fH = 0;
    this.fL = 0;
    this.fC = 0;
    this.fFlags = 0;
  }

  private overlapsHalt(i: number): boolean {
    const startMs = this.session.openMs + i * 5_000;
    const endMs = startMs + 5_000;
    for (const h of this.halts) if (h.fromMs < endMs && h.toMs > startMs) return true;
    return false;
  }

  private backfillLeading(c: SymbolColumns, from: number, to: number): void {
    if (this.firstR < 0) return;
    const fill = this.cols.r[this.firstR]!;
    for (let i = from; i < to && c.r[i] === 0; i++) {
      c.r[i] = fill;
      c.o[i] = fill;
      c.h[i] = fill;
      c.l[i] = fill;
      c.c[i] = fill;
      c.vwap[i] = fill;
      c.flags[i] = c.flags[i]! | BarFlag.STALE;
    }
  }
}

/** Above this the running sum of price x size switches to BigInt (divRound needs 2n + d to be safe). */
const MAX_EXACT_PV = 2 ** 51;

export const COLUMN_KEYS = ['r', 'o', 'h', 'l', 'c', 'vwap', 'v', 'n', 'vs', 'bid', 'ask', 'flags'] as const;

/** A copy of columns [from, to). */
export function sliceColumns(c: SymbolColumns, from: number, to: number): SymbolColumns {
  return {
    r: c.r.slice(from, to),
    o: c.o.slice(from, to),
    h: c.h.slice(from, to),
    l: c.l.slice(from, to),
    c: c.c.slice(from, to),
    vwap: c.vwap.slice(from, to),
    v: c.v.slice(from, to),
    n: c.n.slice(from, to),
    vs: c.vs.slice(from, to),
    bid: c.bid.slice(from, to),
    ask: c.ask.slice(from, to),
    flags: c.flags.slice(from, to),
  };
}

/** One symbol's time-ordered inputs for a session. */
export interface SymbolFeed {
  symbol: string;
  trades?: Iterable<Trade>;
  quotes?: Iterable<Quote>;
  statuses?: Iterable<Status>;
  vs?: number | ((tick: number) => number);
  halts?: readonly HaltWindow[];
  seedR?: number;
}

export interface BuildSeriesOptions
  extends Omit<FrameBuilderOptions, 'session' | 'symbol' | 'vs' | 'halts' | 'seedR'> {
  session: SessionInfo;
  source: FrameSource;
  /** Consumed lazily, one symbol at a time, so a day of SIP trades never sits in memory at once. */
  feeds: Iterable<SymbolFeed>;
  onSymbol?: (symbol: string, stats: BuilderStats) => void;
}

/** Build a whole session for a list of symbols. */
export function buildSeries(opts: BuildSeriesOptions): FrameSeries {
  const { session, source, feeds, onSymbol, ...builderOpts } = opts;
  const symbols: string[] = [];
  const cols: SymbolColumns[] = [];
  for (const feed of feeds) {
    const b = new FrameBuilder({
      ...builderOpts,
      session,
      symbol: feed.symbol,
      ...(feed.vs !== undefined ? { vs: feed.vs } : {}),
      ...(feed.halts ? { halts: feed.halts } : {}),
      ...(feed.seedR !== undefined ? { seedR: feed.seedR } : {}),
    });
    feedBuilder(b, feed);
    symbols.push(feed.symbol);
    cols.push(b.finish());
    onSymbol?.(feed.symbol, b.stats);
  }
  return {
    date: session.date,
    source,
    tick0: 0,
    ticks: session.sessionTicks,
    sessionTicks: session.sessionTicks,
    symbols,
    cols,
  };
}

/** Merge a symbol's time-ordered streams into a builder (statuses, then quotes, then trades on ties). */
export function feedBuilder(b: FrameBuilder, feed: Pick<SymbolFeed, 'trades' | 'quotes' | 'statuses'>): void {
  const st = feed.statuses?.[Symbol.iterator]();
  const qt = feed.quotes?.[Symbol.iterator]();
  const tt = feed.trades?.[Symbol.iterator]();
  let s = st?.next();
  let q = qt?.next();
  let t = tt?.next();
  for (;;) {
    const sv = s && !s.done ? s.value : null;
    const qv = q && !q.done ? q.value : null;
    const tv = t && !t.done ? t.value : null;
    if (!sv && !qv && !tv) return;
    if (sv && (!qv || sv.t <= qv.t) && (!tv || sv.t <= tv.t)) {
      b.addStatus(sv);
      s = st!.next();
    } else if (qv && (!tv || qv.t <= tv.t)) {
      b.addQuote(qv);
      q = qt!.next();
    } else {
      b.addTrade(tv!);
      t = tt!.next();
    }
  }
}

export interface MinuteBar {
  /** Minute index from 09:30 (0 = the 09:30 bar). */
  minute: number;
  /** Trade OHLC over the minute's traded frames; 0 when the minute had none. */
  o: number;
  h: number;
  l: number;
  c: number;
  /** Volume-weighted average of the frames' VWAPs; 0 when no traded frames. */
  vwap: number;
  v: number;
  n: number;
  /** Frames in the minute that had R-eligible trades. */
  tradedFrames: number;
}

/**
 * Roll 5-second frames up to 1-minute bars (12 frames each), for validation
 * against vendor 1Min bars. A frame contributes OHLC when it had trades and was
 * not STALE; on trade-only sources (SIP) that is exactly "had R-eligible trades".
 */
export function rollup1m(cols: SymbolColumns, opts: { tick0?: number; ticks?: number } = {}): MinuteBar[] {
  const tick0 = opts.tick0 ?? 0;
  const n = opts.ticks ?? cols.r.length;
  const bars: MinuteBar[] = [];
  let bar: MinuteBar | null = null;
  let num = 0;
  let den = 0;
  const close = () => {
    if (!bar) return;
    bar.vwap = den > 0 ? Math.round(num / den) : bar.c;
    bars.push(bar);
  };
  for (let i = 0; i < n; i++) {
    const minute = Math.floor((tick0 + i) / TICKS_PER_MINUTE);
    if (!bar || bar.minute !== minute) {
      close();
      bar = { minute, o: 0, h: 0, l: 0, c: 0, vwap: 0, v: 0, n: 0, tradedFrames: 0 };
      num = 0;
      den = 0;
    }
    bar.v += cols.v[i]!;
    bar.n += cols.n[i]!;
    const traded = cols.n[i]! > 0 && (cols.flags[i]! & BarFlag.STALE) === 0;
    if (!traded) continue;
    if (bar.tradedFrames === 0) {
      bar.o = cols.o[i]!;
      bar.h = cols.h[i]!;
      bar.l = cols.l[i]!;
    } else {
      if (cols.h[i]! > bar.h) bar.h = cols.h[i]!;
      if (cols.l[i]! < bar.l) bar.l = cols.l[i]!;
    }
    bar.c = cols.c[i]!;
    bar.tradedFrames++;
    num += cols.vwap[i]! * cols.v[i]!;
    den += cols.v[i]!;
  }
  close();
  return bars;
}
