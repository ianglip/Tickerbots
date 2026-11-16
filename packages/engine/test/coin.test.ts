/**
 * A coin market's rules: a fee that is a share of the trade's value, a market with no close, funding
 * on a perpetual, isolated margin, reduce-only orders, and the synthetic days that carry a funding
 * rate and waves of forced closes. None of it may change a stock pit: its rules are the defaults.
 */
import { describe, expect, it } from 'vitest';
import {
  type AccountSpec,
  BUY,
  type Controller,
  DEFAULT_PARAMS,
  FillKind,
  type FundConfig,
  idle,
  Match,
  results,
  SELL,
  type SynthSymbol,
  sliceSeries,
  synthSeries,
  withOverrides,
} from '../src/index.ts';
import { MILLION } from './fixtures.ts';
import { checkInvariants } from './invariants.ts';

const COIN = {
  'fees.takerPerShare': 0,
  'fees.rebatePerShare': 0,
  'fees.flattenPerShare': 0,
  'fees.takerPpm': 300,
  'fees.makerPpm': 0,
  'fees.flattenPpm': 300,
  'rules.taperTicks': 0,
  'rules.flattenAtTouch': 1,
  'rules.fundingEvery': 60,
};

const perp = (leverage: number, isolated: boolean): AccountSpec => ({
  leverageBps: leverage * 10_000,
  shorts: true,
  borrowPpb: 0,
  financePpb: 0,
  maintBps: 50,
  liqFeeBps: 50,
  benchTicks: 30,
  perp: true,
  ...(isolated ? { isolated: true } : {}),
});

function coinDay(seed: number, ticks: number, extra: Partial<SynthSymbol> = {}) {
  return synthSeries({
    seed,
    ticks,
    symbols: [
      { symbol: 'BTC', price: 9_700_000, volumePerTick: 16_000, sigmaPpm: 0, volume: 'flat', ...extra },
    ],
  });
}

function solo(controller: Controller, account?: AccountSpec, capital = MILLION): FundConfig {
  return { name: 'you', units: [{ name: 'bot', cls: 'scalper', pit: 0, capital, controller, account }] };
}

function play(series: ReturnType<typeof coinDay>, funds: FundConfig[], over: Record<string, number> = COIN) {
  const m = new Match({
    seed: 5,
    series,
    pits: [{ symbol: 'BTC' }],
    funds,
    params: withOverrides(over),
    record: true,
  });
  while (m.step()) checkInvariants(m);
  return m;
}

/** Buys (or sells) a fixed number of lots on one tick and then holds. */
const once = (side: 1 | -1, qty: number, at = 2): Controller => ({
  decide(v, a) {
    if (v.elapsed === at) a.take(side === 1 ? BUY : SELL, qty, v.half * 40);
  },
});

describe('fees as a share of the trade', () => {
  it('charges the taker 0.03% of what it traded, and nothing a share', () => {
    const m = play(coinDay(1, 30), [solo(once(1, 100))]);
    const u = m.units[0]!;
    const buy = m.rec!.fills.find((f) => f.taker === 0 && f.kind === FillKind.TAKE)!;
    expect(buy.qty).toBe(100);
    // 100 lots at about $970: 0.03% of that is about $29.
    const fee = Math.floor((buy.px * buy.qty * 300) / 1_000_000);
    expect(u.fees).toBe(fee);
    expect(fee).toBeGreaterThan(28 * 10_000);
    expect(fee).toBeLessThan(30 * 10_000);
  });

  it('pays the passive side its share, or charges it one, and keeps the books whole either way', () => {
    const quoter: Controller = { decide: (v, a) => a.quote(v.half, v.half, 50, 50) };
    const maker = (): FundConfig => ({
      name: 'mm',
      units: [{ name: 'mm', cls: 'maker', pit: 0, capital: MILLION, controller: quoter }],
    });
    const day = coinDay(2, 120, { sigmaPpm: 150 });
    const paid = play(day, [maker()], { ...COIN, 'fees.makerPpm': 100 }).units[0]!;
    expect(paid.passiveQty).toBeGreaterThan(0);
    expect(paid.rebates).toBeGreaterThan(0);
    expect(paid.fees).toBe(0);
    const charged = play(day, [maker()], { ...COIN, 'fees.makerPpm': -100 }).units[0]!;
    expect(charged.rebates).toBe(0);
    expect(charged.fees).toBe(paid.rebates);
  });

  it('refuses a rebate that is not below the taker fee', () => {
    expect(() => withOverrides({ ...COIN, 'fees.makerPpm': 300 })).toThrow(/rebate/);
    expect(() => withOverrides({ 'fees.rebatePerShare': 30 })).toThrow(/rebate/);
    // The stock pit's own fees still pass, and so does a coin pit with no rebate at all.
    expect(withOverrides().fees.takerPpm).toBe(0);
    expect(withOverrides(COIN).fees.takerPerShare).toBe(0);
  });
});

describe('a market with no close', () => {
  it('does not wind positions down, and closes what is left at the Street for the taker fee', () => {
    const series = coinDay(3, 40);
    const m = play(series, [solo(once(1, 100))]);
    // No taper: the cap is whole on the last tick but one.
    const cap = new Match({
      seed: 5,
      series,
      pits: [{ symbol: 'BTC' }],
      funds: [solo(idle)],
      params: withOverrides(COIN),
    });
    for (let k = 0; k < 38; k++) cap.step();
    expect(cap.maxPosNow(cap.units[0]!)).toBe(cap.units[0]!.maxPos);
    const stock = new Match({ seed: 5, series, pits: [{ symbol: 'BTC' }], funds: [solo(idle)] });
    for (let k = 0; k < 38; k++) stock.step();
    expect(stock.maxPosNow(stock.units[0]!)).toBeLessThan(stock.units[0]!.maxPos);

    const close = m.rec!.fills.find((f) => f.kind === FillKind.FLATTEN)!;
    expect(close.side).toBe(SELL);
    // Sold at the Street's bid, below the real price: the spread is paid, as a taker would pay it.
    expect(close.px).toBe(m.pits[0]!.bidStreet.best);
    expect(close.px).toBeLessThan(close.r);
    expect(m.units[0]!.closeFees).toBe(Math.floor((close.px * close.qty * 300) / 1_000_000));
    expect(m.units[0]!.pos).toBe(0);
  });

  it('leaves the stock pit closing at the closing price', () => {
    const m = play(coinDay(3, 40), [solo(once(1, 100))], {});
    const close = m.rec!.fills.find((f) => f.kind === FillKind.FLATTEN)!;
    expect(close.px).toBe(close.r);
    expect(m.units[0]!.closeFees).toBe(DEFAULT_PARAMS.fees.flattenPerShare * 100);
  });
});

describe('funding on a perpetual', () => {
  const day = (ppm: number) => coinDay(4, 130, { funding: { basePpm: ppm } });

  it('makes a long pay a rate above zero at each payment, and pays a short the same', () => {
    const long = play(day(1_000), [solo(once(1, 100), perp(5, true))]);
    const short = play(day(1_000), [solo(once(-1, 100), perp(5, true))]);
    // Two payments in 130 ticks (ticks 59 and 119), each 0.1% of 100 lots at $970: about $97.
    const paid = -long.units[0]!.funding;
    expect(paid).toBeGreaterThan(190 * 10_000);
    expect(paid).toBeLessThan(198 * 10_000);
    expect(short.units[0]!.funding).toBe(paid);
    expect(results(long)[0]!.split.funding).toBe(-paid);
  });

  it('turns round when the rate is below zero', () => {
    const long = play(day(-1_000), [solo(once(1, 100), perp(5, true))]);
    expect(long.units[0]!.funding).toBeGreaterThan(190 * 10_000);
  });

  it('pays nothing to a position that is not there on the payment tick', () => {
    // In at tick 60, just after the first payment, and out before the second.
    const inOut: Controller = {
      decide(v, a) {
        if (v.elapsed === 60) a.take(BUY, 100, v.half * 40);
        else if (v.elapsed === 100) a.close();
      },
    };
    expect(play(day(1_000), [solo(inOut, perp(5, true))]).units[0]!.funding).toBe(0);
  });

  it('leaves the coin itself, and every stock account, out of it', () => {
    const spot: AccountSpec = { ...perp(1, false), perp: false, maintBps: 0, shorts: false };
    expect(play(day(1_000), [solo(once(1, 100), spot)]).units[0]!.funding).toBe(0);
    expect(play(day(1_000), [solo(once(1, 100))]).units[0]!.funding).toBe(0);
    // And a perpetual pays nothing in a pit that has no funding.
    expect(play(day(1_000), [solo(once(1, 100), perp(5, true))], {}).units[0]!.funding).toBe(0);
  });

  it('tells a unit the rate and the time to the next payment', () => {
    const seen: [number, number][] = [];
    const watch: Controller = { decide: (v) => void seen.push([v.fundingPpm, v.fundingIn]) };
    play(day(700), [solo(watch, perp(5, true))]);
    expect(seen[0]).toEqual([700, 59]);
    expect(seen[59]).toEqual([700, 0]);
    expect(seen[60]).toEqual([700, 59]);
    // No funding in the pit: no payment is coming.
    const none: number[] = [];
    play(day(700), [solo({ decide: (v) => void none.push(v.fundingIn) })], {});
    expect(none[0]).toBe(-1);
  });
});

describe('margin on a perpetual', () => {
  // A fall of 6% over 30 ticks, from tick 10.
  const fall = () => coinDay(6, 80, { events: [{ at: 10, movePpm: -60_000, ramp: 30 }] });
  // A quarter of what 20× allows: five times the account, with a twentieth of that set aside.
  const QUARTER = 5_154;

  it('isolated: closes the position when the margin set aside is gone, and keeps the rest', () => {
    const m = play(fall(), [solo(once(1, QUARTER), perp(20, true))]);
    const u = m.units[0]!;
    expect(u.liqs).toBe(1);
    const liq = m.rec!.fills.find((f) => f.kind === FillKind.LIQUIDATE)!;
    // The forced close comes about 4.5% under the entry: (1 − 1/20) ÷ (1 − 0.5%).
    // An order this size walks up the Street's ladder: the entry is the average of what it paid.
    const buys = m.rec!.fills.filter((f) => f.kind === FillKind.TAKE && f.taker === 0);
    const entry = buys.reduce((a, f) => a + f.px * f.qty, 0) / buys.reduce((a, f) => a + f.qty, 0);
    const fell = (entry - liq.px) / entry;
    expect(fell).toBeGreaterThan(0.045);
    expect(fell).toBeLessThan(0.05);
    // It cost the margin set aside, about a quarter of the account, and no more.
    const lost = (MILLION - m.equity(u)) / MILLION;
    expect(lost).toBeGreaterThan(0.22);
    expect(lost).toBeLessThan(0.28);
  });

  it('cross: the whole account stands behind the same position, so the same fall does not close it', () => {
    const m = play(fall(), [solo(once(1, QUARTER), perp(20, false))]);
    expect(m.units[0]!.liqs).toBe(0);
  });

  it('gives a lower leverage setting more room', () => {
    const m = play(fall(), [solo(once(1, 1_000), perp(5, true))]);
    expect(m.units[0]!.liqs).toBe(0);
  });

  it('reads the room left the same way the forced close is decided', () => {
    const rooms: number[] = [];
    const watch: Controller = {
      decide(v, a) {
        if (v.elapsed === 2) a.take(BUY, QUARTER, v.half * 40);
        rooms.push(v.liqDistBps);
      },
    };
    const m = play(fall(), [solo(watch, perp(20, true))]);
    expect(rooms[0]).toBe(10_000);
    // Just after the buy: about 4.5% of room. It shrinks as the price falls, to nothing at the close.
    expect(rooms[4]).toBeGreaterThan(400);
    expect(rooms[4]).toBeLessThan(500);
    const at = m.rec!.fills.find((f) => f.kind === FillKind.LIQUIDATE)!.tick;
    expect(rooms[at]!).toBeLessThan(60);
    expect(rooms[at - 5]!).toBeGreaterThan(rooms[at]!);
  });
});

describe('reduce-only orders', () => {
  it('never opens a position, and never closes more than is held', () => {
    let low = 0;
    let high = 0;
    const bot: Controller = {
      decide(v, a) {
        low = Math.min(low, v.pos);
        high = Math.max(high, v.pos);
        if (v.elapsed === 2) a.take(BUY, 100, v.half * 40);
        // Then keep a sell resting just over the price for three times what is held.
        else if (v.elapsed > 4) a.post(SELL, 300, 0, 0, true);
      },
    };
    const m = play(coinDay(7, 200, { sigmaPpm: 200 }), [solo(bot, perp(5, true))]);
    expect(high).toBe(100);
    expect(low).toBe(0);
    expect(m.units[0]!.passiveQty).toBe(100);
  });

  it('is not placed with nothing to close', () => {
    const bot: Controller = { decide: (_v, a) => a.post(SELL, 100, 0, 0, true) };
    const m = play(coinDay(7, 60, { sigmaPpm: 200 }), [solo(bot, perp(5, true))]);
    expect(m.units[0]!.fillCount).toBe(0);
    expect(m.pits[0]!.asks).toHaveLength(0);
  });
});

describe('synthetic coin days', () => {
  it('carry a funding rate that follows its script', () => {
    const s = coinDay(8, 300, {
      funding: {
        basePpm: 500,
        steps: [
          { at: 100, ppm: 1_500 },
          { at: 200, ppm: -500 },
        ],
      },
    });
    const fund = s.cols[0]!.fund!;
    expect(fund[0]).toBe(500);
    expect(fund[50]).toBe(1_000);
    expect(fund[100]).toBe(1_500);
    expect(fund[150]).toBe(500);
    expect(fund[299]).toBe(-500);
  });

  it('lean the rate the way the price has been going, within its cap', () => {
    const up = coinDay(8, 200, { driftPpm: 60, funding: { basePpm: 0, chase: 20, capPpm: 900 } });
    const down = coinDay(8, 200, { driftPpm: -60, funding: { basePpm: 0, chase: 20, capPpm: 900 } });
    expect(up.cols[0]!.fund![199]).toBe(900);
    expect(down.cols[0]!.fund![199]).toBe(-900);
  });

  it('mark a wave of forced closes, and give back the share of the move its script says', () => {
    const s = coinDay(9, 200, {
      events: [{ at: 50, movePpm: -80_000, ramp: 20, forcedPct: 400, rebound: { pct: 50, ticks: 40 } }],
    });
    const c = s.cols[0]!;
    const liq = c.liq!;
    expect(liq[49]).toBe(0);
    // Forced selling while the fall lasts: four times a normal tick's volume, and it is traded volume.
    expect(liq[50]).toBe(-64_000);
    expect(liq[69]).toBe(-64_000);
    expect(c.v[60]!).toBeGreaterThanOrEqual(64_000);
    // It tails off in the four ticks after, and then there is none.
    expect(liq[70]).toBe(-32_000);
    expect(liq[73]).toBe(-8_000);
    expect(liq[74]).toBe(0);
    // Down 8% at the bottom, and half of it back 40 ticks on (there is no noise on this day).
    const pct = (t: number) => (c.r[t]! - c.r[49]!) / c.r[49]!;
    expect(pct(69)).toBeLessThan(-0.076);
    expect(pct(69)).toBeGreaterThan(-0.08);
    expect(pct(110)).toBeLessThan(-0.038);
    expect(pct(110)).toBeGreaterThan(-0.043);
    // A rise that is forced buying is marked the other way.
    const squeeze = coinDay(9, 100, { events: [{ at: 20, movePpm: 50_000, ramp: 10, forcedPct: 300 }] });
    expect(squeeze.cols[0]!.liq![25]).toBe(48_000);
  });

  it('tell a unit how much was forced lately', () => {
    const s = coinDay(9, 120, { events: [{ at: 50, movePpm: -80_000, ramp: 20, forcedPct: 400 }] });
    const seen: number[] = [];
    play(s, [solo({ decide: (v) => void seen.push(v.forced(3)) })]);
    expect(seen[49]).toBe(0);
    expect(seen[50]).toBe(-64_000);
    expect(seen[52]).toBe(-192_000);
    expect(seen[80]).toBe(0);
  });

  it('keep their extra columns through a slice, and a day with none has none', () => {
    const s = coinDay(9, 120, {
      funding: { basePpm: 300 },
      events: [{ at: 50, movePpm: -80_000, ramp: 20, forcedPct: 400 }],
    });
    const cut = sliceSeries(s, 40, 30).cols[0]!;
    expect(cut.fund).toHaveLength(30);
    expect(cut.liq![10]).toBe(-64_000);
    const plain = coinDay(9, 120).cols[0]!;
    expect(plain.fund).toBeUndefined();
    expect(plain.liq).toBeUndefined();
  });

  it('trade the same volume all day when the market never shuts', () => {
    const flat = coinDay(10, 400).cols[0]!.v;
    const u = synthSeries({
      seed: 10,
      ticks: 400,
      symbols: [{ symbol: 'BTC', price: 9_700_000, volumePerTick: 16_000, sigmaPpm: 0 }],
    }).cols[0]!.v;
    const mean = (v: Float64Array, a: number, b: number) => {
      let sum = 0;
      for (let k = a; k < b; k++) sum += v[k]!;
      return sum / (b - a);
    };
    // A stock's day is busiest at its open and close. A coin's is the same all through.
    expect(mean(u, 0, 40)).toBeGreaterThan(2 * mean(u, 180, 220));
    expect(mean(flat, 0, 40) / mean(flat, 180, 220)).toBeGreaterThan(0.9);
    expect(mean(flat, 0, 40) / mean(flat, 180, 220)).toBeLessThan(1.1);
  });
});
