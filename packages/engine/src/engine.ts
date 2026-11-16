/**
 * The match engine: one simultaneous 5-second batch per pit per tick.
 *
 *   1. Market: frame t arrives; R, volatility and volume update; the Street re-centres.
 *   2. Decide: every unit due this tick decides on the same snapshot (R(t), book(t-1)).
 *   3. Takers: bot Take orders, then retail flow, hit book(t-1) + Street(t), water-filled.
 *   4. Sweep: player quotes still through the Street are swept at their own price.
 *   5. Makers: cancels, expiries, then new post-only orders (new crossing posts clear
 *      in a mini single-price cross); they rest for the next batch.
 *   6. Settle: risk charge, maker obligation, end-of-window flatten, hash chain.
 *
 * "The book you saw is the book you trade": a quote placed at t is exposed to the
 * real price jump between t and t+1, so spreads must price volatility.
 */
import { waterfill } from './alloc.ts';
import { ByteWriter } from './det/codec.ts';
import { divFloor, mulDiv, mulDivRound, toCentCeil, toCentFloor } from './det/fixed.ts';
import { chain, xxh32 } from './det/hash.ts';
import { emaStep, isqrt, Q16_ONE } from './det/math.ts';
import { Rng, Stream } from './det/rng.ts';
import { RETAIL_LOTS, RETAIL_LOTS_SUM } from './det/tables.ts';
import { BarFlag, type FrameSeries, scaledVolume } from './feed.ts';
import { DEFAULT_PARAMS, type Params } from './params.ts';
import { consume, newStreetSide, nextLevel, recenter, type StreetSide, streetPx } from './street.ts';
import {
  type AccountSpec,
  ARB,
  BUY,
  CLOSER,
  FEE_SINK,
  type Fill,
  FillKind,
  type Intent,
  type MemWrite,
  type Order,
  RADIO_CHANNELS,
  type RadioWrite,
  RETAIL,
  SELL,
  SIGNAL_CHANNELS,
  type Side,
  type SignalEvent,
  STREET,
  type UnitClass,
} from './types.ts';
import { ActionSink, UnitView } from './view.ts';

export interface Controller {
  /** Called on the unit's cadence. Push at most one action (plus memory writes) into the sink. */
  decide(view: UnitView, act: ActionSink): void;
}

export interface UnitConfig {
  name: string;
  cls: UnitClass;
  /** Index into MatchConfig.pits. */
  pit: number;
  /** Capital slice in units. */
  capital: number;
  controller: Controller;
  /** How the unit's positions are financed. Leave out for the classic account. */
  account?: AccountSpec;
}

export interface FundConfig {
  name: string;
  units: UnitConfig[];
  npc?: boolean;
  /** Readings from the fund's news desk, worked out before the match. Any order; the engine sorts them. */
  signals?: SignalEvent[];
}

export interface PitConfig {
  symbol: string;
  /** Floor for the Street half-spread (units); defaults to params.street.minHalf. */
  baseHalf?: number;
  /** Initial per-tick volatility guess (ppm) before the EMA warms up. */
  sigmaPpm0?: number;
}

export interface MatchConfig {
  seed: number;
  series: FrameSeries;
  pits: PitConfig[];
  funds: FundConfig[];
  params?: Params;
  /** Keep per-tick series and all fills for the viewer. */
  record?: boolean;
}

export interface PitState {
  id: number;
  symbol: string;
  col: number;
  r: number;
  prevR: number;
  /** First reference price of the window. */
  r0: number;
  highR: number;
  lowR: number;
  sigmaPpm: number;
  varPpm2: number;
  volEma: number;
  /** Consolidated-volume estimate of the current tick (shares). */
  lastVol: number;
  half: number;
  baseHalf: number;
  staleTicks: number;
  halted: boolean;
  frozen: boolean;
  bidStreet: StreetSide;
  askStreet: StreetSide;
  /** Player resting orders: bids by price desc, asks by price asc; then age, then id. */
  bids: Order[];
  asks: Order[];
  /** Most recent fills (newest last), capped. */
  tape: Fill[];
  /** Ring of recent R values. */
  rHist: Float64Array;
  rCount: number;
  /** Real VWAP accumulators since the window start (price units × hundreds of shares). */
  vwapNum: number;
  vwapDen: number;
}

export interface UnitState {
  id: number;
  fund: number;
  name: string;
  cls: UnitClass;
  pit: number;
  cadence: number;
  phase: number;
  capital: number;
  maxPos: number;
  clip: number;
  cash: number;
  pos: number;
  /**
   * P&L split (units).
   * equity - capital = spread + swept + take + weather - fees + rebates - closeFees - carry - desk + funding.
   */
  spread: number;
  swept: number;
  take: number;
  weather: number;
  fees: number;
  rebates: number;
  closeFees: number;
  /** Borrow fees on shorts and interest on borrowed money. */
  carry: number;
  /** The news desk's bill for the items its models read. */
  desk: number;
  /** Funding on a perpetual contract: what the unit was paid, less what it paid. */
  funding: number;
  /** The account behind the unit's positions; null for the classic one. */
  acct: AccountSpec | null;
  /** Forced closes so far, and the tick until which the unit sits out after one. */
  liqs: number;
  benchUntil: number;
  passiveQty: number;
  takenQty: number;
  fillCount: number;
  obligTicks: number;
  activeTicks: number;
  /** Shares bought / sold and the cost of the current position (for entry price). */
  costBasis: number;
  mem: number[];
  intent: Intent | null;
  controller: Controller;
}

export interface FundState {
  id: number;
  name: string;
  npc: boolean;
  units: number[];
  capital: number;
  risk: number;
  mem: number[];
  /** News desk: the latest reading on each channel, the tick it arrived (-1 = none yet) and how many so far. */
  sigScore: number[];
  sigConf: number[];
  sigAt: number[];
  sigN: number[];
  /** Index of the next desk reading to deliver. */
  sigNext: number;
  /** Radio: the last value said on each channel, when (-1 = never) and by which unit. */
  radio: number[];
  radioAt: number[];
  radioFrom: number[];
}

/** Counterparties that are not units: retail, the Street, the arb, the closer, the fee sink. */
export interface Pseudo {
  cash: number;
  pos: number;
}

export interface Recording {
  r: Float64Array[];
  streetBid: Float64Array[];
  streetAsk: Float64Array[];
  bestBid: Float64Array[];
  bestAsk: Float64Array[];
  pos: Float64Array[];
  equity: Float64Array[];
  intents: Uint8Array[];
  /** Per unit, per tick: the playbook decision trace (null when the unit did not decide). */
  traces: (Uint8Array | null)[][];
  fills: Fill[];
  /** Everything said on a radio, in order. */
  says: { tick: number; unit: number; ch: number; v: number }[];
  hashes: Uint32Array;
}

export const MEM_SLOTS = 8;
const TAPE_CAP = 64;
const HIST_CAP = 1024;
const PPM = 1_000_000;
const PPB = 1_000_000_000;
const MAX_RISK_Y = 90_000_000;

const INTENT_CODE: Record<Intent['k'], number> = { hold: 1, take: 2, post: 3, quote: 4, cancel: 5, close: 6 };

interface Taker {
  unit: number;
  fund: number;
  side: Side;
  rem: number;
  limit: number;
  key: number;
}

function byBid(a: Order, b: Order): number {
  return b.px - a.px || a.born - b.born || a.id - b.id;
}

function byAsk(a: Order, b: Order): number {
  return a.px - b.px || a.born - b.born || a.id - b.id;
}

export class Match {
  readonly cfg: MatchConfig;
  readonly params: Params;
  readonly series: FrameSeries;
  readonly rng: Rng;
  readonly pits: PitState[] = [];
  readonly units: UnitState[] = [];
  readonly funds: FundState[] = [];
  readonly pseudo = new Map<number, Pseudo>();
  /** Index of the next frame to process. */
  i = 0;
  /** Session tick of the frame being processed. */
  t = 0;
  hash = 0;
  nextOrderId = 1;
  /** Fills of the tick just processed. */
  readonly tickFills: Fill[] = [];
  readonly rec: Recording | null;
  private readonly view: UnitView;
  private readonly sink = new ActionSink();
  private readonly memQueue: { unit: number; w: MemWrite }[] = [];
  private readonly radioQueue: { unit: number; w: RadioWrite }[] = [];
  /** Per fund: its desk readings, sorted by tick. */
  private readonly signals: SignalEvent[][] = [];

  constructor(cfg: MatchConfig) {
    this.cfg = cfg;
    this.params = cfg.params ?? DEFAULT_PARAMS;
    this.series = cfg.series;
    this.rng = new Rng(cfg.seed >>> 0, 0, 0x7b);
    const sp = this.params.street;
    cfg.pits.forEach((pc, id) => {
      const col = this.series.symbols.indexOf(pc.symbol);
      if (col < 0) throw new Error(`symbol ${pc.symbol} not in series`);
      const r0 = this.series.cols[col]!.r[0]!;
      const s0 = pc.sigmaPpm0 ?? 300;
      this.pits.push({
        id,
        symbol: pc.symbol,
        col,
        r: r0,
        prevR: r0,
        r0,
        highR: r0,
        lowR: r0,
        sigmaPpm: s0,
        varPpm2: s0 * s0,
        volEma: scaledVolume(this.series.cols[col]!, 0),
        lastVol: 0,
        half: sp.minHalf,
        baseHalf: pc.baseHalf ?? sp.minHalf,
        staleTicks: 0,
        halted: false,
        frozen: false,
        bidStreet: newStreetSide(-1, sp.levels),
        askStreet: newStreetSide(1, sp.levels),
        bids: [],
        asks: [],
        tape: [],
        rHist: new Float64Array(HIST_CAP),
        rCount: 0,
        vwapNum: 0,
        vwapDen: 0,
      });
    });
    for (const id of [RETAIL, ARB, STREET, CLOSER, FEE_SINK]) this.pseudo.set(id, { cash: 0, pos: 0 });
    cfg.funds.forEach((fc, f) => {
      const fund: FundState = {
        id: f,
        name: fc.name,
        npc: fc.npc ?? false,
        units: [],
        capital: 0,
        risk: 0,
        mem: new Array(MEM_SLOTS).fill(0),
        sigScore: new Array(SIGNAL_CHANNELS).fill(0),
        sigConf: new Array(SIGNAL_CHANNELS).fill(0),
        sigAt: new Array(SIGNAL_CHANNELS).fill(-1),
        sigN: new Array(SIGNAL_CHANNELS).fill(0),
        sigNext: 0,
        radio: new Array(RADIO_CHANNELS).fill(0),
        radioAt: new Array(RADIO_CHANNELS).fill(-1),
        radioFrom: new Array(RADIO_CHANNELS).fill(-1),
      };
      this.signals.push((fc.signals ?? []).slice().sort((a, b) => a.tick - b.tick));
      for (const uc of fc.units) {
        const id = this.units.length;
        const pit = this.pits[uc.pit];
        if (!pit) throw new Error(`unit ${uc.name}: no pit ${uc.pit}`);
        const stats = this.params.classes[uc.cls];
        const acct = uc.account ?? null;
        // Shares the unit's own money buys, times its account's leverage.
        const maxPos = Math.max(1, mulDiv(divFloor(uc.capital, pit.r0), acct?.leverageBps ?? 10_000, 10_000));
        this.units.push({
          id,
          fund: f,
          name: uc.name,
          cls: uc.cls,
          pit: uc.pit,
          cadence: stats.cadence,
          phase: id % stats.cadence,
          capital: uc.capital,
          maxPos,
          clip: Math.max(1, mulDiv(maxPos, stats.clipBps, 10_000)),
          cash: uc.capital,
          pos: 0,
          spread: 0,
          swept: 0,
          take: 0,
          weather: 0,
          fees: 0,
          rebates: 0,
          closeFees: 0,
          carry: 0,
          desk: 0,
          funding: 0,
          acct,
          liqs: 0,
          benchUntil: 0,
          passiveQty: 0,
          takenQty: 0,
          fillCount: 0,
          obligTicks: 0,
          activeTicks: 0,
          costBasis: 0,
          mem: new Array(MEM_SLOTS).fill(0),
          intent: null,
          controller: uc.controller,
        });
        fund.units.push(id);
        fund.capital += uc.capital;
      }
      this.funds.push(fund);
    });
    this.view = new UnitView(this);
    const n = this.series.ticks;
    this.rec = cfg.record
      ? {
          r: this.pits.map(() => new Float64Array(n)),
          streetBid: this.pits.map(() => new Float64Array(n)),
          streetAsk: this.pits.map(() => new Float64Array(n)),
          bestBid: this.pits.map(() => new Float64Array(n)),
          bestAsk: this.pits.map(() => new Float64Array(n)),
          pos: this.units.map(() => new Float64Array(n)),
          equity: this.units.map(() => new Float64Array(n)),
          intents: this.units.map(() => new Uint8Array(n)),
          traces: this.units.map(() => new Array<Uint8Array | null>(n).fill(null)),
          fills: [],
          says: [],
          hashes: new Uint32Array(n),
        }
      : null;
  }

  get done(): boolean {
    return this.i >= this.series.ticks;
  }

  /** Ticks remaining after the current one (0 on the last tick of the window). */
  get ticksLeft(): number {
    return this.series.ticks - 1 - this.i;
  }

  equity(u: UnitState): number {
    return u.cash + u.pos * this.pits[u.pit]!.r;
  }

  fundEquity(f: FundState): number {
    let e = 0;
    for (const id of f.units) e += this.equity(this.units[id]!);
    return e;
  }

  /** Position cap after the end-of-window taper. An account's cap also follows what the unit is worth now. */
  maxPosNow(u: UnitState): number {
    let cap = u.maxPos;
    if (u.acct) {
      const eq = this.equity(u);
      const power = eq <= 0 ? 0 : mulDiv(divFloor(eq, this.pits[u.pit]!.r), u.acct.leverageBps, 10_000);
      cap = Math.min(cap, power);
    }
    const taper = this.params.rules.taperTicks;
    const left = this.ticksLeft;
    return left >= taper ? cap : mulDiv(cap, left, taper);
  }

  run(): this {
    while (this.step()) {
      // keep stepping
    }
    return this;
  }

  step(): boolean {
    if (this.done) return false;
    this.t = this.series.tick0 + this.i;
    this.tickFills.length = 0;
    for (const pit of this.pits) this.updateMarket(pit);
    this.deliverSignals();
    this.decide();
    for (const pit of this.pits) if (!pit.halted && !pit.frozen) this.takers(pit);
    for (const pit of this.pits) if (!pit.halted && !pit.frozen) this.sweep(pit);
    for (const pit of this.pits) this.makers(pit);
    this.settle();
    this.record();
    this.i += 1;
    return true;
  }

  // ── 1. Market ────────────────────────────────────────────────────────────

  private updateMarket(pit: PitState): void {
    const c = this.series.cols[pit.col]!;
    const k = this.i;
    const sp = this.params.street;
    const rules = this.params.rules;
    const r = c.r[k]!;
    const flags = c.flags[k]!;
    if (k > 0) {
      for (const u of this.units) if (u.pit === pit.id && u.pos !== 0) u.weather += u.pos * (r - pit.r);
      const ppm = mulDivRound(r - pit.r, PPM, pit.r);
      pit.varPpm2 = Math.max(1, emaStep(pit.varPpm2, ppm * ppm, rules.sigmaEmaTicks));
      pit.sigmaPpm = isqrt(pit.varPpm2);
      pit.volEma = emaStep(pit.volEma, scaledVolume(c, k), rules.volEmaTicks);
    }
    pit.prevR = k > 0 ? pit.r : r;
    pit.r = r;
    pit.highR = Math.max(pit.highR, r);
    pit.lowR = Math.min(pit.lowR, r);
    pit.rHist[pit.rCount % HIST_CAP] = r;
    pit.rCount += 1;
    pit.lastVol = scaledVolume(c, k);
    const hundreds = divFloor(pit.lastVol, 100);
    pit.vwapNum += c.vwap[k]! * hundreds;
    pit.vwapDen += hundreds;

    pit.staleTicks = (flags & BarFlag.STALE) !== 0 ? pit.staleTicks + 1 : 0;
    pit.halted = (flags & BarFlag.HALT) !== 0;
    pit.frozen = pit.staleTicks >= sp.freezeAfterStale;

    const sigmaHalf = mulDiv(mulDiv(r, pit.sigmaPpm, PPM), sp.kSigmaQ16, Q16_ONE);
    let half = Math.max(sp.minHalf, pit.baseHalf, sigmaHalf);
    if (pit.staleTicks > 0) half += mulDiv(half, sp.staleWidenQ16 * Math.min(pit.staleTicks, 8), Q16_ONE);
    pit.half = half;
    let bestBid = toCentFloor(r - half);
    let bestAsk = toCentCeil(r + half);
    if (bestAsk <= bestBid) bestAsk = bestBid + sp.step;
    if (bestBid <= 0) bestBid = sp.step;
    const baseDepth = Math.max(sp.minDepth, mulDiv(pit.volEma, sp.depthAlphaQ16, Q16_ONE));
    recenter(pit.bidStreet, bestBid, baseDepth, sp);
    recenter(pit.askStreet, bestAsk, baseDepth, sp);
  }

  // ── 2. Decide ────────────────────────────────────────────────────────────

  /** Hand each fund the desk readings that are due, and bill its first unit for them. */
  private deliverSignals(): void {
    const sink = this.pseudo.get(FEE_SINK)!;
    for (const f of this.funds) {
      const evs = this.signals[f.id]!;
      while (f.sigNext < evs.length && evs[f.sigNext]!.tick <= this.t) {
        const ev = evs[f.sigNext]!;
        f.sigNext += 1;
        if (ev.ch >= 0 && ev.ch < SIGNAL_CHANNELS) {
          f.sigScore[ev.ch] = Math.max(-100, Math.min(100, Math.trunc(ev.score)));
          f.sigConf[ev.ch] = Math.max(0, Math.min(100, Math.trunc(ev.conf)));
          f.sigAt[ev.ch] = this.t;
          f.sigN[ev.ch] = f.sigN[ev.ch]! + 1;
        }
        const cost = Math.max(0, Math.trunc(ev.cost ?? 0));
        const payer = this.units[f.units[0] ?? -1];
        if (cost > 0 && payer) {
          payer.cash -= cost;
          payer.desk += cost;
          sink.cash += cost;
        }
      }
    }
  }

  private decide(): void {
    this.memQueue.length = 0;
    this.radioQueue.length = 0;
    for (const u of this.units) {
      u.intent = null;
      const pit = this.pits[u.pit]!;
      if (pit.halted || pit.frozen) continue;
      // A unit that was just force-closed sits out.
      if (this.t < u.benchUntil) continue;
      if ((this.t + u.phase) % u.cadence !== 0) continue;
      this.sink.reset();
      this.view.bind(u);
      u.controller.decide(this.view, this.sink);
      u.intent = this.sink.intent;
      if (this.rec && this.sink.trace) this.rec.traces[u.id]![this.i] = this.sink.trace;
      for (const w of this.sink.mem) this.memQueue.push({ unit: u.id, w });
      for (const w of this.sink.radio) this.radioQueue.push({ unit: u.id, w });
    }
    // Memory writes apply after everyone decided, in unit order.
    for (const { unit, w } of this.memQueue) {
      const slots = w.scope === 'unit' ? this.units[unit]!.mem : this.funds[this.units[unit]!.fund]!.mem;
      if (w.slot < 0 || w.slot >= MEM_SLOTS) continue;
      slots[w.slot] = w.op === 'set' ? w.v : slots[w.slot]! + w.v;
    }
    // So does the radio: teammates hear a value from their next decision on.
    for (const { unit, w } of this.radioQueue) {
      if (w.ch < 0 || w.ch >= RADIO_CHANNELS) continue;
      const f = this.funds[this.units[unit]!.fund]!;
      f.radio[w.ch] = w.v;
      f.radioAt[w.ch] = this.t;
      f.radioFrom[w.ch] = unit;
      if (this.rec) this.rec.says.push({ tick: this.t, unit, ch: w.ch, v: w.v });
    }
  }

  // ── 3. Takers ────────────────────────────────────────────────────────────

  private takers(pit: PitState): void {
    const buys: Taker[] = [];
    const sells: Taker[] = [];
    const r = pit.r;
    for (const u of this.units) {
      if (u.pit !== pit.id || !u.intent) continue;
      let side: Side;
      let qty: number;
      let limit: number;
      const it = u.intent;
      if (it.k === 'take') {
        side = it.side;
        qty = it.qty;
        limit = r + side * it.limitOff;
      } else if (it.k === 'close' && it.mode === 'take' && u.pos !== 0) {
        side = u.pos > 0 ? SELL : BUY;
        qty = mulDiv(Math.abs(u.pos), Math.min(10_000, Math.max(0, it.pctBps)), 10_000);
        limit = r + side * this.params.retail.maxSlipHalves * pit.half;
      } else continue;
      qty = this.clipQty(u, side, qty);
      if (qty <= 0) continue;
      this.selfTradePrevent(pit, u.fund, side, limit);
      const t: Taker = {
        unit: u.id,
        fund: u.fund,
        side,
        rem: qty,
        limit,
        key: this.rng.u32(this.t, u.id, Stream.TIEBREAK),
      };
      (side === BUY ? buys : sells).push(t);
    }
    // Bots act before the crowd: bot takers are matched first, then retail flow.
    if (buys.length) this.matchSide(pit, buys, pit.asks, pit.askStreet, FillKind.TAKE);
    if (sells.length) this.matchSide(pit, sells, pit.bids, pit.bidStreet, FillKind.TAKE);
    const rBuys: Taker[] = [];
    const rSells: Taker[] = [];
    this.retail(pit, rBuys, rSells);
    if (rBuys.length) this.matchSide(pit, rBuys, pit.asks, pit.askStreet, FillKind.TAKE);
    if (rSells.length) this.matchSide(pit, rSells, pit.bids, pit.bidStreet, FillKind.TAKE);
  }

  /** Shares a unit may still add on a side: up to its cap, and no short selling where its account forbids it. */
  room(u: UnitState, side: Side): number {
    const cap = this.maxPosNow(u);
    if (side === BUY) return cap - u.pos;
    return (u.acct && !u.acct.shorts ? 0 : cap) + u.pos;
  }

  /** Clip an order to the unit's clip size and (tapered) position cap. */
  private clipQty(u: UnitState, side: Side, qty: number): number {
    return Math.max(0, Math.min(qty, u.clip, this.room(u, side)));
  }

  /** A fund's new taker cancels the fund's own resting orders it would otherwise hit. */
  private selfTradePrevent(pit: PitState, fund: number, side: Side, limit: number): void {
    const book = side === BUY ? pit.asks : pit.bids;
    for (let j = book.length - 1; j >= 0; j--) {
      const o = book[j]!;
      if (o.fund === fund && (side === BUY ? o.px <= limit : o.px >= limit)) book.splice(j, 1);
    }
  }

  private retail(pit: PitState, buys: Taker[], sells: Taker[]): void {
    const rp = this.params.retail;
    const expectedPerSide = divFloor(mulDiv(pit.volEma, rp.participationPpm, PPM), 2);
    if (expectedPerSide <= 0) return;
    const meanSize = mulDiv(rp.lot, RETAIL_LOTS_SUM, RETAIL_LOTS.length);
    const pBps = Math.min(10_000, mulDiv(expectedPerSide, 10_000, rp.slots * meanSize));
    for (const side of [BUY, SELL] as const) {
      for (let s = 0; s < rp.slots; s++) {
        const entity = pit.id * 4_096 + (side === BUY ? 0 : 2_048) + s + 1_000_000;
        const w = this.rng.words(this.t, entity, Stream.RETAIL, 0);
        if (w[0]! >= mulDiv(pBps, 4_294_967_296, 10_000)) continue;
        const lots = RETAIL_LOTS[w[1]! & 63]!;
        const t: Taker = {
          unit: RETAIL,
          fund: -1,
          side,
          rem: lots * rp.lot,
          limit: pit.r + side * rp.maxSlipHalves * pit.half,
          key: w[2]!,
        };
        (side === BUY ? buys : sells).push(t);
      }
    }
  }

  /**
   * Match same-side takers against resting player orders plus the Street ladder,
   * best price first. At each price: takers share by water-filling; resting orders
   * fill oldest first (same-tick orders water-filled), the Street last.
   */
  private matchSide(
    pit: PitState,
    takers: Taker[],
    resting: Order[],
    street: StreetSide,
    kind: number,
  ): void {
    const side = takers[0]!.side;
    let ri = 0;
    let li = nextLevel(street, 0);
    for (;;) {
      const rp = ri < resting.length ? resting[ri]!.px : -1;
      const sp = li >= 0 ? streetPx(street, li) : -1;
      if (rp < 0 && sp < 0) break;
      let p: number;
      if (rp < 0) p = sp;
      else if (sp < 0) p = rp;
      else p = side === BUY ? Math.min(rp, sp) : Math.max(rp, sp);

      const elig: number[] = [];
      for (let k = 0; k < takers.length; k++) {
        const tk = takers[k]!;
        if (tk.rem > 0 && (side === BUY ? tk.limit >= p : tk.limit <= p)) elig.push(k);
      }
      if (elig.length === 0) break;

      let rj = ri;
      let restQty = 0;
      while (rj < resting.length && resting[rj]!.px === p) {
        restQty += resting[rj]!.qty;
        rj += 1;
      }
      const streetQty = sp === p ? street.avail[li]! : 0;
      const supply = restQty + streetQty;
      const alloc = waterfill(
        elig.map((k) => takers[k]!.rem),
        supply,
        elig.map((k) => takers[k]!.key),
      );
      let taken = 0;
      for (const a of alloc) taken += a;

      // Distribute `taken` to makers: resting by age (same-tick groups water-filled), Street last.
      const makerIds: number[] = [];
      const makerQty: number[] = [];
      let left = taken;
      let g = ri;
      while (g < rj && left > 0) {
        let h = g;
        let groupQty = 0;
        while (h < rj && resting[h]!.born === resting[g]!.born) {
          groupQty += resting[h]!.qty;
          h += 1;
        }
        if (left >= groupQty) {
          for (let q = g; q < h; q++) {
            makerIds.push(q);
            makerQty.push(resting[q]!.qty);
          }
          left -= groupQty;
        } else {
          const idx: number[] = [];
          for (let q = g; q < h; q++) idx.push(q);
          const ga = waterfill(
            idx.map((q) => resting[q]!.qty),
            left,
            idx.map((q) => this.rng.u32(this.t, resting[q]!.id, Stream.TIEBREAK, 1)),
          );
          idx.forEach((q, n) => {
            if (ga[n]! > 0) {
              makerIds.push(q);
              makerQty.push(ga[n]!);
            }
          });
          left = 0;
        }
        g = h;
      }
      const streetTake = left;

      // Zip takers with makers into fills.
      let mi = 0;
      let mLeft = makerIds.length ? makerQty[0]! : 0;
      let sLeft = streetTake;
      elig.forEach((k, n) => {
        let need = alloc[n]!;
        const tk = takers[k]!;
        tk.rem -= need;
        while (need > 0) {
          if (mi < makerIds.length) {
            const q = Math.min(need, mLeft);
            const o = resting[makerIds[mi]!]!;
            this.fill(pit, tk.unit, o.unit, o.id, side, p, q, kind);
            o.qty -= q;
            need -= q;
            mLeft -= q;
            if (mLeft === 0) {
              mi += 1;
              mLeft = mi < makerIds.length ? makerQty[mi]! : 0;
            }
          } else {
            const q = Math.min(need, sLeft);
            this.fill(pit, tk.unit, STREET, 0, side, p, q, kind);
            sLeft -= q;
            need -= q;
          }
        }
      });
      if (streetTake > 0) consume(street, li, streetTake);

      if (taken < supply) break; // every eligible taker is satisfied at this price
      ri = rj;
      if (sp === p) li = nextLevel(street, li + 1);
      // Skip filled resting orders lazily; they are compacted below.
    }
    for (let j = resting.length - 1; j >= 0; j--) if (resting[j]!.qty <= 0) resting.splice(j, 1);
  }

  // ── 4. Sweep ─────────────────────────────────────────────────────────────

  private sweep(pit: PitState): void {
    while (pit.bids.length && pit.bids[0]!.px >= pit.askStreet.best) {
      const o = pit.bids.shift()!;
      this.fill(pit, ARB, o.unit, o.id, SELL, o.px, o.qty, FillKind.SWEEP);
    }
    while (pit.asks.length && pit.asks[0]!.px <= pit.bidStreet.best) {
      const o = pit.asks.shift()!;
      this.fill(pit, ARB, o.unit, o.id, BUY, o.px, o.qty, FillKind.SWEEP);
    }
  }

  // ── 5. Makers ────────────────────────────────────────────────────────────

  private makers(pit: PitState): void {
    if (pit.halted || pit.frozen) {
      pit.bids.length = 0;
      pit.asks.length = 0;
      return;
    }
    const t = this.t;
    const removeWhere = (pred: (o: Order) => boolean) => {
      for (const book of [pit.bids, pit.asks]) {
        for (let j = book.length - 1; j >= 0; j--) if (pred(book[j]!)) book.splice(j, 1);
      }
    };
    // Cancels and replacements.
    for (const u of this.units) {
      if (u.pit !== pit.id || !u.intent) continue;
      const it = u.intent;
      if (it.k === 'cancel') removeWhere((o) => o.unit === u.id && (it.side === 0 || o.side === it.side));
      else if (it.k === 'quote') removeWhere((o) => o.unit === u.id);
    }
    // Expiries.
    removeWhere((o) => o.expires >= 0 && o.expires <= t);
    // A reduce-only order follows the position it would close: cut back to it, pulled when there is none.
    for (const book of [pit.bids, pit.asks]) {
      const left = new Map<number, number>();
      for (let j = 0; j < book.length; j++) {
        const o = book[j]!;
        if (!o.reduce) continue;
        const pos = this.units[o.unit]!.pos;
        const closes = left.get(o.unit) ?? Math.max(0, o.side === BUY ? -pos : pos);
        o.qty = Math.min(o.qty, closes);
        left.set(o.unit, closes - o.qty);
      }
      for (let j = book.length - 1; j >= 0; j--) if (book[j]!.qty <= 0) book.splice(j, 1);
    }

    // New post-only orders.
    const fresh: Order[] = [];
    const r = pit.r;
    const half = pit.half;
    const maxOff = this.params.rules.maxOffsetHalves * half;
    const tick = this.params.street.step;
    const add = (u: UnitState, side: Side, off: number, qty: number, ttl: number, reduce = false) => {
      let px = side === BUY ? toCentFloor(r - off) : toCentCeil(r + off);
      if (Math.abs(px - r) > maxOff) return;
      // Post-only: never cross the Street or the resting book.
      if (side === BUY) {
        let cap = pit.askStreet.best - tick;
        if (pit.asks.length) cap = Math.min(cap, pit.asks[0]!.px - tick);
        px = Math.min(px, cap);
      } else {
        let floor = pit.bidStreet.best + tick;
        if (pit.bids.length) floor = Math.max(floor, pit.bids[0]!.px + tick);
        px = Math.max(px, floor);
      }
      if (px <= 0) return;
      const book = side === BUY ? pit.bids : pit.asks;
      let open = 0;
      let count = 0;
      let oldest: Order | null = null;
      for (const o of book) {
        if (o.unit !== u.id) continue;
        open += o.qty;
        count += 1;
        if (!oldest || o.born < oldest.born || (o.born === oldest.born && o.id < oldest.id)) oldest = o;
      }
      for (const o of fresh) {
        if (o.unit === u.id && o.side === side) {
          open += o.qty;
          count += 1;
        }
      }
      if (count >= this.params.rules.maxOrdersPerSide && oldest) {
        book.splice(book.indexOf(oldest), 1);
        open -= oldest.qty;
      }
      let q = Math.min(qty, u.clip, this.room(u, side) - open);
      // A reduce-only order never asks for more than is left to close once the unit's other orders fill.
      if (reduce) q = Math.min(q, (side === BUY ? -u.pos : u.pos) - open);
      if (q <= 0) return;
      const o: Order = {
        id: this.nextOrderId++,
        unit: u.id,
        fund: u.fund,
        pit: pit.id,
        side,
        px,
        qty: q,
        born: t,
        expires: ttl > 0 ? t + ttl : -1,
      };
      if (reduce) o.reduce = true;
      fresh.push(o);
    };
    for (const u of this.units) {
      if (u.pit !== pit.id || !u.intent) continue;
      const it = u.intent;
      if (it.k === 'post') add(u, it.side, it.off, it.qty, it.ttl, it.reduce === true);
      else if (it.k === 'quote') {
        add(u, BUY, it.bidOff, it.bidQty, it.ttl);
        add(u, SELL, it.askOff, it.askQty, it.ttl);
      } else if (it.k === 'close' && it.mode === 'post' && u.pos !== 0) {
        const side = u.pos > 0 ? SELL : BUY;
        add(u, side, 0, mulDiv(Math.abs(u.pos), Math.min(10_000, Math.max(0, it.pctBps)), 10_000), 0);
      }
    }
    this.miniCross(pit, fresh);
    for (const o of fresh) if (o.qty > 0) (o.side === BUY ? pit.bids : pit.asks).push(o);
    pit.bids.sort(byBid);
    pit.asks.sort(byAsk);
    // Anything still crossed (a unit's own aggressive quote, or a self-trade skipped in the
    // cross) is cancelled newest-first, so the book is never crossed between batches.
    while (pit.bids.length && pit.asks.length && pit.bids[0]!.px >= pit.asks[0]!.px) {
      const b = pit.bids[0]!;
      const a = pit.asks[0]!;
      if (b.id > a.id) pit.bids.shift();
      else pit.asks.shift();
    }
  }

  /** New posts from different funds that cross each other clear at one price nearest R. */
  private miniCross(pit: PitState, fresh: Order[]): void {
    const bids = fresh.filter((o) => o.side === BUY).sort(byBid);
    const asks = fresh.filter((o) => o.side === SELL).sort(byAsk);
    if (!bids.length || !asks.length || bids[0]!.px < asks[0]!.px) return;
    // A fund never crosses itself: drop the fund's new ask when it would.
    const prices = [...new Set([...bids, ...asks].map((o) => o.px))].sort((a, b) => a - b);
    let best = -1;
    let bestVol = 0;
    for (const p of prices) {
      let d = 0;
      let s = 0;
      for (const o of bids) if (o.px >= p) d += o.qty;
      for (const o of asks) if (o.px <= p) s += o.qty;
      const v = Math.min(d, s);
      if (v > bestVol || (v === bestVol && v > 0 && Math.abs(p - pit.r) < Math.abs(best - pit.r))) {
        best = p;
        bestVol = v;
      }
    }
    if (bestVol <= 0) return;
    const fillSide = (orders: Order[], better: (o: Order) => boolean): number[] => {
      const out = new Array<number>(orders.length).fill(0);
      let left = bestVol;
      const strict: number[] = [];
      const atP: number[] = [];
      orders.forEach((o, k) => {
        if (better(o)) strict.push(k);
        else if (o.px === best) atP.push(k);
      });
      for (const k of strict) {
        const q = Math.min(orders[k]!.qty, left);
        out[k] = q;
        left -= q;
      }
      const wa = waterfill(
        atP.map((k) => orders[k]!.qty),
        left,
        atP.map((k) => this.rng.u32(this.t, orders[k]!.id, Stream.TIEBREAK, 2)),
      );
      atP.forEach((k, n) => {
        out[k] = wa[n]!;
      });
      return out;
    };
    const bq = fillSide(bids, (o) => o.px > best);
    const aq = fillSide(asks, (o) => o.px < best);
    let ai = 0;
    let aLeft = aq[0] ?? 0;
    bids.forEach((b, k) => {
      let need = bq[k]!;
      while (need > 0 && ai < asks.length) {
        if (aLeft === 0) {
          ai += 1;
          aLeft = aq[ai] ?? 0;
          continue;
        }
        const a = asks[ai]!;
        if (a.fund === b.fund) {
          // Self-trade prevention: skip this pairing; the ask keeps its quantity.
          ai += 1;
          aLeft = aq[ai] ?? 0;
          continue;
        }
        const q = Math.min(need, aLeft);
        this.fill(pit, b.unit, a.unit, a.id, BUY, best, q, FillKind.CROSS);
        b.qty -= q;
        a.qty -= q;
        need -= q;
        aLeft -= q;
      }
    });
  }

  // ── Fills and accounting ─────────────────────────────────────────────────

  private fill(
    pit: PitState,
    taker: number,
    maker: number,
    makerOrder: number,
    side: Side,
    px: number,
    qty: number,
    kind: number,
  ): void {
    if (qty <= 0) return;
    const r = pit.r;
    const fees = this.params.fees;
    const sink = this.pseudo.get(FEE_SINK)!;
    const notional = px * qty;
    const passiveBoth = kind === FillKind.CROSS;
    // Aggressor.
    if (taker >= 0) {
      const u = this.units[taker]!;
      this.move(u, side, px, qty);
      const edge = side * (r - px) * qty;
      if (passiveBoth) this.passiveEdge(u, edge);
      else {
        u.take += edge;
        const fee = fees.takerPerShare * qty + mulDiv(notional, fees.takerPpm, PPM);
        u.fees += fee;
        u.cash -= fee;
        sink.cash += fee;
        u.takenQty += qty;
      }
      u.fillCount += 1;
    } else {
      const p = this.pseudo.get(taker)!;
      p.cash -= side * notional;
      p.pos += side * qty;
    }
    // Passive side.
    const mside = -side as Side;
    if (maker >= 0) {
      const u = this.units[maker]!;
      this.move(u, mside, px, qty);
      this.passiveEdge(u, mside * (r - px) * qty);
      if (!passiveBoth) {
        // A negative `makerPpm` is a fee the passive side pays: it is booked with the fees.
        const share =
          fees.makerPpm >= 0 ? mulDiv(notional, fees.makerPpm, PPM) : -mulDiv(notional, -fees.makerPpm, PPM);
        const reb = fees.rebatePerShare * qty + share;
        if (reb >= 0) u.rebates += reb;
        else u.fees -= reb;
        u.cash += reb;
        sink.cash -= reb;
      }
      u.passiveQty += qty;
      u.fillCount += 1;
    } else {
      const p = this.pseudo.get(maker)!;
      p.cash -= mside * notional;
      p.pos += mside * qty;
    }
    const f: Fill = { tick: this.t, pit: pit.id, taker, maker, makerOrder, side, px, qty, kind, r };
    this.tickFills.push(f);
    pit.tape.push(f);
    if (pit.tape.length > TAPE_CAP) pit.tape.shift();
    if (this.rec) this.rec.fills.push(f);
  }

  private move(u: UnitState, side: Side, px: number, qty: number): void {
    const before = u.pos;
    u.cash -= side * px * qty;
    u.pos += side * qty;
    // Cost basis of the open position (for the entry-price sensor).
    if (before === 0 || Math.sign(before) === side) u.costBasis += side * px * qty;
    else if (Math.sign(u.pos) === Math.sign(before) || u.pos === 0) {
      u.costBasis = u.pos === 0 ? 0 : divFloor(u.costBasis, before) * u.pos;
    } else u.costBasis = u.pos * px;
  }

  private passiveEdge(u: UnitState, edge: number): void {
    if (edge >= 0) u.spread += edge;
    else u.swept += edge;
  }

  // ── 6. Settle ────────────────────────────────────────────────────────────

  private settle(): void {
    const rules = this.params.rules;
    // Risk charge on each fund's net exposure per pit (β-netting across pits comes later).
    for (const f of this.funds) {
      for (const pit of this.pits) {
        let pos = 0;
        for (const id of f.units) if (this.units[id]!.pit === pit.id) pos += this.units[id]!.pos;
        if (pos === 0) continue;
        // A leveraged position can be worth too much to multiply safely; it is at the cap anyway.
        const value = Math.abs(pos) * pit.r;
        const y =
          value > divFloor(Number.MAX_SAFE_INTEGER, Math.max(1, pit.sigmaPpm))
            ? MAX_RISK_Y
            : Math.min(MAX_RISK_Y, mulDiv(value, pit.sigmaPpm, PPM));
        f.risk += mulDiv(y, y, rules.riskDenom);
      }
    }
    // Maker quoting obligation.
    for (const u of this.units) {
      if (u.cls !== 'maker') continue;
      const pit = this.pits[u.pit]!;
      if (pit.halted || pit.frozen) continue;
      u.activeTicks += 1;
      const lim = rules.obligationHalves * pit.half;
      const bid = pit.bids.some((o) => o.unit === u.id && pit.r - o.px <= lim);
      const ask = pit.asks.some((o) => o.unit === u.id && o.px - pit.r <= lim);
      if (bid && ask) u.obligTicks += 1;
    }
    this.carryAndMargin();
    if (this.ticksLeft === 0) this.flatten();
    this.hashTick();
  }

  /**
   * Accounts: charge what holding the position costs this tick, then force-close any unit that is
   * worth less than its account must keep behind the position.
   */
  private carryAndMargin(): void {
    const sink = this.pseudo.get(FEE_SINK)!;
    const every = this.params.rules.fundingEvery;
    const fundingDue = every > 0 && (this.i + 1) % every === 0;
    for (const u of this.units) {
      const a = u.acct;
      if (!a || u.pos === 0) continue;
      const pit = this.pits[u.pit]!;
      const value = Math.abs(u.pos) * pit.r;
      let carry = 0;
      if (u.pos < 0) carry += mulDiv(value, a.borrowPpb, PPB);
      else if (u.cash < 0) carry += mulDiv(-u.cash, a.financePpb, PPB);
      if (carry > 0) {
        u.cash -= carry;
        u.carry += carry;
        sink.cash += carry;
      }
      if (a.perp && fundingDue) {
        const rate = this.series.cols[pit.col]!.fund?.[this.i] ?? 0;
        if (rate !== 0) {
          // A long pays a rate above zero and a short is paid it; below zero it is the other way round.
          const amount = mulDiv(value, Math.abs(rate), PPM);
          const paid = u.pos > 0 === rate > 0 ? amount : -amount;
          u.cash -= paid;
          u.funding -= paid;
          sink.cash += paid;
        }
      }
      if (a.maintBps <= 0 || pit.halted || pit.frozen) continue;
      if (this.marginBehind(u) >= mulDiv(value, a.maintBps, 10_000)) continue;
      // Forced close at R, like the end-of-window flatten, with the account's fee on top.
      for (const book of [pit.bids, pit.asks]) {
        for (let k = book.length - 1; k >= 0; k--) if (book[k]!.unit === u.id) book.splice(k, 1);
      }
      const side: Side = u.pos > 0 ? SELL : BUY;
      const qty = Math.abs(u.pos);
      const closer = this.pseudo.get(CLOSER)!;
      closer.cash -= -side * pit.r * qty;
      closer.pos += -side * qty;
      this.move(u, side, pit.r, qty);
      const fee = mulDiv(value, a.liqFeeBps, 10_000);
      u.closeFees += fee;
      u.cash -= fee;
      sink.cash += fee;
      u.liqs += 1;
      u.benchUntil = this.t + 1 + a.benchTicks;
      const fl: Fill = {
        tick: this.t,
        pit: pit.id,
        taker: u.id,
        maker: CLOSER,
        makerOrder: 0,
        side,
        px: pit.r,
        qty,
        kind: FillKind.LIQUIDATE,
        r: pit.r,
      };
      this.tickFills.push(fl);
      if (this.rec) this.rec.fills.push(fl);
    }
  }

  /**
   * The money standing behind a unit's position. With cross margin that is everything the unit is
   * worth. With isolated margin it is only what was set aside for the position, its cost over the
   * account's leverage, less what the position has lost since.
   */
  marginBehind(u: UnitState): number {
    const a = u.acct;
    if (!a?.isolated) return this.equity(u);
    const set = mulDiv(Math.abs(u.costBasis), 10_000, Math.max(1, a.leverageBps));
    return set + u.pos * this.pits[u.pit]!.r - u.costBasis;
  }

  /** End of window: cancel everything and close all positions, at the closing R or at the Street, plus a fee. */
  private flatten(): void {
    for (const pit of this.pits) {
      pit.bids.length = 0;
      pit.asks.length = 0;
    }
    const fees = this.params.fees;
    const atTouch = this.params.rules.flattenAtTouch !== 0;
    const sink = this.pseudo.get(FEE_SINK)!;
    for (const u of this.units) {
      if (u.pos === 0) continue;
      const pit = this.pits[u.pit]!;
      const side: Side = u.pos > 0 ? SELL : BUY;
      const qty = Math.abs(u.pos);
      // A market with no close has no closing price to meet at: the position crosses to the Street.
      const px = !atTouch ? pit.r : side === SELL ? pit.bidStreet.best : pit.askStreet.best;
      const closer = this.pseudo.get(CLOSER)!;
      closer.cash -= -side * px * qty;
      closer.pos += -side * qty;
      this.move(u, side, px, qty);
      u.take += side * (pit.r - px) * qty;
      const f = fees.flattenPerShare * qty + mulDiv(px * qty, fees.flattenPpm, PPM);
      u.closeFees += f;
      u.cash -= f;
      sink.cash += f;
      const fl: Fill = {
        tick: this.t,
        pit: pit.id,
        taker: u.id,
        maker: CLOSER,
        makerOrder: 0,
        side,
        px,
        qty,
        kind: FillKind.FLATTEN,
        r: pit.r,
      };
      this.tickFills.push(fl);
      if (this.rec) this.rec.fills.push(fl);
    }
  }

  private hashTick(): void {
    const w = new ByteWriter(256);
    w.uvar(this.t);
    for (const pit of this.pits) {
      w.uvar(pit.r);
      w.uvar(pit.bids.length);
      w.uvar(pit.asks.length);
    }
    for (const f of this.tickFills) {
      w.svar(f.taker);
      w.svar(f.maker);
      w.uvar(f.px);
      w.uvar(f.qty);
      w.uvar(f.kind);
    }
    for (const u of this.units) {
      w.svar(u.pos);
      w.svar(u.cash);
    }
    this.hash = chain(this.hash, xxh32(w.finish()));
  }

  private record(): void {
    const rec = this.rec;
    if (!rec) return;
    const k = this.i;
    this.pits.forEach((pit, p) => {
      rec.r[p]![k] = pit.r;
      rec.streetBid[p]![k] = pit.bidStreet.best;
      rec.streetAsk[p]![k] = pit.askStreet.best;
      rec.bestBid[p]![k] = pit.bids.length ? pit.bids[0]!.px : 0;
      rec.bestAsk[p]![k] = pit.asks.length ? pit.asks[0]!.px : 0;
    });
    this.units.forEach((u, n) => {
      rec.pos[n]![k] = u.pos;
      rec.equity[n]![k] = this.equity(u);
      rec.intents[n]![k] = u.intent ? INTENT_CODE[u.intent.k] : 0;
    });
    rec.hashes[k] = this.hash;
  }

  // ── Snapshots (keyframes for scrubbing and crash-resume) ────────────────

  snapshot(): MatchSnapshot {
    return structuredCloneLite({
      i: this.i,
      t: this.t,
      hash: this.hash,
      nextOrderId: this.nextOrderId,
      pits: this.pits,
      units: this.units.map(({ controller: _c, ...rest }) => rest),
      funds: this.funds,
      pseudo: [...this.pseudo.entries()],
    });
  }

  restore(s: MatchSnapshot): void {
    const c = structuredCloneLite(s);
    this.i = c.i;
    this.t = c.t;
    this.hash = c.hash;
    this.nextOrderId = c.nextOrderId;
    this.pits.splice(0, this.pits.length, ...c.pits);
    c.units.forEach((u, n) => {
      Object.assign(this.units[n]!, u);
    });
    this.funds.splice(0, this.funds.length, ...c.funds);
    this.pseudo.clear();
    for (const [k, v] of c.pseudo) this.pseudo.set(k, v);
  }
}

export interface MatchSnapshot {
  i: number;
  t: number;
  hash: number;
  nextOrderId: number;
  pits: PitState[];
  units: Omit<UnitState, 'controller'>[];
  funds: FundState[];
  pseudo: [number, Pseudo][];
}

/** Deep copy of plain data (objects, arrays, typed arrays). Avoids the host structuredClone. */
function structuredCloneLite<T>(v: T): T {
  if (v === null || typeof v !== 'object') return v;
  if (ArrayBuffer.isView(v)) return (v as unknown as Float64Array).slice() as unknown as T;
  if (Array.isArray(v)) return v.map((x) => structuredCloneLite(x)) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = structuredCloneLite(x);
  return out as T;
}
