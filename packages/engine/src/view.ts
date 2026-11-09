/**
 * What a unit can see and do. Controllers (scripted bots and compiled playbooks)
 * only ever touch a match through these two objects, so every unit decides on
 * the same snapshot: R(t), the Street(t), and the player book as of t-1.
 */
import { divFloor, mulDiv } from './det/fixed.ts';
import type { Rng } from './det/rng.ts';
import type { Match, PitState, UnitState } from './engine.ts';
import type { Fill, Intent, MemWrite, Order, Side } from './types.ts';

const PPM = 1_000_000;

export class ActionSink {
  intent: Intent | null = null;
  readonly mem: MemWrite[] = [];
  /** Optional decision trace (set by compiled playbooks for the debugger). */
  trace: Uint8Array | null = null;

  reset(): void {
    this.intent = null;
    this.mem.length = 0;
    this.trace = null;
  }

  /** True once an action has been chosen; later actions are ignored (first action wins). */
  get acted(): boolean {
    return this.intent !== null;
  }

  private set(i: Intent): void {
    if (!this.intent) this.intent = i;
  }

  take(side: Side, qty: number, limitOff: number): void {
    this.set({ k: 'take', side, qty, limitOff });
  }

  post(side: Side, qty: number, off: number, ttl = 0): void {
    this.set({ k: 'post', side, qty, off, ttl });
  }

  quote(bidOff: number, askOff: number, bidQty: number, askQty: number, ttl = 0): void {
    this.set({ k: 'quote', bidOff, askOff, bidQty, askQty, ttl });
  }

  cancel(side: Side | 0 = 0): void {
    this.set({ k: 'cancel', side });
  }

  close(pctBps = 10_000, mode: 'take' | 'post' = 'take'): void {
    this.set({ k: 'close', pctBps, mode });
  }

  hold(): void {
    this.set({ k: 'hold' });
  }

  memory(scope: 'unit' | 'fund', slot: number, op: 'set' | 'add', v: number): void {
    this.mem.push({ scope, slot, op, v });
  }
}

export class UnitView {
  private readonly m: Match;
  u!: UnitState;
  pit!: PitState;

  constructor(m: Match) {
    this.m = m;
  }

  bind(u: UnitState): void {
    this.u = u;
    this.pit = this.m.pits[u.pit]!;
  }

  // ── Time ──
  /** Session tick (0 = 09:30:00 ET). */
  get t(): number {
    return this.m.t;
  }
  /** Ticks elapsed in this window. */
  get elapsed(): number {
    return this.m.i;
  }
  get ticksLeft(): number {
    return this.m.ticksLeft;
  }

  // ── Real market ──
  get r(): number {
    return this.pit.r;
  }
  /** R `k` ticks ago (k = 0 is now). Clamped to the start of the window. */
  rLag(k: number): number {
    const n = Math.min(k, this.pit.rCount - 1, this.pit.rHist.length - 1);
    return this.pit.rHist[(this.pit.rCount - 1 - n) % this.pit.rHist.length]!;
  }
  /** Return over the last n ticks in ppm. */
  retPpm(n: number): number {
    const past = this.rLag(n);
    return mulDiv(this.pit.r - past, PPM, past);
  }
  get sigmaPpm(): number {
    return this.pit.sigmaPpm;
  }
  get volEma(): number {
    return this.pit.volEma;
  }
  /** Real VWAP since the window start (units), or R when there was no volume yet. */
  get vwap(): number {
    return this.pit.vwapDen > 0 ? divFloor(this.pit.vwapNum, this.pit.vwapDen) : this.pit.r;
  }
  get stale(): boolean {
    return this.pit.staleTicks > 0;
  }

  // ── Street and book ──
  get half(): number {
    return this.pit.half;
  }
  get streetBid(): number {
    return this.pit.bidStreet.best;
  }
  get streetAsk(): number {
    return this.pit.askStreet.best;
  }
  /** Best resting player order on a side (any fund), or null. */
  best(side: Side): Order | null {
    const book = side === 1 ? this.pit.bids : this.pit.asks;
    return book.length ? book[0]! : null;
  }
  /** Best resting order on a side placed by someone other than this unit's fund. */
  bestOther(side: Side): Order | null {
    const book = side === 1 ? this.pit.bids : this.pit.asks;
    for (const o of book) if (o.fund !== this.u.fund) return o;
    return null;
  }
  /** Shares resting within the top `levels` player price levels of a side. */
  depth(side: Side, levels: number): number {
    const book = side === 1 ? this.pit.bids : this.pit.asks;
    let n = 0;
    let seen = 0;
    let last = -1;
    for (const o of book) {
      if (o.px !== last) {
        seen += 1;
        last = o.px;
        if (seen > levels) break;
      }
      n += o.qty;
    }
    return n;
  }
  myOrders(side?: Side): Order[] {
    const out: Order[] = [];
    for (const book of [this.pit.bids, this.pit.asks]) {
      for (const o of book) if (o.unit === this.u.id && (side === undefined || o.side === side)) out.push(o);
    }
    return out;
  }
  /** Recent fills in this pit, newest last. */
  tape(): readonly Fill[] {
    return this.pit.tape;
  }
  /** Units of other funds standing in this pit. */
  rivalsHere(): number {
    let n = 0;
    for (const v of this.m.units) if (v.pit === this.u.pit && v.fund !== this.u.fund) n += 1;
    return n;
  }

  // ── Self ──
  get pos(): number {
    return this.u.pos;
  }
  get maxPos(): number {
    return this.m.maxPosNow(this.u);
  }
  get clip(): number {
    return this.u.clip;
  }
  get equity(): number {
    return this.m.equity(this.u);
  }
  /** Average entry price of the open position, or 0 when flat. */
  get entryPx(): number {
    return this.u.pos === 0 ? 0 : divFloor(this.u.costBasis, this.u.pos);
  }
  /** Unrealised P&L of the open position vs R (units). */
  get upnl(): number {
    return this.u.pos === 0 ? 0 : this.u.pos * this.pit.r - this.u.costBasis;
  }
  memory(scope: 'unit' | 'fund', slot: number): number {
    const slots = scope === 'unit' ? this.u.mem : this.m.funds[this.u.fund]!.mem;
    return slots[slot] ?? 0;
  }

  /** A seeded random word unique to (tick, unit, stream, draw): for mixed strategies. */
  rand(stream: number, draw = 0): number {
    return (this.m.rng as Rng).u32(this.m.t, this.u.id, stream, draw);
  }
}
