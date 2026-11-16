/**
 * The words for a bot's trade type in the workshop's fund bar: the line beside the picker, and the
 * cards of a perpetual's two settings, leverage and margin. Every number here comes from the account's
 * own rules (packages/content/src/accounts.ts), so the words say what the engine does.
 */
import {
  type AccountDials,
  type AccountId,
  type LevelDef,
  leverageX100,
  type MarginMode,
  perpRoomBps,
} from '@tb/content';
import { GLOSSARY } from '../analyst/glossary.ts';
import type { TipInfo } from '../ui/Tip.tsx';

/**
 * How far the price can move against a perpetual position at a leverage setting before it is closed by
 * force, as a player reads it: "4.5%". The middle of a long's room and a short's, which differ by a
 * hair (4.53% and 4.47% at 20×).
 */
export function roomText(leverage: number): string {
  const bps = (perpRoomBps(leverage, 'long') + perpRoomBps(leverage, 'short')) / 2;
  return `${Number((bps / 100).toFixed(1))}%`;
}

/**
 * About how many shares a bot may hold on a level (on a coin level, lots): its money over the price,
 * times what its trade type lends at its own settings. "About", because the price a day opens at
 * differs a little from day to day.
 */
export function capOf(level: LevelDef, account: AccountId, dials: AccountDials = {}): number {
  const unlevered = (level.capitalUsd * 10_000) / level.scenario.synth.price;
  return Math.max(1, Math.floor((unlevered * leverageX100(account, dials)) / 100));
}

/** The line beside the trade-type picker: what the bot may hold, and when it is closed by force. */
export function tradeNote(account: { id: AccountId; shorts: boolean }, dials: AccountDials = {}): string {
  const x = leverageX100(account.id, dials) / 100;
  const head = `Up to ${x}×, ${account.shorts ? 'long or short' : 'long only'}`;
  if (account.id === 'spot') return `${head}. Never closed by force.`;
  if (account.id !== 'perp') return head;
  const room = roomText(x);
  return dials.margin === 'cross'
    ? `${head}. At full size, a move of about ${room} against it closes it by force, and takes the account with it.`
    : `${head}. A move of about ${room} against a position closes it by force.`;
}

/** The card of one stop of the leverage setting. */
export function leverageInfo(leverage: number): TipInfo {
  const set = Number((100 / leverage).toFixed(1));
  return {
    title: `Leverage ${leverage}×`,
    what:
      leverage === 1
        ? 'The bot may hold a position as big as its own money, long or short, and the whole of it is set aside as margin.'
        : `The bot may hold a position up to ${leverage} times its own money, long or short. ${set}% of the position’s value is set aside as its margin.`,
    why: `On isolated margin, a move of about ${roomText(leverage)} against a position uses that margin up, and the exchange closes the position by force. A lower setting leaves more room.`,
  };
}

/** The card of a margin mode, with the room it leaves at the bot's leverage setting. */
export function marginInfo(mode: MarginMode, leverage: number): TipInfo {
  const room = roomText(leverage);
  return mode === 'cross'
    ? {
        title: GLOSSARY.cross.title,
        what: GLOSSARY.cross.what,
        also: `A position at the full ${leverage}× is closed by force after a move of about ${room} against it. A smaller one can take a bigger move, because the rest of the account stands behind it.`,
        why: GLOSSARY.cross.why,
      }
    : {
        title: GLOSSARY.isolated.title,
        what: GLOSSARY.isolated.what,
        also: `At ${leverage}× a move of about ${room} against a position closes it by force, whatever its size.`,
        why: GLOSSARY.isolated.why,
      };
}
