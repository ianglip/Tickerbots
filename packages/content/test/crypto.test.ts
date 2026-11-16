/**
 * The coin levels each tell a story with their numbers: what the starter gets wrong, and which change
 * earns which star. These pin that story, and the sums a coin market's sizes and prices are shown with.
 */
import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_BY_ID,
  accountSpec,
  CAMPAIGN,
  CAMPAIGNS,
  COINS,
  CRYPTO_CAMPAIGN,
  coinPlaces,
  coinPrice,
  coinsToLots,
  evaluateStars,
  LEVEL_BY_ID,
  LEVELS,
  type Loadout,
  levelBots,
  levelDay,
  levelName,
  levelNumber,
  levelsOf,
  leverageStop,
  leverageX100,
  lotsToCoins,
  marketOf,
  nextLevel,
  perpRoomBps,
  previousLevel,
  priceStep,
  runLevel,
  starterLoadout,
  validateLoadout,
} from '../src/index.ts';
import {
  c1Targets,
  c1Trend,
  c2BothWays,
  c3Short,
  c4Coin,
  c4Short,
  c6Maker,
  onPerp,
  onSpot,
  twoBots,
  wave,
} from './cryptoFunds.ts';

const level = (id: string) => LEVEL_BY_ID.get(id)!;
const run = (id: string, fund: Loadout, variant = 0) => runLevel(level(id), fund, variant).metrics;
const stars = (id: string, fund: Loadout): string => {
  expect(validateLoadout(level(id), fund), id).toEqual([]);
  return evaluateStars(level(id), fund, run(id, fund))
    .map((st) => (st.earned ? '★' : '·'))
    .join('');
};
const hidden = (id: string, fund: Loadout) => Array.from({ length: 10 }, (_, k) => run(id, fund, k + 1));

describe('the two campaigns', () => {
  it('keep their levels apart, each numbered from 1', () => {
    expect(levelsOf('stocks').map((l) => l.id)).toEqual(CAMPAIGN.flatMap((ch) => ch.levels.map((l) => l.id)));
    expect(levelsOf('crypto').map((l) => l.id)).toEqual(['C1', 'C2', 'C3', 'C4', 'C5', 'C6']);
    expect(CAMPAIGNS.crypto).toBe(CRYPTO_CAMPAIGN);
    expect(LEVELS).toHaveLength(levelsOf('stocks').length + levelsOf('crypto').length);
    expect(new Set(LEVELS.map((l) => l.id)).size).toBe(LEVELS.length);
    expect(marketOf(level('L3'))).toBe('stocks');
    expect(marketOf(level('C3'))).toBe('crypto');
    expect(levelNumber(level('L10'))).toBe(10);
    expect(levelNumber(level('C1'))).toBe(1);
    expect(levelName(level('C4'))).toBe('Crypto level 4');
    expect(levelName(level('L4'))).toBe('Level 4');
  });

  it('do not run into one another', () => {
    expect(nextLevel(level('L10'))).toBeUndefined();
    expect(previousLevel(level('C1'))).toBeUndefined();
    expect(nextLevel(level('C1'))?.id).toBe('C2');
    expect(previousLevel(level('C6'))?.id).toBe('C5');
  });

  it('give every coin level a coin, the coin pit’s rules, and coin accounts only', () => {
    for (const lv of levelsOf('crypto')) {
      expect(lv.coin?.coin, lv.id).toBe(lv.scenario.synth.symbol);
      expect(lv.params?.['fees.takerPpm'], lv.id).toBe(300);
      expect(lv.scenario.synth.volume, lv.id).toBe('flat');
      for (const bot of levelBots(lv)) {
        for (const id of bot.accounts) expect(ACCOUNT_BY_ID.get(id)?.coin, `${lv.id} ${id}`).toBe(true);
      }
    }
    for (const lv of levelsOf('stocks')) {
      expect(lv.coin, lv.id).toBeUndefined();
      for (const bot of levelBots(lv)) {
        for (const id of bot.accounts) expect(ACCOUNT_BY_ID.get(id)?.coin, `${lv.id} ${id}`).toBeUndefined();
      }
    }
  });
});

describe('coins and lots', () => {
  it('show a size in coins and the price of one coin', () => {
    // 250 lots of a hundredth of a bitcoin, at $970 a lot.
    expect(lotsToCoins(COINS.BTC, 250)).toBe(2.5);
    expect(coinsToLots(COINS.BTC, 2.5)).toBe(250);
    expect(coinPrice(COINS.BTC, 9_700_000)).toBe(97_000);
    expect(coinPrice(COINS.ETH, 2_650_000)).toBe(2_650);
    expect(coinPrice(COINS.SOL, 1_900_000)).toBe(190);
    expect(coinPrice(COINS.DOGE, 2_500_000)).toBe(0.25);
    expect(lotsToCoins(COINS.DOGE, 3)).toBe(3_000);
  });

  it('know the price step: what one cent on a lot is on the coin', () => {
    expect(priceStep(COINS.BTC)).toBe(1);
    expect(priceStep(COINS.ETH)).toBeCloseTo(0.1, 10);
    expect(priceStep(COINS.SOL)).toBe(0.01);
    expect(priceStep(COINS.DOGE)).toBeCloseTo(0.00001, 12);
    expect(coinPlaces(COINS.BTC)).toEqual({ price: 0, size: 2 });
    expect(coinPlaces(COINS.ETH)).toEqual({ price: 1, size: 1 });
    expect(coinPlaces(COINS.SOL)).toEqual({ price: 2, size: 0 });
    expect(coinPlaces(COINS.DOGE)).toEqual({ price: 5, size: 0 });
  });

  it('start every coin level at a price a stock might have, so a step is a small part of it', () => {
    for (const lv of levelsOf('crypto')) {
      const px = levelDay(lv).series.cols[0]!.r[0]!;
      expect(px, lv.id).toBeGreaterThan(1_000_000);
      expect(px, lv.id).toBeLessThan(15_000_000);
    }
  });
});

describe('a perpetual’s settings', () => {
  it('take a leverage from the stops, and a margin mode', () => {
    expect(leverageStop(20)).toBe(20);
    expect(leverageStop(7)).toBe(5);
    expect(leverageStop(1_000)).toBe(50);
    expect(leverageStop(undefined)).toBe(5);
    expect(accountSpec('perp', { leverage: 10, margin: 'cross' })).toMatchObject({
      leverageBps: 100_000,
      perp: true,
      maintBps: 50,
    });
    expect(accountSpec('perp', { leverage: 10, margin: 'cross' })?.isolated).toBeUndefined();
    expect(accountSpec('perp', { leverage: 10, margin: 'isolated' })?.isolated).toBe(true);
    expect(accountSpec('spot')).toMatchObject({ leverageBps: 10_000, shorts: false, maintBps: 0 });
    expect(leverageX100('perp', { leverage: 20 })).toBe(2_000);
    expect(leverageX100('margin')).toBe(200);
  });

  it('say how much room a leverage setting leaves', () => {
    // 20×: about 4.5% against a long, a little less against a short. 5×: about a fifth.
    expect(perpRoomBps(20)).toBeGreaterThan(450);
    expect(perpRoomBps(20)).toBeLessThan(455);
    expect(perpRoomBps(20, 'short')).toBeGreaterThan(445);
    expect(perpRoomBps(20, 'short')).toBeLessThan(450);
    expect(perpRoomBps(5)).toBeGreaterThan(1_950);
    expect(perpRoomBps(50)).toBeLessThan(160);
    expect(perpRoomBps(1)).toBe(10_000);
  });

  it('are held to the level: its ceiling, the stops, and a bot starts with them', () => {
    const lv = level('C2');
    const start = starterLoadout(lv);
    expect(start.bots[0]).toMatchObject({ account: 'perp', leverage: 20, margin: 'isolated' });
    const with_ = (over: object): Loadout => ({ ...start, bots: [{ ...start.bots[0]!, ...over }] });
    expect(validateLoadout(lv, with_({ leverage: 10 }))).toEqual([]);
    expect(validateLoadout(lv, with_({ leverage: 50 }))[0]?.msg).toMatch(/up to 20×/);
    expect(validateLoadout(lv, with_({ leverage: 7 }))[0]?.msg).toMatch(/one of 1, 2, 3, 5, 10, 20, 50/);
    expect(validateLoadout(lv, with_({ margin: 'portfolio' }))[0]?.msg).toMatch(/isolated or cross/);
    // On spot the settings are carried and not used.
    expect(validateLoadout(lv, with_({ account: 'spot', leverage: 50 }))).toEqual([]);
    expect(validateLoadout(level('C5'), onPerp(wave(10), 50))).toEqual([]);
    expect(validateLoadout(lv, with_({ account: 'futures' }))[0]?.msg).toMatch(/not offered/);
  });
});

describe('the coin levels', () => {
  it('C1: buying and holding gives the rise back; a rule for getting out earns every star', () => {
    expect(stars('C1', starterLoadout(level('C1')))).toBe('★··');
    expect(stars('C1', onSpot(c1Trend))).toBe('★★★');
    // Fixed targets fit the shown day and not the others.
    expect(stars('C1', onSpot(c1Targets))).toBe('★★·');
  });

  it('C2: 20× is closed by force; the same bot at 5× is not; a guard makes 20× safe', () => {
    const lv = level('C2');
    const starter = starterLoadout(lv);
    expect(run('C2', starter).liquidations).toBe(1);
    expect(stars('C2', starter)).toBe('···');
    const at5 = onPerp(lv.starter, 5);
    expect(run('C2', at5).liquidations).toBe(0);
    expect(stars('C2', at5)).toBe('★★·');
    // Trading both ways earns the third star at 5×, and the squeeze closes it at 20×.
    expect(stars('C2', onPerp(c2BothWays(), 5))).toBe('★★★');
    expect(run('C2', onPerp(c2BothWays(), 20)).liquidations).toBe(1);
    const guarded = onPerp(c2BothWays(60, '2.5'), 20);
    expect(run('C2', guarded).liquidations).toBe(0);
    expect(stars('C2', guarded)).toBe('★★★');
  });

  it('C3: the long pays more funding than the rise gives; the short is paid it', () => {
    const starter = run('C3', starterLoadout(level('C3')));
    expect(starter.fundingUsd).toBeLessThan(-5_000);
    expect(starter.pnlUsd).toBeLessThan(0);
    const short = run('C3', onPerp(c3Short, 5));
    expect(short.fundingUsd).toBeGreaterThan(20_000);
    expect(stars('C3', onPerp(c3Short, 5))).toBe('★★★');
    // At 2× the funding is not enough for the second star.
    expect(stars('C3', onPerp(c3Short, 2))).toBe('★·★');
  });

  it('C4: the short on 20× isolated is closed by the squeeze; on cross the fund is paid and stays whole', () => {
    const lv = level('C4');
    const [coin, short] = levelBots(lv).map((b) => b.starter) as [typeof c4Coin, typeof c4Short];
    const starter = run('C4', starterLoadout(lv));
    expect(starter.liquidations).toBeGreaterThan(0);
    expect(starter.pnlUsd).toBeLessThan(0);
    const cross = twoBots(
      { playbook: coin, account: 'spot' },
      { playbook: short, account: 'perp', leverage: 20, margin: 'cross' },
    );
    const held = run('C4', cross);
    expect(held.liquidations).toBe(0);
    expect(held.fundingUsd).toBeGreaterThan(4_000);
    // The coin gains what the short loses: the fund's profit is the funding, less what trading cost.
    expect(Math.abs(held.botPnlUsd[0]! + held.botPnlUsd[1]! - held.fundingUsd)).toBeLessThan(1_500);
    expect(stars('C4', cross)).toBe('★★·');
    // On the days the rate is below zero the short pays. A fund that reads the rate stays out.
    expect(Math.min(...hidden('C4', cross).map((h) => h.pnlUsd))).toBeLessThan(-4_000);
    const reads = twoBots(
      { playbook: c4Coin, account: 'spot' },
      { playbook: c4Short, account: 'perp', leverage: 20, margin: 'cross' },
    );
    expect(Math.min(...hidden('C4', reads).map((h) => h.pnlUsd))).toBe(0);
    expect(stars('C4', reads)).toBe('★★★');
  });

  it('C5: buying the fall is closed by force; waiting for the forced selling to stop is not', () => {
    const starter = run('C5', starterLoadout(level('C5')));
    expect(starter.liquidations).toBe(1);
    expect(starter.pnlUsd).toBeLessThan(-20_000);
    // Two quiet ticks is the pause between the legs of the wave: at 20× with no stop, the second leg closes it.
    expect(run('C5', onPerp(wave(2, null), 20)).liquidations).toBe(1);
    expect(run('C5', onPerp(wave(10, null), 20)).liquidations).toBe(0);
    expect(stars('C5', onPerp(wave(10), 20))).toBe('★★★');
    // At 10× the same bot is safe and earns too little for the second star.
    expect(stars('C5', onPerp(wave(10), 10))).toBe('★·★');
    // It works both ways: every hidden day is in profit, the ones with forced buying too.
    expect(hidden('C5', onPerp(wave(10), 20)).every((h) => h.pnlUsd > 0 && h.liquidations === 0)).toBe(true);
  });

  it('C6: the starter fund loses on both bots; a fund built for the waves earns every star', () => {
    const starter = run('C6', starterLoadout(level('C6')));
    expect(starter.botPnlUsd.every((v) => v < 0)).toBe(true);
    expect(starter.liquidations).toBeGreaterThan(0);
    const fund = twoBots(
      { playbook: wave(10), account: 'perp', leverage: 20, margin: 'isolated' },
      { playbook: c6Maker, account: 'perp', leverage: 5, margin: 'cross' },
    );
    expect(stars('C6', fund)).toBe('★★★');
  });

  it('are the same day every time, and a different day for every hidden one', () => {
    for (const lv of levelsOf('crypto')) {
      const a = levelDay(lv, 3).series.cols[0]!;
      const b = levelDay(lv, 3).series.cols[0]!;
      expect(Array.from(a.r), lv.id).toEqual(Array.from(b.r));
      expect(Array.from(a.fund ?? []), lv.id).toEqual(Array.from(b.fund ?? []));
      expect(Array.from(levelDay(lv, 4).series.cols[0]!.r), lv.id).not.toEqual(Array.from(a.r));
    }
  });

  it('turn the funding rate round on the days that go the other way', () => {
    const lv = level('C4');
    const shown = levelDay(lv).series.cols[0]!.fund!;
    expect(shown[0]).toBeGreaterThan(0);
    const signs = new Set(
      Array.from({ length: 10 }, (_, k) => Math.sign(levelDay(lv, k + 1).series.cols[0]!.fund![0]!)),
    );
    expect(signs).toEqual(new Set([1, -1]));
  });
});
