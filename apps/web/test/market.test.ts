/** A coin level shows coins and the price of one coin; the engine's lots never reach a player. */
import { COINS } from '@tb/content';
import { describe, expect, it } from 'vitest';
import {
  marketWords,
  priceText,
  priceUsd,
  sizeText,
  sizeUnit,
  sizeWithUnit,
  stepsAsUsd,
  stepText,
  stepUnit,
  stepUsd,
} from '../src/ui/market.ts';

describe('prices and sizes by market', () => {
  it('shows a stock in dollars and cents a share, and in shares', () => {
    expect(priceText(null, 5_201_300)).toBe('520.13');
    expect(priceUsd(undefined, 5_201_300)).toBe('$520.13');
    expect(sizeText(null, 1_481)).toBe('1,481');
    expect(sizeWithUnit(null, 481)).toBe('481 shares');
    expect(sizeWithUnit(null, 1)).toBe('1 share');
    expect(stepText(null, 3)).toBe('3¢');
    expect(stepUnit(null)).toBe('¢');
    expect(stepsAsUsd(null, 3)).toBeNull();
  });

  it('shows a coin as the price of one coin and a number of coins', () => {
    // A lot of bitcoin is a hundredth of one: $970.12 a lot is $97,012 a coin.
    expect(priceText(COINS.BTC, 9_701_200)).toBe('97,012');
    expect(priceUsd(COINS.ETH, 2_650_100)).toBe('$2,650.1');
    expect(priceText(COINS.SOL, 1_900_100)).toBe('190.01');
    expect(priceText(COINS.DOGE, 2_500_100)).toBe('0.25001');
    expect(sizeWithUnit(COINS.BTC, 250)).toBe('2.50 BTC');
    expect(sizeWithUnit(COINS.ETH, 25)).toBe('2.5 ETH');
    expect(sizeWithUnit(COINS.SOL, 1_300)).toBe('1,300 SOL');
    expect(sizeWithUnit(COINS.DOGE, 4)).toBe('4,000 DOGE');
    expect(sizeUnit(COINS.BTC, 1)).toBe('BTC');
  });

  it('counts a ticket’s distances in price steps on a coin', () => {
    expect(stepText(COINS.BTC, 3)).toBe('3 steps');
    expect(stepText(COINS.BTC, '1')).toBe('1 step');
    expect(stepUnit(COINS.BTC)).toBe(' steps');
    expect(stepUsd(COINS.BTC)).toBe('$1');
    expect(stepUsd(COINS.ETH)).toBe('10¢');
    expect(stepUsd(COINS.SOL)).toBe('1¢');
    expect(stepUsd(COINS.DOGE)).toBe('$0.00001');
    expect(stepsAsUsd(COINS.BTC, 3)).toBe('$3');
    expect(stepsAsUsd(COINS.ETH, 3)).toBe('$0.30');
    expect(stepsAsUsd(COINS.SOL, -2)).toBe('$0.02');
  });

  it('says a stock sentence in a coin market’s words, and leaves it alone on a stock', () => {
    const s =
      'Buys 25% of your cap, about 481 shares here, 2¢ behind the real price, until the closing bell.';
    expect(marketWords(s, null)).toBe(s);
    expect(marketWords(s, COINS.BTC)).toBe(
      'Buys 25% of your cap, about 481 coins here, 2 steps behind the real price, until the end of the session.',
    );
    expect(marketWords('Spread in cents. Sell shares it does not own.', COINS.SOL)).toBe(
      'Spread in price steps. Sell coins it does not own.',
    );
  });
});
