/**
 * The workshop on a coin level: the words of a perpetual's settings in the fund bar, a ticket's sizes and
 * distances in coins and price steps, the parts list, the stars' forecast and the Funding tool.
 */
import { ACCOUNT_BY_ID, COINS, LEVEL_BY_ID } from '@tb/content';
import { ACTION_BY_ID, act, PERP_TIER, playbook, s, when } from '@tb/playbook';
import { describe, expect, it } from 'vitest';
import { c2BothWays, c3Short, onPerp, wave } from '../../../packages/content/test/cryptoFunds.ts';
import { partInfo, partShort } from '../src/analyst/glossary.ts';
import { forecastStar } from '../src/analyst/tools.ts';
import { describe as say } from '../src/editor/describe.ts';
import { capOf, leverageInfo, marginInfo, roomText, tradeNote } from '../src/editor/dials.ts';
import { settingInfo, ticketInfo, valueInfo } from '../src/editor/explain.ts';
import { partGroups } from '../src/editor/Palette.tsx';
import { profile } from '../src/sim/compute.ts';

const account = (id: string) => ACCOUNT_BY_ID.get(id as never)!;
const level = (id: string) => LEVEL_BY_ID.get(id)!;
const BTC = COINS.BTC;

describe('a perpetual’s settings in the fund bar', () => {
  it('say how far the price can move against a position before it is closed by force', () => {
    expect(roomText(20)).toBe('4.5%');
    expect(roomText(10)).toBe('9.5%');
    expect(roomText(5)).toBe('19.5%');
    expect(roomText(50)).toBe('1.5%');
  });

  it('write the line beside the trade type from the bot’s own settings', () => {
    expect(tradeNote(account('perp'), { leverage: 20, margin: 'isolated' })).toBe(
      'Up to 20×, long or short. A move of about 4.5% against a position closes it by force.',
    );
    expect(tradeNote(account('perp'), { leverage: 20, margin: 'cross' })).toBe(
      'Up to 20×, long or short. At full size, a move of about 4.5% against it closes it by force, and takes the account with it.',
    );
    expect(tradeNote(account('spot'))).toBe('Up to 1×, long only. Never closed by force.');
  });

  it('leave a stock level’s line as it was', () => {
    expect(tradeNote(account('margin'))).toBe('Up to 2×, long or short');
    expect(tradeNote(account('cash'))).toBe('Up to 1×, long only');
    expect(tradeNote(account('futures'))).toBe('Up to 20×, long or short');
  });

  it('give every leverage stop and both margin modes a card with its numbers', () => {
    expect(leverageInfo(5).what).toContain('up to 5 times its own money');
    expect(leverageInfo(5).what).toContain('20% of the position’s value is set aside');
    expect(leverageInfo(5).why).toContain('about 19.5%');
    expect(leverageInfo(1).what).toContain('as big as its own money');
    expect(marginInfo('isolated', 10).also).toContain('At 10× a move of about 9.5%');
    expect(marginInfo('cross', 20).also).toContain('the full 20×');
    expect(marginInfo('cross', 20).title).toBe('Cross margin');
  });

  it('are offered on the coin levels that trade a perpetual, up to each level’s ceiling', () => {
    expect(LEVEL_BY_ID.get('C2')!.bots![0]!.perp!.max).toBe(20);
    expect(LEVEL_BY_ID.get('C6')!.bots![0]!.perp!.max).toBe(50);
  });
});

describe('a ticket on a coin level', () => {
  const pb = playbook('t', 'T', 'scalper', [
    when(s('spread'), '>', '2', [act('take', { side: 'buy', size: '25', limit: '3' })]),
    act('post', { side: 'sell', size: '250', unit: 'shares', off: '2', only: 'reduce' }),
    act('post', { side: 'buy', size: '20', off: '1' }),
  ]);
  const node = (id: string) => pb.nodes[id]!;
  // C1: $1,000,000 on spot at about $97,000 a bitcoin is about 10.30 BTC.
  const c1 = capOf(level('C1'), 'spot');
  // C4's short: $250,000 at 20× is about 51.54 BTC.
  const c4 = capOf(level('C4'), 'perp', { leverage: 20, margin: 'isolated' });

  it('works the cap out in lots of the coin, at the bot’s own leverage', () => {
    expect(c1).toBe(1_030);
    expect(c4).toBe(5_154);
    expect(capOf(level('C4'), 'perp', { leverage: 5 })).toBe(1_288);
  });

  it('says distances in price steps and sizes in coins', () => {
    expect(say(node('n1'), BTC)).toBe('Spread > 2 steps');
    expect(say(node('n2'), BTC)).toBe('Take: buy 25% at the Street +3 steps');
    expect(say(node('n3'), BTC)).toBe('Post: sell 2.5 BTC, 2 steps behind real, reduce only');
    expect(say(node('n4'), BTC)).toBe('Post: buy 20%, 1 step behind real');
    // A stock level reads as it always has.
    expect(say(node('n1'))).toBe('Spread > 2¢');
    expect(say(node('n4'))).toBe('Post: buy 20%, 1¢ behind real');
  });

  it('works sizes out in coins on its card, and distances in dollars on the coin', () => {
    expect(ticketInfo(node('n2'), c1, BTC)!.what).toBe(
      'Buys 25% of your cap, about 2.58 BTC here, at once, at the Street price or up to 3 steps ($3) worse. Whatever cannot trade at that price is dropped.',
    );
    expect(ticketInfo(node('n3'), c4, BTC)!.what).toBe(
      'Leaves an order to sell 2.50 BTC waiting in the book, 2 steps ($2) over the real price. It may only reduce a position: it is cut back to what the bot holds the other way, and is not placed when there is nothing to close.',
    );
    expect(ticketInfo(node('n1'), c1, BTC)!.also).toBe(
      'This check passes on every tick when Spread is above 2 steps. The tickets under it are read only then.',
    );
  });

  it('gives the coin pit’s fee, and never the stock pit’s', () => {
    expect(ticketInfo(node('n2'), c1, BTC)!.why).toContain('taking costs 0.03% of the trade’s value');
    expect(ticketInfo(node('n4'), c1, BTC)!.why).toContain('pays no fee');
    expect(ticketInfo(node('n4'), c1, BTC)!.why).not.toContain('rebate');
    expect(ticketInfo(node('n4'), c1)!.why).toContain('rebate');
  });

  it('explains each setting in coins and price steps', () => {
    const size = settingInfo('take', 'size', '25', 'pct', c1, BTC)!.what;
    expect(size).toContain('the most coins the bot may hold. On this level the cap is about 10.30 BTC.');
    expect(size).toContain('So 25% is about 2.58 BTC.');
    expect(settingInfo('post', 'size', '250', 'shares', c4, BTC)!.what).toContain('2.50 BTC');
    expect(settingInfo('post', 'unit', 'shares', 'shares', c1, BTC)!.options!.shares).toBe(
      'BTC: an exact number of coins, whatever the cap is.',
    );
    expect(settingInfo('post', 'off', '2', 'pct', c1, BTC)!.also).toBe(
      'On Bitcoin one price step is $1, so 2 steps is $2.',
    );
    expect(settingInfo('take', 'limit', '1', 'pct', c1, COINS.ETH)!.also).toBe(
      'On Ether one price step is 10¢, so 1 step is $0.10.',
    );
    expect(settingInfo('take', 'limit', '1', 'pct', c1, BTC)!.what).toContain(
      'in price steps past the price',
    );
    expect(valueInfo(s('spread'), BTC).what).toContain('in price steps. One step is $1 on Bitcoin');
    expect(valueInfo(s('depth_to'), BTC).what).toContain('in BTC');
  });

  it('offers the reduce-only setting from the second coin level on, with a card for each choice', () => {
    const only = ACTION_BY_ID.get('post')!.params.find((p) => p.name === 'only')!;
    expect(only.tier).toBe(PERP_TIER);
    expect(level('C1').tier).toBeLessThan(PERP_TIER);
    expect(level('C2').tier).toBeGreaterThanOrEqual(PERP_TIER);
    expect(level('L10').tier).toBeLessThan(PERP_TIER);
    const info = settingInfo('post', 'only', 'reduce', 'pct', c4, BTC)!;
    expect(info.options!.any).toContain('Open or add to a position');
    expect(info.options!.reduce).toContain('Only reduce a position');
  });

  it('says the parts in a coin market’s words', () => {
    expect(partShort('ticks_left', BTC)).toBe('Time until the end of the session');
    expect(partShort('ticks_left')).toBe('Time until the closing bell');
    expect(partShort('position', BTC)).toBe('How many coins you hold');
    expect(partInfo('ticks_left', BTC).what).toBe('Ticks until the session ends and what is open is closed.');
    expect(partInfo('take', BTC).what).not.toMatch(/shares/);
  });
});

describe('the parts list', () => {
  const parts = (id: string) => {
    const lv = level(id);
    return partGroups(lv.tier, 'scalper', [], [], lv.coin ?? null);
  };
  const find = (id: string, part: string) =>
    parts(id)
      .flatMap((g) => g.parts)
      .find((p) => p.id === part);

  it('lists no coin reading on a stock level', () => {
    for (const id of ['L1', 'L7', 'L10']) {
      expect(parts(id).map((g) => g.label)).not.toContain('Check the coin market');
      for (const reading of ['funding', 'funding_in', 'forced']) expect(find(id, reading)).toBeUndefined();
    }
    // Where a stock part opens is said as before.
    expect(find('L1', 'chance')!.locked).toEqual({ text: 'Opens in level 5', tag: 'L5' });
  });

  it('lists the coin market’s readings on a coin level, under their own heading', () => {
    const group = parts('C1').find((g) => g.label === 'Check the coin market')!;
    expect(group.parts.map((p) => p.label)).toEqual(['Funding rate', 'Time to funding', 'Forced closes']);
  });

  it('says where each one opens, by its number in the coin campaign', () => {
    expect(find('C1', 'funding')!.locked).toEqual({ text: 'Opens in level 3', tag: 'L3' });
    expect(find('C2', 'funding_in')!.locked).toEqual({ text: 'Opens in level 3', tag: 'L3' });
    expect(find('C3', 'funding')!.locked).toBeNull();
    expect(find('C3', 'forced')!.locked).toEqual({ text: 'Opens in level 5', tag: 'L5' });
    expect(find('C5', 'forced')!.locked).toBeNull();
    // Every part of the stock campaign is open on every coin level.
    expect(find('C1', 'say')!.locked).toBeNull();
    expect(find('C1', 'chance')!.locked).toBeNull();
  });

  it('gives each coin reading a card in plain words', () => {
    for (const id of ['funding', 'funding_in', 'forced']) {
      const card = partInfo(id, COINS.DOGE);
      expect(card.what.length, id).toBeGreaterThan(40);
      expect(card.why, id).toBeTruthy();
      expect(card.try, id).toBeTruthy();
      expect(partShort(id, COINS.DOGE), id).not.toBe(card.title);
    }
    expect(partInfo('forced', COINS.DOGE).why).toContain('A real market makes no such promise.');
  });
});

describe('the stars’ forecast on a coin level', () => {
  const star = (id: string, kind: string) => level(id).stars.find((d) => d.kind === kind)!;

  it('forecasts the funding star from the shown day: paid enough, and never closed by force', () => {
    const def = star('C3', 'fundingAtLeast');
    const paid = forecastStar(def, level('C3'), c3Short, profile('C3', onPerp(c3Short, 5)));
    expect(paid.status).toBe('good');
    expect(paid.detail).toMatch(/^funding \+\$[\d,]+, 0 forced closes$/);
    // The starter holds a long while longs pay: its funding is a cost.
    const starter = level('C3').starter;
    const paying = forecastStar(def, level('C3'), starter, profile('C3', onPerp(starter, 5)));
    expect(paying.status).toBe('fix');
    expect(paying.detail).toMatch(/^funding −\$[\d,]+, /);
  });

  it('forecasts the no-forced-close star from the practice days', () => {
    const def = star('C2', 'hiddenNoForcedClose');
    const both = c2BothWays();
    const safe = forecastStar(def, level('C2'), both, profile('C2', onPerp(both, 5)));
    expect(safe.status).toBe('good');
    expect(safe.detail).toMatch(/^profit on \d+ of 20 practice days, 0 forced closes$/);
    // The starter buys every fall at 20×, and is closed by force.
    const starter = level('C2').starter;
    const closed = forecastStar(def, level('C2'), starter, profile('C2', onPerp(starter, 20)));
    expect(closed.status).toBe('fix');
    expect(closed.detail).toMatch(/[1-9]\d* forced closes?$/);
    const c5 = forecastStar(
      star('C5', 'hiddenNoForcedClose'),
      level('C5'),
      wave(10),
      profile('C5', onPerp(wave(10), 20)),
    );
    expect(c5.status).toBe('good');
  });
});
