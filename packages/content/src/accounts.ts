/**
 * Trade types: the account a bot trades through.
 *
 * The account decides how big a position the bot may hold for each dollar of its own money, whether it
 * may sell shares it does not own, what holding a position costs, and when the exchange steps in and
 * closes the position for it. Rates are per five-second tick and far above real ones, so that a cost a
 * real trader feels over weeks is felt inside one short session.
 */
import type { AccountSpec } from '@tb/engine';

export type AccountId = 'classic' | 'cash' | 'margin' | 'futures';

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
];

export const ACCOUNT_BY_ID = new Map(ACCOUNTS.map((a) => [a.id, a]));

export function accountSpec(id: AccountId): AccountSpec | undefined {
  return ACCOUNT_BY_ID.get(id)?.spec;
}
