/**
 * The workshop on a coin level: the words of a perpetual's settings in the fund bar, a ticket's sizes and
 * distances in coins and price steps, the parts list, the stars' forecast and the Funding tool.
 */
import { ACCOUNT_BY_ID, LEVEL_BY_ID } from '@tb/content';
import { describe, expect, it } from 'vitest';
import { leverageInfo, marginInfo, roomText, tradeNote } from '../src/editor/dials.ts';

const account = (id: string) => ACCOUNT_BY_ID.get(id as never)!;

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
