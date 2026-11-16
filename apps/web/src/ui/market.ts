/**
 * How a market's prices and sizes are shown and said. A stock's are dollars and cents a share, and
 * shares. A coin level's are the price of one coin and a number of coins, while the engine underneath
 * counts lots and prices a lot (packages/content/src/crypto.ts): everything a player reads goes
 * through here, so that a lot is never shown.
 *
 * A ticket's distances are a number of cents on a stock. On a coin they are the same number of price
 * steps: one step is one cent of a lot's price, which is $1 on a bitcoin and a cent on Solana.
 */
import { type CoinMarket, coinPlaces, coinPrice, type LevelDef, lotsToCoins, priceStep } from '@tb/content';

export type Coin = CoinMarket | null | undefined;

/** The coin a level trades, or null for a stock level. */
export function coinOf(level: LevelDef | null | undefined): CoinMarket | null {
  return level?.coin ?? null;
}

const group = (n: number, places: number): string =>
  n.toLocaleString('en-US', { minimumFractionDigits: places, maximumFractionDigits: places });

/** A price with no dollar sign: "520.13" for a stock, "97,012" for a bitcoin. `units` are the engine's ($0.0001). */
export function priceText(coin: Coin, units: number): string {
  if (!coin) return (units / 10_000).toFixed(2);
  return group(coinPrice(coin, units), coinPlaces(coin).price);
}

/** A price with its dollar sign. */
export function priceUsd(coin: Coin, units: number): string {
  return `$${priceText(coin, units)}`;
}

/** A size as a bare number: shares, or coins with as many places as a lot needs. `qty` is what the engine counts. */
export function sizeText(coin: Coin, qty: number): string {
  if (!coin) return qty.toLocaleString('en-US');
  return group(lotsToCoins(coin, qty), coinPlaces(coin).size);
}

/** The word after a size: "shares", or the coin's ticker. */
export function sizeUnit(coin: Coin, qty = 2): string {
  if (coin) return coin.coin;
  return qty === 1 ? 'share' : 'shares';
}

/** "481 shares" or "2.50 BTC". */
export function sizeWithUnit(coin: Coin, qty: number): string {
  return `${sizeText(coin, qty)} ${sizeUnit(coin, qty)}`;
}

/** What a ticket's distances are counted in: cents on a stock, price steps on a coin. */
export function stepUnit(coin: Coin, n = 2): string {
  if (!coin) return '¢';
  return n === 1 ? ' step' : ' steps';
}

/** One price step of a coin, in dollars, as a player reads it: "$1", "10¢", "$0.00001". */
export function stepUsd(coin: CoinMarket): string {
  const step = priceStep(coin);
  if (step >= 1) return `$${group(step, 0)}`;
  if (step >= 0.01) return `${Math.round(step * 100)}¢`;
  return `$${step.toFixed(coinPlaces(coin).price)}`;
}

/** A distance as it is written on a ticket: "3¢" on a stock, "3 steps" on a coin. */
export function stepText(coin: Coin, n: number | string): string {
  const one = Number(n) === 1;
  return coin ? `${n}${one ? ' step' : ' steps'}` : `${n}¢`;
}

/** A distance in dollars on the coin's own price: 3 steps of a bitcoin is "$3". Null on a stock. */
export function stepsAsUsd(coin: Coin, n: number): string | null {
  if (!coin) return null;
  const usd = Math.abs(n) * priceStep(coin);
  const places = coinPlaces(coin).price;
  return `$${group(usd, usd >= 1 && Number.isInteger(usd) ? 0 : Math.max(2, places))}`;
}

/**
 * A sentence written for a stock, said for the market it is shown on: on a coin level "shares" are
 * coins, "cents" are price steps, "the stock" is the coin, and there is no closing bell. Texts that
 * are written for a coin level in the first place do not need this.
 */
export function marketWords(text: string, coin: Coin): string {
  if (!coin) return text;
  return text
    .replace(/\bShares\b/g, 'Coins')
    .replace(/\bshares\b/g, 'coins')
    .replace(/\ba share\b/g, 'a coin')
    .replace(/\bcents\b/g, 'price steps')
    .replace(/(\d+(?:\.\d+)?)¢/g, (_m, n: string) => stepText(coin, n))
    .replace(/\bthe stock’s\b/g, 'the coin’s')
    .replace(/\bthe stock\b/g, 'the coin')
    .replace(/\bthe closing bell\b/g, 'the end of the session')
    .replace(/\bwindow closes and positions are flattened\b/g, 'session ends and what is open is closed');
}
