/**
 * The node catalog: every sensor and action a playbook can use, with its label,
 * help text, unit, class restrictions, unlock tier and implementation. The
 * editor, validator, compiler, reference interpreter and docs all read from here.
 *
 * Sensor values are integers in the sensor's internal unit (see units.ts).
 */
import {
  type ActionSink,
  BUY,
  divFloor,
  type Fill,
  mulDiv,
  type Order,
  RADIO_CHANNELS,
  SELL,
  SIGNAL_CHANNELS,
  type Side,
  type UnitClass,
  type UnitView,
} from '@tb/engine';
import type { ValueUnit } from './units.ts';

/** Returned by quote-based sensors when there is no such quote. Fails any "> x" test. */
export const NONE = -1_000_000_000;
/** Returned by "ticks since" sensors when it has never happened. Fails any "< x" test. */
export const NEVER = 99_999;

/** Tier at which the news-desk sensors unlock. */
export const NEWS_TIER = 6;
/** Tier at which the account sensors (leverage, room before a forced close) unlock. */
export const ACCOUNT_TIER = 7;
/** Tier at which Say nodes and the radio sensors unlock. */
export const RADIO_TIER = 9;
/**
 * The coin markets' tiers come after every stock level's, so a coin level has every part of the stock
 * campaign open. A perpetual's own settings open first, then its funding readings, then forced closes.
 */
export const COIN_TIER = 10;
export const PERP_TIER = 11;
export const FUNDING_TIER = 12;
export const FORCED_TIER = 14;

export type Args = Record<string, number>;

export interface ArgSpec {
  name: string;
  label: string;
  /** `signal` and `radio` are channel pickers: the editor shows them as A–D and 1–4. */
  kind: 'int' | 'side' | 'scope' | 'signal' | 'radio';
  min: number;
  max: number;
  def: number;
}

export type SensorGroup = 'market' | 'book' | 'floor' | 'self' | 'time' | 'desk' | 'team' | 'coin';

export interface SensorDef {
  id: string;
  label: string;
  help: string;
  group: SensorGroup;
  unit: ValueUnit;
  args: ArgSpec[];
  tier: number;
  /** A reading that only a coin market has. A stock level does not list it. */
  coin?: true;
  read: (v: UnitView, a: Args) => number;
}

export interface ParamSpec {
  name: string;
  label: string;
  kind: 'decimal' | 'side' | 'sideOrBoth' | 'mode';
  unit?: ValueUnit | 'factor';
  min?: number;
  max?: number;
  def: string;
  /** For kind 'mode': the allowed values (parsed to their index) and what the editor shows. */
  options?: string[];
  optionLabels?: string[];
  /**
   * A size that can be counted in shares: when the action's `unit` setting is "shares", the value is a
   * whole number of shares up to this many, instead of a percentage of the position cap.
   */
  sharesMax?: number;
  /** The setting is offered from this tier on. Below it the editor leaves it out and the default holds. */
  tier?: number;
}

export type Params = Record<string, number>;

export interface ActionDef {
  id: string;
  label: string;
  help: string;
  classes: UnitClass[];
  tier: number;
  params: ParamSpec[];
  /** Returns false when the action cannot apply now (evaluation then continues). */
  run: (v: UnitView, sink: ActionSink, p: Params) => boolean;
}

const lookback = (def: number, max = 512): ArgSpec => ({
  name: 'n',
  label: 'ticks',
  kind: 'int',
  min: 1,
  max,
  def,
});
const sideArg = (def: Side): ArgSpec => ({ name: 'side', label: 'side', kind: 'side', min: -1, max: 1, def });
const signalArg: ArgSpec = {
  name: 'ch',
  label: 'signal',
  kind: 'signal',
  min: 0,
  max: SIGNAL_CHANNELS - 1,
  def: 0,
};
const radioArg: ArgSpec = {
  name: 'ch',
  label: 'channel',
  kind: 'radio',
  min: 0,
  max: RADIO_CHANNELS - 1,
  def: 0,
};

function sideOf(a: Args): Side {
  return a.side === -1 ? SELL : BUY;
}

function avgR(v: UnitView, n: number): number {
  let sum = 0;
  for (let k = 0; k < n; k++) sum += v.rLag(k);
  return divFloor(sum, n);
}

function hiLo(v: UnitView, n: number): [number, number] {
  if (n <= 0) return [v.pit.highR, v.pit.lowR];
  let hi = v.r;
  let lo = v.r;
  for (let k = 1; k < n; k++) {
    const x = v.rLag(k);
    if (x > hi) hi = x;
    if (x < lo) lo = x;
  }
  return [hi, lo];
}

function myFills(v: UnitView, n: number): { f: Fill; mySide: Side }[] {
  const out: { f: Fill; mySide: Side }[] = [];
  for (const f of v.tape()) {
    if (f.tick <= v.t - n) continue;
    if (f.taker === v.u.id) out.push({ f, mySide: f.side });
    else if (f.maker === v.u.id) out.push({ f, mySide: -f.side as Side });
  }
  return out;
}

function myBest(v: UnitView, side: Side): Order | null {
  let best: Order | null = null;
  for (const o of v.myOrders(side)) if (!best || (side === BUY ? o.px > best.px : o.px < best.px)) best = o;
  return best;
}

export const SENSORS: SensorDef[] = [
  // ── Real market ──
  {
    id: 'ret',
    label: 'Return',
    help: 'How far the real price moved over the last N ticks (5 s each), in basis points.',
    group: 'market',
    unit: 'bps',
    args: [lookback(12)],
    tier: 5,
    read: (v, a) => v.retPpm(a.n!),
  },
  {
    id: 'ma_dist',
    label: 'Distance from average',
    help: 'Real price vs its N-tick moving average, in basis points. Positive = above the average.',
    group: 'market',
    unit: 'bps',
    args: [lookback(60)],
    tier: 5,
    read: (v, a) => {
      const avg = avgR(v, Math.max(2, a.n!));
      return mulDiv(v.r - avg, 1_000_000, avg);
    },
  },
  {
    id: 'range_pos',
    label: 'Range position',
    help: 'Where the real price sits in its N-tick high–low range: 0% at the low, 100% at the high. N = 0 means since the window opened.',
    group: 'market',
    unit: 'pct',
    args: [{ name: 'n', label: 'ticks (0 = window)', kind: 'int', min: 0, max: 512, def: 60 }],
    tier: 5,
    read: (v, a) => {
      const [hi, lo] = hiLo(v, a.n!);
      return hi === lo ? 5_000 : mulDiv(v.r - lo, 10_000, hi - lo);
    },
  },
  {
    id: 'vol',
    label: 'Volatility',
    help: 'Typical real price move per tick (recent average), in basis points.',
    group: 'market',
    unit: 'bps',
    args: [],
    tier: 2,
    read: (v) => v.sigmaPpm,
  },
  {
    id: 'vwap_dist',
    label: 'Distance from VWAP',
    help: 'Real price vs the real volume-weighted average price since the window opened, in basis points.',
    group: 'market',
    unit: 'bps',
    args: [],
    tier: 5,
    read: (v) => mulDiv(v.r - v.vwap, 1_000_000, v.vwap),
  },
  {
    id: 'rvol',
    label: 'Relative volume',
    help: 'Real volume this tick vs its recent average. 100% = normal, 300% = a burst.',
    group: 'market',
    unit: 'pct',
    args: [],
    tier: 5,
    read: (v) => (v.pit.volEma > 0 ? mulDiv(v.pit.lastVol, 10_000, v.pit.volEma) : 10_000),
  },
  // ── Book and tape ──
  {
    id: 'spread',
    label: 'Spread',
    help: 'Best ask minus best bid across the Street and all players, in cents.',
    group: 'book',
    unit: 'cents',
    args: [],
    tier: 1,
    read: (v) => {
      const b = v.best(BUY);
      const s = v.best(SELL);
      const bid = Math.max(v.streetBid, b ? b.px : 0);
      const ask = Math.min(v.streetAsk, s ? s.px : v.streetAsk);
      return ask - bid;
    },
  },
  {
    id: 'imbalance',
    label: 'Book imbalance',
    help: 'Player bids vs asks in the top 2 price levels: +100% all bids, −100% all asks.',
    group: 'book',
    unit: 'pct',
    args: [],
    tier: 2,
    read: (v) => {
      const b = v.depth(BUY, 2);
      const s = v.depth(SELL, 2);
      return b + s > 0 ? mulDiv(b - s, 10_000, b + s) : 0;
    },
  },
  {
    id: 'depth_to',
    label: 'Depth within',
    help: 'Shares you could take on a side within N cents of the real price (players + Street).',
    group: 'book',
    unit: 'shares',
    args: [sideArg(BUY), { name: 'cents', label: 'cents', kind: 'int', min: 1, max: 100, def: 3 }],
    tier: 5,
    read: (v, a) => {
      const buying = sideOf(a) === BUY;
      const lim = a.cents! * 100;
      let n = 0;
      const book = buying ? v.pit.asks : v.pit.bids;
      for (const o of book) {
        if (o.fund === v.u.fund) continue;
        if (buying ? o.px <= v.r + lim : o.px >= v.r - lim) n += o.qty;
      }
      const st = buying ? v.pit.askStreet : v.pit.bidStreet;
      for (let i = 0; i < st.avail.length; i++) {
        const px = st.best + st.dir * i * st.step;
        if (buying ? px > v.r + lim : px < v.r - lim) break;
        n += st.avail[i]!;
      }
      return n;
    },
  },
  {
    id: 'tape_flow',
    label: 'Tape flow',
    help: 'Net aggressive shares over the last N ticks: buyers lifting minus sellers hitting.',
    group: 'book',
    unit: 'shares',
    args: [lookback(12, 60)],
    tier: 3,
    read: (v, a) => {
      let n = 0;
      for (const f of v.tape()) if (f.tick > v.t - a.n! && f.kind === 0) n += f.side * f.qty;
      return n;
    },
  },
  {
    id: 'edge',
    label: 'Stale edge',
    help: 'How far a rival’s best quote is on the wrong side of the real price, in cents. Ask side: real price minus their ask. Positive = free money to take.',
    group: 'book',
    unit: 'cents',
    args: [sideArg(SELL)],
    tier: 3,
    read: (v, a) => {
      if (sideOf(a) === SELL) {
        const o = v.bestOther(SELL);
        return o ? v.r - o.px : NONE;
      }
      const o = v.bestOther(BUY);
      return o ? o.px - v.r : NONE;
    },
  },
  {
    id: 'lot_repeat',
    label: 'Repeated lots',
    help: 'Most prints of one identical size by bots in the last N ticks. A slicing algorithm leaves this fingerprint.',
    group: 'book',
    unit: 'count',
    args: [lookback(24, 60)],
    tier: 5,
    read: (v, a) => {
      const counts = new Map<number, number>();
      let best = 0;
      for (const f of v.tape()) {
        if (f.tick <= v.t - a.n! || f.taker < 0) continue;
        const c = (counts.get(f.qty) ?? 0) + 1;
        counts.set(f.qty, c);
        if (c > best) best = c;
      }
      return best;
    },
  },
  {
    id: 'quote_age',
    label: 'Rival quote age',
    help: 'Ticks since the best rival quote on a side was placed. Old quotes may be stale. −1 if none.',
    group: 'book',
    unit: 'ticks',
    args: [sideArg(SELL)],
    tier: 3,
    read: (v, a) => {
      const o = v.bestOther(sideOf(a));
      return o ? v.t - o.born : -1;
    },
  },
  // ── Floor ──
  {
    id: 'rivals_here',
    label: 'Rivals in pit',
    help: 'Units from other funds trading this pit.',
    group: 'floor',
    unit: 'count',
    args: [],
    tier: 4,
    read: (v) => v.rivalsHere(),
  },
  // ── Self ──
  {
    id: 'position',
    label: 'Position',
    help: 'Your position as a share of your cap: +100% fully long, −100% fully short.',
    group: 'self',
    unit: 'pct',
    args: [],
    tier: 0,
    read: (v) => mulDiv(v.pos, 10_000, Math.max(1, v.u.maxPos)),
  },
  {
    id: 'upnl',
    label: 'Open P&L',
    help: 'Unrealised profit of your open position vs the real price, in basis points of its cost.',
    group: 'self',
    unit: 'bps',
    args: [],
    tier: 0,
    read: (v) => (v.pos === 0 ? 0 : mulDiv(v.upnl, 1_000_000, Math.max(1, Math.abs(v.u.costBasis)))),
  },
  {
    id: 'pnl',
    label: 'Session P&L',
    help: 'Your profit so far this session, in basis points of your capital.',
    group: 'self',
    unit: 'bps',
    args: [],
    tier: 0,
    read: (v) => mulDiv(v.equity - v.u.capital, 1_000_000, v.u.capital),
  },
  {
    id: 'open_orders',
    label: 'Open orders',
    help: 'How many of your orders are resting on a side (0 = both sides).',
    group: 'self',
    unit: 'count',
    args: [{ name: 'side', label: 'side (0 = both)', kind: 'side', min: -1, max: 1, def: 0 }],
    tier: 1,
    read: (v, a) => v.myOrders(a.side === 0 ? undefined : sideOf(a)).length,
  },
  {
    id: 'queue_ahead',
    label: 'Queue ahead',
    help: 'Shares resting ahead of your best order at the same price. −1 if you have none.',
    group: 'self',
    unit: 'shares',
    args: [sideArg(BUY)],
    tier: 5,
    read: (v, a) => {
      const side = sideOf(a);
      const mine = myBest(v, side);
      if (!mine) return -1;
      let n = 0;
      for (const o of side === BUY ? v.pit.bids : v.pit.asks) {
        if (o.px !== mine.px) continue;
        if (o.born < mine.born || (o.born === mine.born && o.id < mine.id)) n += o.qty;
      }
      return n;
    },
  },
  {
    id: 'markout',
    label: 'Markout',
    help: 'Average edge of your fills from the last N ticks, measured at the real price now, in cents. Negative = you are being picked off.',
    group: 'self',
    unit: 'cents',
    args: [lookback(12, 60)],
    tier: 2,
    read: (v, a) => {
      let num = 0;
      let qty = 0;
      for (const { f, mySide } of myFills(v, a.n!)) {
        num += mySide * (v.r - f.px) * f.qty;
        qty += f.qty;
      }
      return qty > 0 ? divFloor(num, qty) : 0;
    },
  },
  {
    id: 'my_age',
    label: 'My quote age',
    help: 'Ticks since your oldest order on a side was placed. −1 if none.',
    group: 'self',
    unit: 'ticks',
    args: [sideArg(BUY)],
    tier: 1,
    read: (v, a) => {
      let age = -1;
      for (const o of v.myOrders(sideOf(a))) age = Math.max(age, v.t - o.born);
      return age;
    },
  },
  {
    id: 'mem',
    label: 'Memory',
    help: 'A memory slot (0–7) for this unit, or shared by your whole fund.',
    group: 'self',
    unit: 'count',
    args: [
      { name: 'scope', label: 'scope (0 unit, 1 fund)', kind: 'scope', min: 0, max: 1, def: 0 },
      { name: 'slot', label: 'slot', kind: 'int', min: 0, max: 7, def: 0 },
    ],
    tier: 4,
    // The evaluator overrides this for unit scope so writes are visible within the same decision.
    read: (v, a) => v.memory(a.scope === 1 ? 'fund' : 'unit', a.slot!),
  },
  {
    id: 'leverage',
    label: 'Leverage',
    help: 'The value of your position divided by what your account is worth. 2× means a 1% move in the price changes your account by 2%. 0 when you hold nothing.',
    group: 'self',
    unit: 'x',
    args: [],
    tier: ACCOUNT_TIER,
    read: (v) => v.leverageX100,
  },
  {
    id: 'liq_dist',
    label: 'Room before forced close',
    help: 'How far the price can still move against your position before your account closes it for you, as a percentage of the price. 100% when that cannot happen.',
    group: 'self',
    unit: 'pct',
    args: [],
    tier: ACCOUNT_TIER,
    read: (v) => v.liqDistBps,
  },
  // ── News desk ──
  {
    id: 'signal',
    label: 'News signal',
    help: 'The latest reading your news desk sent on a signal line: +100 is very good news for the price, −100 very bad. 0 before the first reading.',
    group: 'desk',
    unit: 'count',
    args: [signalArg],
    tier: NEWS_TIER,
    read: (v, a) => v.signal(a.ch!),
  },
  {
    id: 'signal_conf',
    label: 'Signal confidence',
    help: 'How sure the reader was of its latest reading on a signal line, from 0% to 100%.',
    group: 'desk',
    unit: 'pct',
    args: [signalArg],
    tier: NEWS_TIER,
    read: (v, a) => v.signalConf(a.ch!) * 100,
  },
  {
    id: 'signal_age',
    label: 'Signal age',
    help: 'Ticks since the latest reading arrived on a signal line. A very large number if there has been none.',
    group: 'desk',
    unit: 'ticks',
    args: [signalArg],
    tier: NEWS_TIER,
    read: (v, a) => {
      const age = v.signalAge(a.ch!);
      return age < 0 ? NEVER : age;
    },
  },
  // ── Teammates ──
  {
    id: 'heard',
    label: 'Heard on radio',
    help: 'The last number a bot in your fund said on a radio channel. You hear it one decision after it was said. 0 if nobody has spoken.',
    group: 'team',
    unit: 'count',
    args: [radioArg],
    tier: RADIO_TIER,
    read: (v, a) => v.heard(a.ch!),
  },
  {
    id: 'heard_age',
    label: 'Radio silence',
    help: 'Ticks since anyone in your fund spoke on a radio channel. A very large number if nobody has.',
    group: 'team',
    unit: 'ticks',
    args: [radioArg],
    tier: RADIO_TIER,
    read: (v, a) => {
      const age = v.heardAge(a.ch!);
      return age < 0 ? NEVER : age;
    },
  },
  // ── A coin market: perpetual contracts and forced closes ──
  {
    id: 'funding',
    label: 'Funding rate',
    help: 'What a long position on a perpetual pays a short at the next funding payment, in basis points of the position’s value. Below zero, shorts pay longs.',
    group: 'coin',
    unit: 'bps',
    args: [],
    tier: FUNDING_TIER,
    coin: true,
    read: (v) => v.fundingPpm,
  },
  {
    id: 'funding_in',
    label: 'Time to funding',
    help: 'Ticks until the next funding payment. 0 on the tick it is paid. Whoever holds a perpetual on that tick pays or is paid.',
    group: 'coin',
    unit: 'ticks',
    args: [],
    tier: FUNDING_TIER,
    coin: true,
    read: (v) => {
      const left = v.fundingIn;
      return left < 0 ? NEVER : left;
    },
  },
  {
    id: 'forced',
    label: 'Forced closes',
    help: 'Positions of other traders that the exchange closed by force over the last N ticks, as a percentage of a normal tick’s volume. Above zero is forced buying (shorts closed). Below zero is forced selling (longs closed).',
    group: 'coin',
    unit: 'pct',
    args: [lookback(6, 120)],
    tier: FORCED_TIER,
    coin: true,
    read: (v, a) => mulDiv(v.forced(a.n!), 10_000, Math.max(1, v.volEma)),
  },
  // ── Time ──
  {
    id: 'clock',
    label: 'Clock',
    help: 'Ticks since the window opened (1 tick = 5 seconds).',
    group: 'time',
    unit: 'ticks',
    args: [],
    tier: 0,
    read: (v) => v.elapsed,
  },
  {
    id: 'ticks_left',
    label: 'Time left',
    help: 'Ticks until the window closes and positions are flattened.',
    group: 'time',
    unit: 'ticks',
    args: [],
    tier: 0,
    read: (v) => v.ticksLeft,
  },
  {
    id: 'phase',
    label: 'Rhythm',
    help: 'Clock modulo N: 0 once every N ticks. Use it to act on a rhythm (or to spot one).',
    group: 'time',
    unit: 'count',
    args: [lookback(4, 120)],
    tier: 4,
    read: (v, a) => v.elapsed % Math.max(1, a.n!),
  },
];

function qtyFromPct(v: UnitView, sizeBps: number): number {
  return mulDiv(v.u.maxPos, sizeBps, 10_000);
}

/** The shares one order asks for: a count as the player wrote it, or a percentage of the position cap. */
function qtyOf(v: UnitView, p: Params): number {
  return p.unit === 1 ? p.size! : qtyFromPct(v, p.size!);
}

function room(v: UnitView, side: Side): number {
  return v.room(side);
}

/** The most shares one order may ask for when its size is counted in shares. */
export const MAX_ORDER_SHARES = 1_000_000;

const sizeParam = (def: string): ParamSpec => ({
  name: 'size',
  label: 'size',
  kind: 'decimal',
  unit: 'pct',
  min: 0,
  max: 100,
  def,
  sharesMax: MAX_ORDER_SHARES,
});
/** How a size is counted. The first choice is the default, so a ticket without the setting is unchanged. */
const sizeUnitParam: ParamSpec = {
  name: 'unit',
  label: 'size in',
  kind: 'mode',
  def: 'pct',
  options: ['pct', 'shares'],
  optionLabels: ['percent of your cap', 'shares'],
};
const ttlParam: ParamSpec = {
  name: 'ttl',
  label: 'expires after (ticks, 0 = never)',
  kind: 'decimal',
  unit: 'ticks',
  min: 0,
  max: 720,
  def: '0',
};

export const ACTIONS: ActionDef[] = [
  {
    id: 'take',
    label: 'Take',
    help: 'Trade now against resting liquidity. The limit is measured from the Street price (default: pay up to the Street, 0¢ worse) or from the real price (negative = only take quotes better than the real price: sniping). Unfilled shares are cancelled.',
    classes: ['scalper', 'executor', 'strategist'],
    tier: 0,
    params: [
      { name: 'side', label: 'side', kind: 'side', def: 'buy' },
      sizeParam('25'),
      sizeUnitParam,
      {
        name: 'vs',
        label: 'limit measured from',
        kind: 'mode',
        def: 'street',
        options: ['street', 'real'],
        optionLabels: ['the Street price', 'the real price'],
      },
      {
        name: 'limit',
        label: 'limit (cents worse)',
        kind: 'decimal',
        unit: 'cents',
        min: -100,
        max: 100,
        def: '0',
      },
    ],
    run: (v, sink, p) => {
      const side: Side = p.side === -1 ? SELL : BUY;
      const qty = Math.min(qtyOf(v, p), room(v, side));
      if (qty <= 0) return false;
      // limitOff is measured from R: buy limit = R + limitOff, sell limit = R − limitOff.
      const fromStreet = side === BUY ? v.streetAsk - v.r : v.r - v.streetBid;
      sink.take(side, qty, (p.vs === 0 ? fromStreet : 0) + p.limit!);
      return true;
    },
  },
  {
    id: 'post',
    label: 'Post',
    help: 'Rest a passive order N cents behind the real price (negative = in front of it). It waits for takers next tick and stays until filled, cancelled or expired.',
    classes: ['scalper', 'maker', 'executor', 'strategist'],
    tier: 1,
    params: [
      { name: 'side', label: 'side', kind: 'side', def: 'buy' },
      {
        name: 'off',
        label: 'distance behind real price',
        kind: 'decimal',
        unit: 'cents',
        min: -50,
        max: 100,
        def: '1',
      },
      sizeParam('20'),
      sizeUnitParam,
      ttlParam,
      // The first choice is the default, so a ticket without the setting is unchanged.
      {
        name: 'only',
        label: 'the order may',
        kind: 'mode',
        def: 'any',
        options: ['any', 'reduce'],
        optionLabels: ['open or add to a position', 'only reduce a position'],
        tier: PERP_TIER,
      },
    ],
    run: (v, sink, p) => {
      const side: Side = p.side === -1 ? SELL : BUY;
      const reduce = p.only === 1;
      // A reduce-only order closes what is held and nothing more: with nothing to close on its side it is not placed.
      const most = reduce ? Math.max(0, side === BUY ? -v.pos : v.pos) : room(v, side);
      const qty = Math.min(qtyOf(v, p), most);
      if (qty <= 0) return false;
      sink.post(side, qty, p.off!, p.ttl!, reduce);
      return true;
    },
  },
  {
    id: 'quote',
    label: 'Quote',
    help: 'Replace your quotes with a bid and an ask. Measured from the real price, they sit `width` Street half-spreads away, so they widen with volatility. Measured against rivals, each side steps in front of the best rival quote by `improve` cents (but never closer to the real price than `floor` half-spreads), falling back to `width` when no rival is quoting. Both lean against your inventory by `skew`.',
    classes: ['maker'],
    tier: 2,
    params: [
      {
        name: 'vs',
        label: 'price against',
        kind: 'mode',
        def: 'real',
        options: ['real', 'rival'],
        optionLabels: ['the real price', 'the best rival quote'],
      },
      {
        name: 'width',
        label: 'width (× Street half-spread)',
        kind: 'decimal',
        unit: 'factor',
        min: 0,
        max: 20,
        def: '1',
      },
      {
        name: 'improve',
        label: 'step in front of rivals by',
        kind: 'decimal',
        unit: 'cents',
        min: 0,
        max: 20,
        def: '1',
      },
      {
        name: 'floor',
        label: 'never closer than (× Street half-spread)',
        kind: 'decimal',
        unit: 'factor',
        min: 0,
        max: 20,
        def: '0.3',
      },
      { name: 'skew', label: 'inventory skew', kind: 'decimal', unit: 'pct', min: 0, max: 200, def: '50' },
      sizeParam('20'),
      sizeUnitParam,
      ttlParam,
    ],
    run: (v, sink, p) => {
      const qty = qtyOf(v, p);
      if (qty <= 0) return false;
      const w = Math.max(50, mulDiv(v.half, p.width!, 10_000));
      let bidOff = w;
      let askOff = w;
      if (p.vs === 1) {
        // Undercut the rival's offset from the real price *when they posted it*, re-applied to
        // the price now: jumping their stale price instead would land too tight after a move.
        const floor = Math.max(50, mulDiv(v.half, p.floor!, 10_000));
        const rb = v.bestOther(BUY);
        const ra = v.bestOther(SELL);
        if (rb) bidOff = Math.max(floor, v.rLag(v.t - rb.born) - rb.px - p.improve!);
        if (ra) askOff = Math.max(floor, ra.px - v.rLag(v.t - ra.born) - p.improve!);
      }
      const skew = mulDiv(mulDiv(w, v.pos, Math.max(1, v.u.maxPos)), p.skew!, 10_000);
      sink.quote(bidOff + skew, askOff - skew, qty, qty, p.ttl!);
      return true;
    },
  },
  {
    id: 'cancel',
    label: 'Cancel',
    help: 'Pull your resting orders on a side (or both).',
    classes: ['scalper', 'maker', 'executor', 'strategist'],
    tier: 1,
    params: [{ name: 'side', label: 'side', kind: 'sideOrBoth', def: 'both' }],
    run: (v, sink, p) => {
      const side = (p.side ?? 0) as Side | 0;
      if (v.myOrders(side === 0 ? undefined : side).length === 0) return false;
      sink.cancel(side);
      return true;
    },
  },
  {
    id: 'close',
    label: 'Close',
    help: 'Reduce your position by a percentage: by taking now, by posting at the real price, or by posting at the Street price (patient, and it does not undercut makers).',
    classes: ['scalper', 'maker', 'executor', 'strategist'],
    tier: 0,
    params: [
      {
        name: 'pct',
        label: 'percent of position',
        kind: 'decimal',
        unit: 'pct',
        min: 0,
        max: 100,
        def: '100',
      },
      {
        name: 'mode',
        label: 'how',
        kind: 'mode',
        def: 'take',
        options: ['take', 'post', 'street'],
        optionLabels: ['taking now', 'posting at the real price', 'posting at the Street price'],
      },
    ],
    run: (v, sink, p) => {
      if (v.pos === 0) return false;
      if (p.mode === 2) {
        const side: Side = v.pos > 0 ? SELL : BUY;
        const qty = mulDiv(Math.abs(v.pos), p.pct!, 10_000);
        if (qty <= 0) return false;
        sink.post(side, qty, v.half);
        return true;
      }
      sink.close(p.pct!, p.mode === 1 ? 'post' : 'take');
      return true;
    },
  },
  {
    id: 'hold',
    label: 'Hold',
    help: 'Do nothing this tick. Your resting orders stay where they are.',
    classes: ['scalper', 'maker', 'executor', 'strategist'],
    tier: 0,
    params: [],
    run: (_v, sink) => {
      sink.hold();
      return true;
    },
  },
];

export const SENSOR_BY_ID = new Map(SENSORS.map((s) => [s.id, s]));
export const ACTION_BY_ID = new Map(ACTIONS.map((a) => [a.id, a]));

/** Tier at which Memory and Chance nodes unlock. */
export const LOGIC_TIER = 4;
/** Everything unlocked (sandbox). */
export const MAX_TIER = 15;
