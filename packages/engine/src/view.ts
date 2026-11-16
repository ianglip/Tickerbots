/**
 * What a unit can see and do. Controllers (scripted bots and compiled playbooks)
 * only ever touch a match through these two objects, so every unit decides on
 * the same snapshot: R(t), the Street(t), and the player book as of t-1.
 */
import { clamp, divFloor, mulDiv } from './det/fixed.ts';
import type { Rng } from './det/rng.ts';
import type { FundState, Match, PitState, UnitState } from './engine.ts';
import type { Fill, Intent, MemWrite, Order, RadioWrite, Side } from './types.ts';

const PPM = 1_000_000;

export class ActionSink {
  intent: Intent | null = null;
  readonly mem: MemWrite[] = [];
  readonly radio: RadioWrite[] = [];
  /** Optional decision trace (set by compiled playbooks for the debugger). */
  trace: Uint8Array | null = null;

  reset(): void {
    this.intent = null;
    this.mem.length = 0;
    this.radio.length = 0;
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

  post(side: Side, qty: number, off: number, ttl = 0, reduce = false): void {
    this.set(reduce ? { k: 'post', side, qty, off, ttl, reduce } : { k: 'post', side, qty, off, ttl });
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

  /** Say a number on one of the fund's radio channels. Like memory, it is not the unit's one action. */
  say(ch: number, v: number): void {
    this.radio.push({ ch, v });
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

  private get fund(): FundState {
    return this.m.funds[this.u.fund]!;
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
  /** Shares the unit may still add on a side. A unit that may not sell short can only sell what it holds. */
  room(side: Side): number {
    return this.m.room(this.u, side);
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

  // ── News desk: every unit of a fund senses the same readings ──
  /** The latest reading on a channel, -100 (bad for the price) to 100 (good). 0 before the first. */
  signal(ch: number): number {
    return this.fund.sigScore[ch] ?? 0;
  }
  /** How sure the model was of that reading, 0 to 100. */
  signalConf(ch: number): number {
    return this.fund.sigConf[ch] ?? 0;
  }
  /** Ticks since the latest reading on a channel, or -1 when there has been none. */
  signalAge(ch: number): number {
    const at = this.fund.sigAt[ch] ?? -1;
    return at < 0 ? -1 : this.m.t - at;
  }
  /** Readings on a channel so far. */
  signalCount(ch: number): number {
    return this.fund.sigN[ch] ?? 0;
  }

  // ── Radio: what teammates said, as of their last decision ──
  heard(ch: number): number {
    return this.fund.radio[ch] ?? 0;
  }
  /** Ticks since anyone in the fund spoke on a channel, or -1 when nobody has. */
  heardAge(ch: number): number {
    const at = this.fund.radioAt[ch] ?? -1;
    return at < 0 ? -1 : this.m.t - at;
  }
  /** The unit that spoke last on a channel, or -1. */
  heardFrom(ch: number): number {
    return this.fund.radioFrom[ch] ?? -1;
  }

  // ── Account ──
  /** Position value over what the unit is worth, in hundredths (250 = 2.5×). 0 when flat. */
  get leverageX100(): number {
    if (this.u.pos === 0) return 0;
    const eq = this.m.equity(this.u);
    return eq <= 0 ? 99_999 : Math.min(99_999, mulDiv(Math.abs(this.u.pos) * this.pit.r, 100, eq));
  }
  /**
   * How far R can move against the position before the account force-closes it, in basis points.
   * 10_000 when that cannot happen: no position, or an account that never force-closes.
   */
  get liqDistBps(): number {
    const a = this.u.acct;
    const pos = this.u.pos;
    if (!a || a.maintBps <= 0 || pos === 0) return 10_000;
    const r = this.pit.r;
    if (a.isolated) {
      // Only the money set aside for the position stands behind it: its cost over the leverage.
      const set = mulDiv(Math.abs(this.u.costBasis), 10_000, Math.max(1, a.leverageBps));
      if (pos > 0) {
        const stop = mulDiv(divFloor(this.u.costBasis - set, pos), 10_000, Math.max(1, 10_000 - a.maintBps));
        return clamp(mulDiv(r - stop, 10_000, r), 0, 10_000);
      }
      const stop = mulDiv(divFloor(set - this.u.costBasis, -pos), 10_000, 10_000 + a.maintBps);
      return clamp(mulDiv(stop - r, 10_000, r), 0, 10_000);
    }
    if (pos > 0) {
      if (this.u.cash >= 0) return 10_000;
      const stop = mulDiv(divFloor(-this.u.cash, pos), 10_000, Math.max(1, 10_000 - a.maintBps));
      return clamp(mulDiv(r - stop, 10_000, r), 0, 10_000);
    }
    const stop = mulDiv(divFloor(this.u.cash, -pos), 10_000, 10_000 + a.maintBps);
    return clamp(mulDiv(stop - r, 10_000, r), 0, 10_000);
  }
  /** Forced closes this unit has been through. */
  get liquidations(): number {
    return this.u.liqs;
  }

  // ── Perpetual contracts ──
  /** The funding rate now, in parts per million a payment: above zero, longs pay shorts. 0 where no perpetual trades. */
  get fundingPpm(): number {
    return this.m.series.cols[this.pit.col]!.fund?.[this.m.i] ?? 0;
  }
  /** Ticks until the next funding payment (0 on the tick it is made), or -1 where there is none. */
  get fundingIn(): number {
    const every = this.m.params.rules.fundingEvery;
    return every > 0 ? every - 1 - (this.m.i % every) : -1;
  }
  /** Funding this unit has been paid so far, less what it has paid (units). */
  get fundingNet(): number {
    return this.u.funding;
  }
  /**
   * Shares other traders were made to trade over the last n ticks because their accounts closed them
   * by force: above zero is forced buying, below zero forced selling.
   */
  forced(n: number): number {
    const liq = this.m.series.cols[this.pit.col]!.liq;
    if (!liq) return 0;
    let sum = 0;
    for (let k = Math.max(0, this.m.i - n + 1); k <= this.m.i; k++) sum += liq[k]!;
    return sum;
  }

  /** A seeded random word unique to (tick, unit, stream, draw): for mixed strategies. */
  rand(stream: number, draw = 0): number {
    return (this.m.rng as Rng).u32(this.m.t, this.u.id, stream, draw);
  }
}
