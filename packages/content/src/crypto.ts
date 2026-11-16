/**
 * The coin markets: the second campaign.
 *
 * A coin market is the same pit with other rules. It never shuts, so there is no closing bell and no
 * wind-down before one. A trade is charged a share of its value, not so much a share. And beside the
 * coin itself there is the perpetual, a contract on its price that never expires: it can be traded
 * with borrowed money either way, its holders pay or are paid funding, and a position whose margin
 * runs out is closed by force. Those forced closes come in waves, and the waves move the price.
 *
 * Every level here is a practice market. On their days the funding rate follows the script of the
 * day, and a wave of forced closes gives back part of its move once it stops. Both are rules of the
 * practice days. A real market makes no such promise.
 */
import type { ParamOverrides } from '@tb/engine';
import { act, playbook, s, when } from '@tb/playbook';
import type { CampaignChapter, LevelDef } from './campaign.ts';

/**
 * What trades in a coin level, and in what sizes. The engine counts whole lots and prices one lot, so
 * that every coin trades at a price like a stock's whatever one coin costs: a lot is a hundredth of
 * a bitcoin, or a thousand dogecoin. The game shows coins and the price of one coin.
 */
export interface CoinMarket {
  /** The ticker the market is known by, and the symbol of its series: BTC. */
  coin: string;
  /** The coin's name: Bitcoin. */
  name: string;
  /** Coins in one lot, as a fraction: [1, 100] is a hundredth of a coin. */
  lot: readonly [number, number];
}

export const COINS = {
  BTC: { coin: 'BTC', name: 'Bitcoin', lot: [1, 100] },
  ETH: { coin: 'ETH', name: 'Ether', lot: [1, 10] },
  SOL: { coin: 'SOL', name: 'Solana', lot: [1, 1] },
  DOGE: { coin: 'DOGE', name: 'Dogecoin', lot: [1_000, 1] },
} as const satisfies Record<string, CoinMarket>;

/** Coins in a number of lots. */
export function lotsToCoins(market: CoinMarket, lots: number): number {
  return (lots * market.lot[0]) / market.lot[1];
}

/** The whole lots nearest a number of coins. */
export function coinsToLots(market: CoinMarket, coins: number): number {
  return Math.round((coins * market.lot[1]) / market.lot[0]);
}

/** The price of one coin, in dollars, from the engine's price of one lot (units of $0.0001). */
export function coinPrice(market: CoinMarket, lotUnits: number): number {
  return (lotUnits * market.lot[1]) / market.lot[0] / 10_000;
}

/**
 * One price step: what one cent on a lot's price is on the price of a coin, in dollars. Prices in the
 * pit move in steps, and a ticket's distances are counted in them: $1 on BTC, 10 cents on ETH.
 */
export function priceStep(market: CoinMarket): number {
  return (0.01 * market.lot[1]) / market.lot[0];
}

/** Decimal places that show a coin's price to one step, and a size to one lot. */
export function coinPlaces(market: CoinMarket): { price: number; size: number } {
  const places = (x: number): number => {
    let n = 0;
    while (n < 8 && Math.abs(x * 10 ** n - Math.round(x * 10 ** n)) > 1e-9) n += 1;
    return n;
  };
  return { price: places(priceStep(market)), size: places(market.lot[0] / market.lot[1]) };
}

/** Ticks between funding payments on a perpetual. */
export const FUNDING_EVERY = 60;
/** What taking costs in a coin pit, in parts per million of the trade's value: 0.03%. */
export const COIN_TAKER_PPM = 300;

/**
 * A coin pit's rules, as changes to the stock pit's. Taking costs 0.03% of the trade and posting is
 * free. There is no wind-down: what is still open when the session ends is closed at the Street's
 * price for the taker fee, as a bot would have closed it itself. Funding is paid every 60 ticks.
 */
export const COIN_PARAMS: ParamOverrides = {
  'fees.takerPerShare': 0,
  'fees.rebatePerShare': 0,
  'fees.flattenPerShare': 0,
  'fees.takerPpm': COIN_TAKER_PPM,
  'fees.makerPpm': 0,
  'fees.flattenPpm': COIN_TAKER_PPM,
  'rules.taperTicks': 0,
  'rules.flattenAtTouch': 1,
  'rules.fundingEvery': FUNDING_EVERY,
};

const buy = (size: string) => act('take', { side: 'buy', size });
const sell = (size: string) => act('take', { side: 'sell', size });
const closeAll = () => act('close', { pct: '100', mode: 'take' });

// ── Starters ──

const c1Starter = playbook('c1-starter', 'Buy and hold', 'scalper', [
  when(s('position'), '==', '0', [buy('100')], { note: 'if flat, buy' }),
]);

const c2Starter = playbook('c2-starter', 'Buy the fall', 'scalper', [
  when(s('ret', { n: 24 }), '<', '-40', [when(s('position'), '<', '100', [buy('25')])], {
    note: 'it fell: buy more',
  }),
]);

const c3Starter = playbook('c3-starter', 'Ride the trend', 'scalper', [
  when(s('position'), '==', '0', [buy('100')], { note: 'if flat, buy' }),
]);

const c4Spot = playbook('c4-spot', 'Hold the coin', 'scalper', [
  when(s('position'), '<', '100', [buy('25')], { note: 'buy until the account is full' }),
]);
// At 20× the cap is twenty times the account, so 5% of it is the whole account: the same size as the coin.
const c4Perp = playbook('c4-perp', 'Sell the perpetual', 'scalper', [
  when(s('position'), '>', '-5', [sell('5')], { note: 'sell short as much as the coin bot holds' }),
]);

const c5Starter = playbook('c5-starter', 'Buy the fall', 'scalper', [
  when(s('position'), '==', '0', [when(s('ret', { n: 6 }), '<', '-60', [buy('100')], { note: 'it fell' })]),
  when(s('upnl'), '>', '80', [closeAll()], { note: 'take the profit' }),
]);

const c6Scalper = playbook('c6-scalper', 'Buy the fall', 'scalper', [
  when(s('position'), '==', '0', [when(s('ret', { n: 6 }), '<', '-60', [buy('100')], { note: 'it fell' })]),
  when(s('upnl'), '>', '80', [closeAll()], { note: 'take the profit' }),
]);
const c6Maker = playbook('c6-maker', 'Quote both sides', 'maker', [
  act('quote', { width: '1', skew: '30', size: '10' }),
]);

const CHAPTER_COINS: LevelDef[] = [
  {
    id: 'C1',
    title: 'Never Closes',
    lesson:
      'A coin market never shuts. No closing bell ends a trade for you, so the bot needs its own rule for getting out.',
    brief:
      'Bitcoin rises through the first part of this session and then falls back further than it rose. Your starter bot buys once and holds, so it gives the whole gain back. Add a rule that gets out when the price turns. Taking costs 0.03% of every trade here, so a bot that trades too often pays for it.',
    cls: 'scalper',
    tier: 10,
    budget: 8,
    capitalUsd: 1_000_000,
    rivals: ['ned'],
    scenario: {
      modelledOn: 'Bitcoin on a weekend when a rally was given back',
      ticks: 480,
      synth: {
        symbol: 'BTC',
        price: 9_700_000,
        volumePerTick: 16_000,
        sigmaPpm: 220,
        volume: 'flat',
        events: [
          { at: 40, movePpm: 26_000, ramp: 170 },
          { at: 260, movePpm: -34_000, ramp: 150 },
        ],
      },
      hidden: { flipEvents: true, driftRangePpm: 6 },
    },
    starter: c1Starter,
    stars: [
      { kind: 'profit', value: 0, label: 'Finish with a profit' },
      { kind: 'pnlAtLeast', value: 12_000, label: 'Earn at least $12,000' },
      { kind: 'hiddenWinsAtLeast', value: 7, label: 'Profit on at least 7 of 10 hidden days' },
    ],
    hiddenWindows: 10,
    bots: [{ name: 'Scalper', cls: 'scalper', starter: c1Starter, accounts: ['spot'] }],
    coin: COINS.BTC,
    params: COIN_PARAMS,
  },
  {
    id: 'C2',
    title: 'Leverage',
    lesson:
      'A perpetual trades bigger than your money, long or short. The leverage setting decides how far the price can go against a position before the exchange closes it by force.',
    brief:
      'Ether falls hard this morning. Your starter bot trades a perpetual at 20× on isolated margin and buys every fall, so one more fall of 4.5% closes its position by force and takes the margin. Lower the leverage, or sell short while the price is falling, and keep the bot from being closed out.',
    cls: 'scalper',
    tier: 11,
    budget: 12,
    capitalUsd: 100_000,
    rivals: ['ned', 'wade'],
    scenario: {
      modelledOn: 'Ether on 5 August 2024, a morning of heavy selling',
      ticks: 480,
      synth: {
        symbol: 'ETH',
        price: 2_650_000,
        volumePerTick: 20_000,
        sigmaPpm: 320,
        volume: 'flat',
        funding: { basePpm: 100 },
        events: [
          { at: 50, movePpm: -40_000, ramp: 100, sigmaMult: 2, ticks: 100 },
          // A squeeze in the middle of the fall: up 6.5% in half a minute, and back down in two.
          { at: 150, movePpm: 65_000, ramp: 6, rebound: { pct: 100, ticks: 24 } },
          { at: 180, movePpm: -38_000, ramp: 70, sigmaMult: 2, ticks: 70 },
          { at: 280, movePpm: 95_000, ramp: 170 },
        ],
      },
      hidden: { flipEvents: true, driftRangePpm: 8 },
    },
    starter: c2Starter,
    stars: [
      { kind: 'profit', value: 0, label: 'Finish with a profit' },
      { kind: 'cleanPnlAtLeast', value: 10_000, label: 'Earn at least $10,000 with no forced close' },
      {
        kind: 'hiddenNoForcedClose',
        value: 6,
        label: 'No forced close on any hidden day, and a profit on at least 6 of 10',
      },
    ],
    hiddenWindows: 10,
    bots: [
      {
        name: 'Scalper',
        cls: 'scalper',
        starter: c2Starter,
        accounts: ['perp', 'spot'],
        perp: { max: 20, leverage: 20, margin: 'isolated' },
      },
    ],
    coin: COINS.ETH,
    params: COIN_PARAMS,
  },
  {
    id: 'C3',
    title: 'Funding',
    lesson:
      'Holding a perpetual is not free. At each funding payment, longs pay shorts when most traders are long, and the rate is shown before it is paid.',
    brief:
      'Solana is rising and nearly everyone is long, so the funding rate is high: at each payment, every 60 ticks, longs pay shorts. Your starter bot buys and holds at 5×. The price rises, and funding takes more than the rise gives. Read the funding rate and the time to the next payment, and stop paying. A short is paid the same rate.',
    cls: 'scalper',
    tier: 12,
    budget: 12,
    capitalUsd: 250_000,
    rivals: ['ned', 'wade', 'mo'],
    scenario: {
      modelledOn: 'Solana in a rising market where nearly everyone is long',
      ticks: 600,
      synth: {
        symbol: 'SOL',
        price: 1_900_000,
        volumePerTick: 24_000,
        sigmaPpm: 240,
        driftPpm: 4,
        volume: 'flat',
        funding: {
          basePpm: 600,
          steps: [
            { at: 120, ppm: 1_200 },
            { at: 360, ppm: 2_400 },
            { at: 600, ppm: 1_800 },
          ],
        },
      },
      hidden: { flipEvents: false, driftRangePpm: 9 },
    },
    starter: c3Starter,
    stars: [
      { kind: 'profit', value: 0, label: 'Finish with a profit' },
      {
        kind: 'fundingAtLeast',
        value: 10_000,
        label: 'Be paid at least $10,000 in funding, with no forced close',
      },
      { kind: 'hiddenWinsAtLeast', value: 7, label: 'Profit on at least 7 of 10 hidden days' },
    ],
    hiddenWindows: 10,
    bots: [
      {
        name: 'Scalper',
        cls: 'scalper',
        starter: c3Starter,
        accounts: ['perp', 'spot'],
        perp: { max: 20, leverage: 5, margin: 'isolated' },
      },
    ],
    coin: COINS.SOL,
    params: COIN_PARAMS,
  },
];

const CHAPTER_WAVES: LevelDef[] = [
  {
    id: 'C4',
    title: 'Cash and Carry',
    lesson:
      'Hold the coin and sell the perpetual against it. The price moves cancel out and the funding is yours, as long as the short is not closed by force.',
    brief:
      'You run two bots on Bitcoin. One buys the coin on a spot account and holds it. The other sells the same amount of the perpetual short, so the fund gains nothing and loses nothing when the price moves, and is paid funding while the rate is above zero. The short is on 20× isolated margin, and in this session the price jumps 6%: the short is closed by force and the coin is left with nothing against it. Give the short enough room, and put the trade on only while funding pays.',
    cls: 'scalper',
    tier: 13,
    budget: 12,
    capitalUsd: 250_000,
    rivals: ['ned', 'wade'],
    scenario: {
      modelledOn: 'Bitcoin with a high funding rate, and a sudden rise that closes short positions by force',
      ticks: 600,
      synth: {
        symbol: 'BTC',
        price: 9_700_000,
        volumePerTick: 16_000,
        sigmaPpm: 220,
        volume: 'flat',
        funding: {
          basePpm: 1_400,
          steps: [
            { at: 200, ppm: 1_800 },
            { at: 330, ppm: 2_600 },
            { at: 600, ppm: 1_200 },
          ],
        },
        events: [{ at: 250, movePpm: 62_000, ramp: 20, forcedPct: 300, rebound: { pct: 60, ticks: 24 } }],
      },
      hidden: { flipEvents: true, driftRangePpm: 6 },
    },
    starter: c4Spot,
    stars: [
      { kind: 'profit', value: 0, label: 'Finish with a profit as a fund' },
      {
        kind: 'fundingAtLeast',
        value: 2_500,
        label: 'Be paid at least $2,500 in funding, with no forced close',
      },
      { kind: 'hiddenMinPnlUsd', value: -500, label: 'Lose no more than $500 on any hidden day' },
    ],
    hiddenWindows: 10,
    bots: [
      { name: 'Coin', cls: 'scalper', starter: c4Spot, accounts: ['spot'] },
      {
        name: 'Perpetual',
        cls: 'scalper',
        starter: c4Perp,
        accounts: ['perp'],
        perp: { max: 20, leverage: 20, margin: 'isolated' },
      },
    ],
    coin: COINS.BTC,
    params: COIN_PARAMS,
  },
  {
    id: 'C5',
    title: 'Cascade',
    lesson:
      'When traders on borrowed money are closed by force, their selling pushes the price down and closes the next ones. The fall goes too far, and part of it comes back once the forced selling stops.',
    brief:
      'Dogecoin falls 9% in two and a half minutes as one forced close sets off the next. Your starter bot buys as soon as the price falls, at 20×, and is closed by force before the fall is over. Read Forced closes instead: wait until the forced selling has stopped, then buy what comes back. On these practice days a wave gives back about half its move.',
    cls: 'scalper',
    tier: 14,
    budget: 16,
    capitalUsd: 100_000,
    rivals: ['ned', 'wade', 'pam'],
    scenario: {
      modelledOn: 'Dogecoin on 10 October 2025, the largest wave of forced closes on record',
      ticks: 480,
      synth: {
        symbol: 'DOGE',
        price: 2_500_000,
        volumePerTick: 30_000,
        sigmaPpm: 300,
        volume: 'flat',
        funding: { basePpm: 300, chase: 12 },
        events: [
          // The first wave comes in two legs with a pause between them, and gives back half of the whole fall.
          { at: 150, movePpm: -50_000, ramp: 16, forcedPct: 400 },
          { at: 176, movePpm: -55_000, ramp: 16, forcedPct: 400, rebound: { pct: 95, ticks: 50 } },
          { at: 340, movePpm: -50_000, ramp: 20, forcedPct: 300, rebound: { pct: 50, ticks: 40 } },
        ],
      },
      hidden: { flipEvents: true, driftRangePpm: 8 },
    },
    starter: c5Starter,
    stars: [
      { kind: 'profit', value: 0, label: 'Finish with a profit' },
      { kind: 'cleanPnlAtLeast', value: 10_000, label: 'Earn at least $10,000 with no forced close' },
      {
        kind: 'hiddenNoForcedClose',
        value: 7,
        label: 'No forced close on any hidden day, and a profit on at least 7 of 10',
      },
    ],
    hiddenWindows: 10,
    bots: [
      {
        name: 'Scalper',
        cls: 'scalper',
        starter: c5Starter,
        accounts: ['perp', 'spot'],
        perp: { max: 50, leverage: 20, margin: 'isolated' },
      },
    ],
    coin: COINS.DOGE,
    params: COIN_PARAMS,
  },
  {
    id: 'C6',
    title: 'The Exchange',
    lesson:
      'A fund on a coin market is a set of choices: what each bot trades, at what leverage and on which margin, when it pays funding and when it is paid, and what it does when forced closes start.',
    brief:
      'Everything is open on Bitcoin today: two bots, spot and perpetual, leverage up to 50×, both margin modes. Six rivals trade it. Funding is high while the price climbs, and then two waves of forced closes hit. Your starter Maker quotes straight through the waves and your starter Scalper buys the first fall at 50×. Build a fund that earns in the quiet stretches and is still standing after the waves.',
    cls: 'scalper',
    tier: 15,
    budget: 32,
    capitalUsd: 250_000,
    rivals: ['larry', 'quinn', 'maya', 'ned', 'mo', 'pam'],
    scenario: {
      modelledOn: 'Bitcoin on a day with a high funding rate and two waves of forced closes',
      ticks: 720,
      synth: {
        symbol: 'BTC',
        price: 9_700_000,
        volumePerTick: 16_000,
        sigmaPpm: 240,
        driftPpm: 6,
        volume: 'flat',
        funding: {
          basePpm: 800,
          chase: 10,
          steps: [
            { at: 240, ppm: 2_200 },
            { at: 330, ppm: -600 },
            { at: 520, ppm: 900 },
            { at: 720, ppm: 400 },
          ],
        },
        events: [
          { at: 270, movePpm: -38_000, ramp: 14, forcedPct: 400 },
          { at: 292, movePpm: -40_000, ramp: 14, forcedPct: 400, rebound: { pct: 95, ticks: 50 } },
          { at: 540, movePpm: 45_000, ramp: 24, forcedPct: 300, rebound: { pct: 50, ticks: 40 } },
        ],
      },
      hidden: { flipEvents: true, driftRangePpm: 8 },
    },
    starter: c6Scalper,
    stars: [
      { kind: 'everyBotProfits', value: 0, label: 'Both bots finish with a profit' },
      {
        kind: 'cleanPnlAtLeast',
        value: 25_000,
        label: 'Earn at least $25,000 as a fund with no forced close',
      },
      { kind: 'hiddenMinPnlUsd', value: 0, label: 'No hidden day ends with a loss' },
    ],
    hiddenWindows: 10,
    bots: [
      {
        name: 'Scalper',
        cls: 'scalper',
        starter: c6Scalper,
        accounts: ['perp', 'spot'],
        perp: { max: 50, leverage: 50, margin: 'isolated' },
      },
      {
        name: 'Maker',
        cls: 'maker',
        starter: c6Maker,
        accounts: ['perp', 'spot'],
        perp: { max: 50, leverage: 5, margin: 'cross' },
      },
    ],
    coin: COINS.BTC,
    params: COIN_PARAMS,
  },
];

export const CRYPTO_CHAPTERS: CampaignChapter[] = [
  {
    n: 1,
    title: 'Coins and Contracts',
    blurb: 'A market that never shuts, the perpetual and its leverage, and the funding its holders pay.',
    levels: CHAPTER_COINS,
  },
  {
    n: 2,
    title: 'Waves',
    blurb: 'A coin held against a short, waves of forced closes, and an exchange where everything is open.',
    levels: CHAPTER_WAVES,
  },
];
