/**
 * Trade types: the account a bot trades through.
 *
 * The account decides how big a position the bot may hold for each dollar of its own money, whether it
 * may sell shares it does not own, what holding a position costs, and when the exchange steps in and
 * closes the position for it. Rates are per five-second tick and far above real ones, so that a cost a
 * real trader feels over weeks is felt inside one short session.
 */
import type { AccountSpec } from '@tb/engine';

export type AccountId = 'classic' | 'cash' | 'margin' | 'futures' | 'spot' | 'perp';

/**
 * What stands behind a position on a perpetual. Isolated: only the margin set aside for that position,
 * its cost over the leverage. Cross: everything in the bot's account.
 */
export type MarginMode = 'isolated' | 'cross';

/** A perpetual account's own settings, chosen bot by bot. */
export interface AccountDials {
  /** The leverage setting, as a whole multiple: one of `LEVERAGE_STOPS`. */
  leverage?: number;
  margin?: MarginMode;
}

/** The stops of a perpetual's leverage setting. */
export const LEVERAGE_STOPS: readonly number[] = [1, 2, 3, 5, 10, 20, 50];
/** What a perpetual starts with when a level says nothing else. */
export const DEFAULT_LEVERAGE = 5;
export const DEFAULT_MARGIN: MarginMode = 'isolated';
/** A perpetual is closed by force when the margin behind it falls under this share of its value. */
export const PERP_MAINT_BPS = 50;
/** What a forced close of a perpetual costs, as a share of the position's value. */
export const PERP_LIQ_FEE_BPS = 50;

export interface AccountDef {
  id: AccountId;
  name: string;
  /** One line for a picker. */
  blurb: string;
  /** The rules in plain English, one per line. */
  rules: string[];
  /** Position allowed for each dollar of the bot's own money, times 100. */
  leverageX100: number;
  shorts: boolean;
  /** Left out for the pit account, which the engine runs without any of the checks below. */
  spec?: AccountSpec;
  /** The account has a leverage setting and a margin mode of its own (`AccountDials`). */
  dials?: true;
  /** An account of the coin markets. */
  coin?: true;
}

const MARGIN: AccountSpec = {
  leverageBps: 20_000,
  shorts: true,
  borrowPpb: 2_000,
  financePpb: 1_000,
  maintBps: 3_000,
  liqFeeBps: 5,
  benchTicks: 30,
};

export const ACCOUNTS: AccountDef[] = [
  {
    id: 'classic',
    name: 'Pit account',
    blurb:
      'The plain account from the first levels. Buy or sell short up to your own money, with no holding costs.',
    rules: [
      'Position up to 1× your money, long or short.',
      'Holding a position costs nothing.',
      'Never closed by force.',
    ],
    leverageX100: 100,
    shorts: true,
  },
  {
    id: 'cash',
    name: 'Shares, cash only',
    blurb:
      'Buy shares with your own money. You cannot sell what you do not own, so you only profit when the price rises.',
    rules: [
      'Position up to 1× your money, long only.',
      'No short selling.',
      'Holding a position costs nothing.',
      'Never closed by force.',
    ],
    leverageX100: 100,
    shorts: false,
    spec: { ...MARGIN, leverageBps: 10_000, shorts: false, borrowPpb: 0, financePpb: 0, maintBps: 0 },
  },
  {
    id: 'margin',
    name: 'Shares on margin',
    blurb: 'Borrow to trade up to twice your money, and sell short. Borrowing costs a little on every tick.',
    rules: [
      'Position up to 2× your money, long or short.',
      'A short pays a borrow fee on every tick: about $2 per $1 million.',
      'Money borrowed to buy pays interest on every tick: about $1 per $1 million.',
      'Closed by force if your money falls below 30% of the position.',
    ],
    leverageX100: 200,
    shorts: true,
    spec: MARGIN,
  },
  {
    id: 'futures',
    name: 'Futures',
    blurb:
      'A contract on the price, not the shares. Up to 20× your money either way, with no holding costs, and a forced close if it goes against you.',
    rules: [
      'Position up to 20× your money, long or short.',
      'Holding a position costs nothing.',
      'Closed by force if your money falls below 3% of the position. At full size that is a move of about 2% against you.',
      'After a forced close the bot sits out for 30 ticks and pays a small fee.',
    ],
    leverageX100: 2_000,
    shorts: true,
    spec: {
      leverageBps: 200_000,
      shorts: true,
      borrowPpb: 0,
      financePpb: 0,
      maintBps: 300,
      liqFeeBps: 5,
      benchTicks: 30,
    },
  },
  {
    id: 'spot',
    name: 'Spot',
    blurb:
      'Buy the coin itself with your own money. You cannot sell what you do not hold, so you only profit when the price rises.',
    rules: [
      'Position up to 1× your money, long only.',
      'No short selling and no borrowing.',
      'Holding a position costs nothing.',
      'Never closed by force.',
    ],
    leverageX100: 100,
    shorts: false,
    spec: { ...MARGIN, leverageBps: 10_000, shorts: false, borrowPpb: 0, financePpb: 0, maintBps: 0 },
    coin: true,
  },
  {
    id: 'perp',
    name: 'Perpetual',
    blurb:
      'A contract on the coin’s price that never expires. Trade long or short, up to the leverage you set. Holders pay or are paid funding, and a position is closed by force when its margin runs out.',
    rules: [
      'Position up to your leverage setting times your money, long or short.',
      'At each funding payment, longs pay shorts the funding rate. When the rate is below zero, shorts pay longs.',
      'Closed by force when the margin behind the position falls under 0.5% of its value.',
      'A forced close costs 0.5% of the position, and the bot sits out for 30 ticks.',
    ],
    leverageX100: DEFAULT_LEVERAGE * 100,
    shorts: true,
    spec: {
      leverageBps: DEFAULT_LEVERAGE * 10_000,
      shorts: true,
      borrowPpb: 0,
      financePpb: 0,
      maintBps: PERP_MAINT_BPS,
      liqFeeBps: PERP_LIQ_FEE_BPS,
      benchTicks: 30,
      perp: true,
      isolated: true,
    },
    dials: true,
    coin: true,
  },
];

export const ACCOUNT_BY_ID = new Map(ACCOUNTS.map((a) => [a.id, a]));

/** A leverage setting as the account will take it: the nearest stop at or under what was asked. */
export function leverageStop(asked: number | undefined): number {
  const want = asked ?? DEFAULT_LEVERAGE;
  let best = LEVERAGE_STOPS[0]!;
  for (const stop of LEVERAGE_STOPS) if (stop <= want) best = stop;
  return best;
}

/** A perpetual account at a leverage setting and a margin mode. */
export function perpSpec(dials: AccountDials = {}): AccountSpec {
  return {
    leverageBps: leverageStop(dials.leverage) * 10_000,
    shorts: true,
    borrowPpb: 0,
    financePpb: 0,
    maintBps: PERP_MAINT_BPS,
    liqFeeBps: PERP_LIQ_FEE_BPS,
    benchTicks: 30,
    perp: true,
    ...((dials.margin ?? DEFAULT_MARGIN) === 'isolated' ? { isolated: true } : {}),
  };
}

/** The engine's numbers for a trade type. A perpetual's follow the bot's own settings. */
export function accountSpec(id: AccountId, dials?: AccountDials): AccountSpec | undefined {
  return id === 'perp' ? perpSpec(dials) : ACCOUNT_BY_ID.get(id)?.spec;
}

/** Position allowed for each dollar of the bot's own money, times 100, with the bot's own settings. */
export function leverageX100(id: AccountId, dials?: AccountDials): number {
  return id === 'perp' ? leverageStop(dials?.leverage) * 100 : (ACCOUNT_BY_ID.get(id)?.leverageX100 ?? 100);
}

/**
 * How far the price can move against a perpetual position opened at a leverage setting before it is
 * closed by force, in basis points of the entry price. With isolated margin that holds whatever the
 * position's size. With cross margin it is the figure for a position at the full cap.
 */
export function perpRoomBps(leverage: number, side: 'long' | 'short' = 'long'): number {
  const lev = leverageStop(leverage);
  // Long: the forced close comes at entry × (1 − 1/L) ÷ (1 − m). Short: entry × (1 + 1/L) ÷ (1 + m).
  const m = PERP_MAINT_BPS;
  if (side === 'long') {
    const stop = Math.floor(((10_000 - 10_000 / lev) * 10_000) / (10_000 - m));
    return Math.max(0, 10_000 - stop);
  }
  return Math.max(0, Math.floor(((10_000 + 10_000 / lev) * 10_000) / (10_000 + m)) - 10_000);
}
