import { describe, expect, it } from 'vitest';
import {
  type AccountSpec,
  BUY,
  type Controller,
  FillKind,
  type FundConfig,
  idle,
  Match,
  results,
  SELL,
  type SignalEvent,
  type SynthSymbol,
  synthSeries,
} from '../src/index.ts';
import { MILLION } from './fixtures.ts';
import { checkInvariants } from './invariants.ts';

const FUTURES: AccountSpec = {
  leverageBps: 200_000,
  shorts: true,
  borrowPpb: 0,
  financePpb: 0,
  maintBps: 300,
  liqFeeBps: 5,
  benchTicks: 30,
};
const MARGIN: AccountSpec = {
  leverageBps: 20_000,
  shorts: true,
  borrowPpb: 2_000,
  financePpb: 1_000,
  maintBps: 3_000,
  liqFeeBps: 5,
  benchTicks: 30,
};
const SHARES: AccountSpec = { ...MARGIN, leverageBps: 10_000, maintBps: 0 };
const CASH: AccountSpec = { ...SHARES, shorts: false, borrowPpb: 0, financePpb: 0 };

function day(seed: number, ticks: number, events: SynthSymbol['events'] = [], sigmaPpm = 120) {
  return synthSeries({
    seed,
    ticks,
    symbols: [{ symbol: 'SPY', price: 6_000_000, volumePerTick: 15_000, sigmaPpm, events }],
  });
}

function solo(controller: Controller, account?: AccountSpec, signals?: SignalEvent[]): FundConfig {
  return {
    name: 'you',
    signals,
    units: [{ name: 'bot', cls: 'scalper', pit: 0, capital: MILLION, controller, account }],
  };
}

/** Keeps buying (or selling) until it holds everything its account allows. */
const allIn = (side: 1 | -1): Controller => ({
  decide(v, a) {
    const room = v.maxPos - side * v.pos;
    if (room > 0 && v.elapsed < 60) a.take(side === 1 ? BUY : SELL, room, v.half * 40);
  },
});

function runChecked(m: Match): Match {
  while (m.step()) checkInvariants(m);
  return m;
}

describe('accounts', () => {
  it('scales the position cap with leverage, and leaves a unit with no account exactly as it was', () => {
    const series = day(3, 200);
    const cap = (account?: AccountSpec) =>
      new Match({ seed: 1, series, pits: [{ symbol: 'SPY' }], funds: [solo(idle, account)] }).units[0]!;
    const classic = cap();
    expect(classic.maxPos).toBe(1_666);
    expect(classic.acct).toBeNull();
    expect(cap(SHARES).maxPos).toBe(1_666);
    expect(cap(MARGIN).maxPos).toBe(3_332);
    expect(cap(FUTURES).maxPos).toBe(33_320);
    expect(cap(FUTURES).clip).toBe(8_330);
  });

  it('lets a cash account sell only what it holds', () => {
    const series = day(4, 120);
    const rooms: number[] = [];
    const flip: Controller = {
      decide(v, a) {
        rooms.push(v.room(SELL));
        // Try to sell from the first tick; buy one clip at tick 10; then sell everything it can.
        if (v.elapsed === 10) a.take(BUY, 400, v.half * 40);
        else a.take(SELL, 5_000, v.half * 40);
      },
    };
    const m = new Match({ seed: 2, series, pits: [{ symbol: 'SPY' }], funds: [solo(flip, CASH)] });
    let low = 0;
    while (m.step()) {
      checkInvariants(m);
      low = Math.min(low, m.units[0]!.pos);
    }
    expect(low).toBe(0);
    expect(rooms[0]).toBe(0);
    expect(rooms[11]).toBe(400);
    expect(rooms[12]).toBe(0);
    // A maker on a cash account never rests asks for more shares than it holds.
    let uncovered = 0;
    let quoted = 0;
    const quoter: Controller = {
      decide(v, a) {
        let open = 0;
        for (const o of v.myOrders(SELL)) open += o.qty;
        if (open > v.pos || v.pos < 0) uncovered += 1;
        if (open > 0) quoted += 1;
        a.quote(v.half, v.half, 100, 100);
      },
    };
    runChecked(
      new Match({
        seed: 2,
        series,
        pits: [{ symbol: 'SPY' }],
        funds: [
          {
            name: 'you',
            units: [
              { name: 'mm', cls: 'maker', pit: 0, capital: MILLION, controller: quoter, account: CASH },
            ],
          },
        ],
      }),
    );
    expect(uncovered).toBe(0);
    expect(quoted).toBeGreaterThan(10);
  });

  it('charges a borrow fee on a short and interest on a leveraged long, into their own bucket', () => {
    const series = day(4, 300);
    const run = (side: 1 | -1, account?: AccountSpec) => {
      const m = runChecked(
        new Match({ seed: 2, series, pits: [{ symbol: 'SPY' }], funds: [solo(allIn(side), account)] }),
      );
      return results(m)[0]!;
    };
    const short = run(-1, SHARES);
    // About $1M short for about 300 ticks at 2,000 parts per billion a tick: roughly $600.
    expect(short.split.carry).toBeGreaterThan(400 * 10_000);
    expect(short.split.carry).toBeLessThan(700 * 10_000);
    // Buying shares with your own money borrows nothing.
    expect(run(1, SHARES).split.carry).toBe(0);
    // On margin the second million is borrowed: about $1M at 1,000 parts per billion a tick.
    const long = run(1, MARGIN);
    expect(long.split.carry).toBeGreaterThan(200 * 10_000);
    expect(long.split.carry).toBeLessThan(350 * 10_000);
    // The classic account never pays to hold.
    expect(run(-1).split.carry).toBe(0);
  });

  it('force-closes a futures position when the price runs against it, then benches the unit', () => {
    // A 3% fall over 10 ticks, starting at tick 80.
    const series = day(5, 400, [{ at: 80, movePpm: -30_000, ramp: 10 }]);
    const m = new Match({
      seed: 3,
      series,
      pits: [{ symbol: 'SPY' }],
      funds: [solo(allIn(1), FUTURES)],
      record: true,
    });
    runChecked(m);
    const u = m.units[0]!;
    const liq = m.rec!.fills.filter((f) => f.kind === FillKind.LIQUIDATE);
    expect(liq).toHaveLength(1);
    expect(liq[0]!.tick).toBeGreaterThanOrEqual(80);
    expect(liq[0]!.tick).toBeLessThan(92);
    expect(u.liqs).toBe(1);
    expect(u.pos).toBe(0);
    // Closed out with roughly 3% of the position's value left: 20 × 3% = about 60% of the stake.
    const left = m.equity(u);
    expect(left).toBeLessThan((MILLION * 70) / 100);
    expect(left).toBeGreaterThan((MILLION * 35) / 100);
    expect(results(m)[0]!.units[0]!.liquidations).toBe(1);
    // Benched: no decision for the next 30 ticks.
    const at = liq[0]!.tick;
    for (let k = at + 1; k <= at + 30; k++) expect(m.rec!.intents[0]![k]).toBe(0);
  });

  it('does not force-close the same bet made at a size the account can carry', () => {
    const series = day(5, 400, [{ at: 80, movePpm: -30_000, ramp: 10 }]);
    const quarter: Controller = {
      decide(v, a) {
        if (v.elapsed === 0) a.take(BUY, 8_000, v.half * 40);
      },
    };
    const m = runChecked(
      new Match({ seed: 3, series, pits: [{ symbol: 'SPY' }], funds: [solo(quarter, FUTURES)] }),
    );
    expect(m.units[0]!.liqs).toBe(0);
    expect(results(m)[0]!.pnl).toBeLessThan(0);
  });

  it('stops a losing account from adding: buying power follows what the unit is worth', () => {
    const series = day(6, 300, [{ at: 40, movePpm: -15_000, ramp: 5 }], 0);
    const seen: number[] = [];
    const watcher: Controller = {
      decide(v, a) {
        // One order is at most a clip (a quarter of the cap), so this takes two ticks.
        if (v.pos < 16_000) a.take(BUY, 16_000 - v.pos, v.half * 40);
        seen.push(v.maxPos);
      },
    };
    const m = runChecked(
      new Match({ seed: 4, series, pits: [{ symbol: 'SPY' }], funds: [solo(watcher, FUTURES)] }),
    );
    // Before the fall the cap is the full 20×. Losing 1.5% on 9.6 times its money leaves it about 86%.
    expect(seen[20]).toBeGreaterThan(33_000);
    expect(seen[100]).toBeLessThan(29_500);
    expect(seen[100]).toBeGreaterThan(28_000);
    expect(m.units[0]!.liqs).toBe(0);
  });

  it('reports leverage in use and the distance to a forced close', () => {
    const series = day(7, 120);
    const lev: number[] = [];
    const dist: number[] = [];
    const probe: Controller = {
      decide(v, a) {
        if (v.elapsed < 2) a.take(BUY, 8_330, v.half * 40);
        lev.push(v.leverageX100);
        dist.push(v.liqDistBps);
      },
    };
    runChecked(new Match({ seed: 5, series, pits: [{ symbol: 'SPY' }], funds: [solo(probe, FUTURES)] }));
    expect(lev[0]).toBe(0);
    expect(dist[0]).toBe(10_000);
    // One clip is a quarter of the cap: 5×, and a forced close about 17.5% away.
    expect(lev[1]).toBeGreaterThan(480);
    expect(lev[1]).toBeLessThan(520);
    expect(dist[1]).toBeGreaterThan(1_650);
    expect(dist[1]).toBeLessThan(1_850);
    // Half the cap is 10×; a forced close at 3% is then about 7% away.
    expect(lev[2]).toBeGreaterThan(950);
    expect(lev[2]).toBeLessThan(1_050);
    expect(dist[2]).toBeGreaterThan(650);
    expect(dist[2]).toBeLessThan(760);
  });

  it('replays to the same hash, and resumes from a snapshot with accounts in play', () => {
    const series = day(8, 300, [{ at: 60, movePpm: -30_000, ramp: 8 }]);
    const cfg = () => ({
      seed: 9,
      series,
      pits: [{ symbol: 'SPY' }],
      funds: [solo(allIn(1), FUTURES), { ...solo(allIn(-1), MARGIN), name: 'rival' }],
    });
    const a = new Match(cfg()).run();
    const b = new Match(cfg());
    for (let k = 0; k < 75; k++) b.step();
    const c = new Match(cfg());
    c.restore(b.snapshot());
    c.run();
    expect(c.hash).toBe(a.hash);
    expect(c.units[0]!.liqs).toBe(a.units[0]!.liqs);
    expect(c.units[1]!.carry).toBe(a.units[1]!.carry);
  });
});

describe('news desk signals', () => {
  const signals: SignalEvent[] = [
    { tick: 30, ch: 1, score: 80, conf: 90, cost: 50_000 },
    { tick: 10, ch: 0, score: -40, conf: 55, cost: 20_000 },
    { tick: 12, ch: -1, score: 0, conf: 0, cost: 20_000 },
    { tick: 50, ch: 0, score: 250, conf: 400 },
  ];

  it('delivers each reading on its tick, in tick order, and bills the fund for it', () => {
    const series = day(9, 80);
    const log: string[] = [];
    const reader: Controller = {
      decide(v) {
        log.push(
          `${v.t}:${v.signal(0)}/${v.signalConf(0)}/${v.signalAge(0)}/${v.signalCount(0)}|${v.signal(1)}/${v.signalAge(1)}`,
        );
      },
    };
    const m = runChecked(
      new Match({ seed: 1, series, pits: [{ symbol: 'SPY' }], funds: [solo(reader, undefined, signals)] }),
    );
    expect(log[9]).toBe('9:0/0/-1/0|0/-1');
    expect(log[10]).toBe('10:-40/55/0/1|0/-1');
    expect(log[29]).toBe('29:-40/55/19/1|0/-1');
    expect(log[30]).toBe('30:-40/55/20/1|80/0');
    // Out-of-range numbers are clamped.
    expect(log[50]).toBe('50:100/100/0/2|80/20');
    const res = results(m)[0]!;
    expect(res.split.desk).toBe(90_000);
    expect(res.pnl).toBe(-90_000);
  });

  it('gives a rival fund nothing', () => {
    const series = day(9, 40);
    let seen = 0;
    const rival: Controller = {
      decide(v) {
        seen += Math.abs(v.signal(0)) + v.signalCount(0);
      },
    };
    new Match({
      seed: 1,
      series,
      pits: [{ symbol: 'SPY' }],
      funds: [solo(idle, undefined, signals), { ...solo(rival), name: 'rival' }],
    }).run();
    expect(seen).toBe(0);
  });

  it('lets a bot trade a scripted move it was told about, and beats waiting for the price', () => {
    // Good news at tick 100: the price starts to climb two ticks later, 1.5% over 8 ticks.
    const series = day(10, 300, [{ at: 102, movePpm: 15_000, ramp: 8 }]);
    const onNews: Controller = {
      decide(v, a) {
        if (v.pos === 0 && v.signalAge(0) === 0 && v.signal(0) > 50) a.take(BUY, v.maxPos, v.half * 6);
        else if (v.pos !== 0 && v.signalAge(0) >= 14) a.close();
      },
    };
    const run = (sig?: SignalEvent[]) =>
      results(
        runChecked(
          new Match({ seed: 6, series, pits: [{ symbol: 'SPY' }], funds: [solo(onNews, SHARES, sig)] }),
        ),
      )[0]!;
    const told = run([{ tick: 100, ch: 0, score: 85, conf: 90, cost: 10_000 }]);
    const late = run([{ tick: 112, ch: 0, score: 85, conf: 90, cost: 10_000 }]);
    // One clip is a quarter of its million: 1.5% of that is $3,750 before costs.
    expect(told.pnl).toBeGreaterThan(2_500 * 10_000);
    expect(late.pnl).toBeLessThan(told.pnl / 4);
    expect(run().pnl).toBe(0);
  });
});

describe('radio', () => {
  it('carries a number from one unit of a fund to the other, one decision later, and to no one else', () => {
    const series = day(11, 30);
    const heard: string[] = [];
    const other: number[] = [];
    const talker: Controller = {
      decide(v, a) {
        if (v.elapsed === 5) a.say(2, 4_200);
        if (v.elapsed === 9) a.say(2, -7);
      },
    };
    const listener: Controller = {
      decide(v) {
        heard.push(`${v.heard(2)}/${v.heardAge(2)}/${v.heardFrom(2)}`);
      },
    };
    const eavesdropper: Controller = {
      decide(v) {
        other.push(v.heard(2), v.heardAge(2));
      },
    };
    const m = new Match({
      seed: 1,
      series,
      record: true,
      pits: [{ symbol: 'SPY' }],
      funds: [
        {
          name: 'you',
          units: [
            { name: 'talker', cls: 'scalper', pit: 0, capital: MILLION, controller: talker },
            { name: 'listener', cls: 'maker', pit: 0, capital: MILLION, controller: listener },
          ],
        },
        { ...solo(eavesdropper), name: 'rival' },
      ],
    });
    runChecked(m);
    expect(heard[5]).toBe('0/-1/-1');
    expect(heard[6]).toBe('4200/1/0');
    expect(heard[9]).toBe('4200/4/0');
    expect(heard[10]).toBe('-7/1/0');
    expect(other.every((x, k) => (k % 2 === 0 ? x === 0 : x === -1))).toBe(true);
    expect(m.rec!.says).toEqual([
      { tick: 5, unit: 0, ch: 2, v: 4_200 },
      { tick: 9, unit: 0, ch: 2, v: -7 },
    ]);
  });
});

describe('synthetic moves', () => {
  it('spreads a scripted move over its ramp and lands in the same place as a single jump', () => {
    const quiet = (events: SynthSymbol['events']) => day(12, 60, events, 0).cols[0]!.r;
    const jump = quiet([{ at: 20, movePpm: 20_000 }]);
    const ramp = quiet([{ at: 20, movePpm: 20_000, ramp: 8 }]);
    expect(jump[19]).toBe(6_000_000);
    expect(jump[20]).toBe(6_120_000);
    expect(ramp[20]!).toBeGreaterThan(6_000_000);
    expect(ramp[20]!).toBeLessThan(6_030_000);
    expect(ramp[23]!).toBeLessThan(ramp[27]!);
    // Compounding in steps lands within about ten cents of the single jump.
    expect(Math.abs(ramp[40]! - jump[40]!)).toBeLessThan(2_000);
    // A falling move ramps too, and adds up to the whole move.
    const fall = quiet([{ at: 20, movePpm: -20_003, ramp: 8 }]);
    expect(fall[40]!).toBeLessThan(5_882_000);
    expect(fall[40]!).toBeGreaterThan(5_879_000);
  });
});
