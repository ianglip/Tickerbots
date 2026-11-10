/**
 * Short hands for the lessons played on a fund: the fund bar's tabs, the news desk's readers and their
 * fields, and a step in two moves (try a setting, then put it back).
 */
import type { ReaderSpec } from '@tb/desk';
import type { Ctx } from './types.ts';

/** The fund's reader in this place on the desk, counted from 1 as its card is. */
export const readerAt = (c: Ctx, n = 1): ReaderSpec | undefined => c.fund.desk.readers[n - 1];

/** A reader's card on the desk. */
export const card = (n = 1) => `[aria-label^="Reader ${n}:"]`;
/** The top of a reader's card: its number, its name and Remove. The card itself is taller than the desk. */
export const cardHead = (n = 1) => `${card(n)} .reader-head`;
/** A field of a reader's card, by its label. Every card has the same labels, so the card is named too. */
export const inCard = (label: string, n = 1) => `label:${label}@${card(n)}`;
/** A button of a reader's card, by its words. */
export const cardButton = (words: string, n = 1) => `text:${words}@${card(n)}`;

/** The fund bar's tab for one of the bots, counted from 1. */
export const botTab = (n = 1) => `.fund-tabs .fund-tab:nth-child(${n})`;
/** The fund bar's tab for the news desk: the last one. */
export const DESK_TAB = '.fund-tabs .fund-tab:last-child';
/**
 * The head of "Today's news, through this desk": its name and the count of signals sent. The news
 * itself runs on below it, further than the desk can show at once.
 */
export const PREVIEW = '.desk-preview-head';

/**
 * For a step's `enter`: bring a control of the desk into view inside the desk's own scrolling panel.
 * The desk is taller than the screen, and the control for the next step may be above what is showing.
 */
export const reveal =
  (at: string, block: 'center' | 'start' = 'center') =>
  (c: Ctx): void => {
    c.el(at)?.scrollIntoView({ block, inline: 'nearest' });
  };
/** One of the trade types in the fund bar, by the words on its button. */
export const tradeType = (words: string) => `text:${words}@.trade-type`;

/** The pit's Play button, and one of its speeds. */
export const PLAY = '.transport .play';
export const speed = (times: number) => `text:${times}×@.speeds`;

/**
 * A step in two moves: change something to see what it does, then put it back. `there` holds from the
 * moment the change was first seen; `back` only after that, once the setting is as it should stay.
 * Give `enter` to the step, so playing it again asks for both moves again.
 */
export function thereAndBack(changed: (c: Ctx) => boolean, restored: (c: Ctx) => boolean) {
  let seen = false;
  return {
    enter: () => {
      seen = false;
    },
    there: (c: Ctx) => {
      if (changed(c)) seen = true;
      return seen;
    },
    back: (c: Ctx) => seen && restored(c),
    /** The first move has been made. */
    tried: () => seen,
  };
}
