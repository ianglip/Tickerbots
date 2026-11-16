/**
 * Funds that are known to work on the coin levels: the campaign test holds every star to be earnable
 * with them, and the coin levels' own test tells each level's story with them.
 */
import { EMPTY_DESK } from '@tb/desk';
import { act, type Playbook, playbook, s, when } from '@tb/playbook';
import type { AccountId, Loadout, MarginMode } from '../src/index.ts';

const closeAll = () => act('close', { pct: '100', mode: 'take' });
const buy = (size = '25') => act('take', { side: 'buy', size });
const sell = (size = '25') => act('take', { side: 'sell', size });

export const onSpot = (pb: Playbook): Loadout => ({
  bots: [{ playbook: pb, account: 'spot' }],
  desk: EMPTY_DESK,
});
export const onPerp = (pb: Playbook, leverage: number, margin: MarginMode = 'isolated'): Loadout => ({
  bots: [{ playbook: pb, account: 'perp', leverage, margin }],
  desk: EMPTY_DESK,
});
export const twoBots = (
  first: { playbook: Playbook; account: AccountId; leverage?: number; margin?: MarginMode },
  second: { playbook: Playbook; account: AccountId; leverage?: number; margin?: MarginMode },
): Loadout => ({ bots: [first, second], desk: EMPTY_DESK });

/** C1: in while the price is above its average, out when it falls below. */
export const c1Trend = playbook('c1-trend', 'Follow the trend', 'scalper', [
  when(s('ma_dist', { n: 60 }), '<', '-10', [when(s('position'), '>', '0', [closeAll()])]),
  when(s('ma_dist', { n: 60 }), '>', '10', [when(s('position'), '<', '100', [buy()])]),
]);
/** C1: a fixed profit to take and a fixed loss to cut. It earns on the shown day and not on most others. */
export const c1Targets = playbook('c1-targets', 'Take the profit', 'scalper', [
  when(s('upnl'), '>', '250', [closeAll()]),
  when(s('upnl'), '<', '-80', [closeAll()]),
  when(s('clock'), '<', '8', [when(s('position'), '<', '100', [buy()])]),
]);

/** C2: with the trend, long or short. */
export const c2BothWays = (n = 60, guard?: string) =>
  playbook('c2-both-ways', 'Follow it both ways', 'scalper', [
    ...(guard ? [when(s('liq_dist'), '<', guard, [closeAll()])] : []),
    when(s('ma_dist', { n }), '>', '30', [
      when(s('position'), '<', '0', [closeAll()]),
      when(s('position'), '<', '100', [buy()]),
    ]),
    when(s('ma_dist', { n }), '<', '-30', [
      when(s('position'), '>', '0', [closeAll()]),
      when(s('position'), '>', '-100', [sell()]),
    ]),
  ]);

/** C3: short while longs are paying, and out if the rate turns. */
export const c3Short = playbook('c3-short', 'Be paid the funding', 'scalper', [
  when(s('funding'), '>', '5', [when(s('position'), '>', '-100', [sell()])]),
  when(s('funding'), '<', '0', [when(s('position'), '!=', '0', [closeAll()])]),
]);

/** C4: hold the coin, and sell the perpetual against it, only while the rate pays the short. */
export const c4Coin = playbook('c4-coin', 'Hold the coin while funding pays', 'scalper', [
  when(s('funding'), '>', '3', [when(s('position'), '<', '100', [buy()])]),
  when(s('funding'), '<', '0', [when(s('position'), '>', '0', [closeAll()])]),
]);
export const c4Short = playbook('c4-short', 'Sell the perpetual while funding pays', 'scalper', [
  when(s('funding'), '>', '3', [when(s('position'), '>', '-5', [sell('5')])]),
  when(s('funding'), '<', '0', [when(s('position'), '<', '0', [closeAll()])]),
]);

/**
 * C5 and C6: after a wave of forced closes, trade what comes back, either way. `calm` is how many
 * ticks must pass with almost nothing forced before it steps in: two is fooled by the pause between
 * the legs of a wave, ten is not.
 */
export const wave = (calm: number, stop: string | null = '150') =>
  playbook('wave', 'Trade what comes back', 'scalper', [
    when(s('upnl'), '>', '250', [closeAll()]),
    ...(stop ? [when(s('upnl'), '<', `-${stop}`, [closeAll()])] : []),
    when(s('position'), '==', '0', [
      when(s('forced', { n: 20 }), '<', '-300', [when(s('forced', { n: calm }), '>', '-20', [buy()])]),
      when(s('forced', { n: 20 }), '>', '300', [when(s('forced', { n: calm }), '<', '20', [sell()])]),
    ]),
    when(s('forced', { n: 60 }), '==', '0', [when(s('position'), '!=', '0', [closeAll()])]),
  ]);

/** C6: quote wide and small, and step aside while anything is being closed by force. */
export const c6Maker = playbook('c6-quiet', 'Quote in the quiet', 'maker', [
  when(s('forced', { n: 12 }), '!=', '0', [
    when(s('position'), '!=', '0', [closeAll()]),
    act('cancel', { side: 'both' }),
    act('hold'),
  ]),
  act('quote', { width: '3', skew: '150', size: '6' }),
]);

export const CRYPTO_SOLUTIONS: Record<string, (Playbook | Loadout)[]> = {
  C1: [onSpot(c1Trend)],
  C2: [onPerp(c2BothWays(), 5)],
  C3: [onPerp(c3Short, 5)],
  C4: [
    twoBots(
      { playbook: c4Coin, account: 'spot' },
      { playbook: c4Short, account: 'perp', leverage: 20, margin: 'cross' },
    ),
  ],
  C5: [onPerp(wave(10), 20)],
  C6: [
    twoBots(
      { playbook: wave(10), account: 'perp', leverage: 20, margin: 'isolated' },
      { playbook: c6Maker, account: 'perp', leverage: 5, margin: 'cross' },
    ),
  ],
};
