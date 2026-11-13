/**
 * Short hands for writing a lesson's steps: the three kinds of step, checks, the ghost's moves, and the
 * places a step can happen. A lesson file reads as a list of these.
 */
import type { Auto, Check, Ctx, PitScene, Step, Where } from './types.ts';

type Extra = Partial<Omit<Step, 'id' | 'title' | 'body' | 'kind'>>;

/** A full-screen card: the opening of a lesson. */
export function scene(id: string, title: string, body: string, extra: Extra = {}): Step {
  return { id, title, body, kind: 'scene', ...extra };
}

/** Something to notice. The player presses Next. */
export function look(id: string, title: string, body: string, extra: Extra = {}): Step {
  return { id, title, body, kind: 'look', ...extra };
}

/** Something to do. It is done when every check holds, however the player got there. */
export function task(id: string, title: string, body: string, extra: Extra & { checks: Check[] }): Step {
  return { id, title, body, kind: 'do', ...extra };
}

/** One thing a step needs, in the words the tick list shows. */
export function check(label: string, ok: (c: Ctx) => boolean): Check {
  return { label, ok };
}

/** A check that counts from the moment it is first true: a menu that was opened, a word that was read. */
export function once(label: string, ok: (c: Ctx) => boolean): Check {
  return { label, ok, once: true };
}

/* ── The ghost's moves ─────────────────────────────────────── */

type When = (c: Ctx) => boolean;

export const click = (at: string, when?: When): Auto => ({ do: 'click', at, when });
/** Rest the pointer on something for a moment: a market word's card opens, then closes. */
export const hover = (at: string, when?: When): Auto => ({ do: 'hover', at, when });
export const pick = (at: string, value: string, when?: When): Auto => ({ do: 'pick', at, value, when });
export const type = (at: string, text: string, when?: When): Auto => ({ do: 'type', at, text, when });
export const tick = (at: string, on: boolean, when?: When): Auto => ({ do: 'check', at, on, when });
/** Right-click `at`, then choose `item` ("Add a part under this > Close" goes through two pages). */
export const menu = (at: string, item: string, when?: When): Auto => ({ do: 'menu', at, item, when });
export const press = (
  key: string,
  mods: { ctrl?: boolean; shift?: boolean; alt?: boolean; at?: string } = {},
  when?: When,
): Auto => ({ do: 'key', key, ...mods, when });
export const drag = (at: string, to: string, side: 'before' | 'after' | 'into', when?: When): Auto => ({
  do: 'drag',
  at,
  to,
  side,
  when,
});
export const wait = (ms: number): Auto => ({ do: 'wait', ms });
/** Wait for something to be on the page. */
export const until = (at: string, when?: When): Auto => ({ do: 'until', at, when });
/** Wait for something to leave the page. */
export const untilGone = (at: string, when?: When): Auto => ({ do: 'until', at, gone: true, when });

/** Choose from the board's own menu (the Board button over the playbook). */
export const boardMenu = (item: string): Auto[] => [click('.board-menu-btn'), click(`text:${item}@.menu`)];
/** Whether a menu is open: a step that asks for a menu's entry rings the entry then, and its ticket before. */
export const menuOpen = (c: Ctx): boolean => c.el('.menu') !== null;
/** Close a menu that stays open after a choice (zoom steps, view switches). */
export const closeMenu = (): Auto => press('Escape', { at: '.menu' }, (c) => c.el('.menu') !== null);

/* ── Where a step happens ──────────────────────────────────── */

/** The board of one of the level's bots (the first, unless told otherwise). */
export const board = (bot = 0): Where => ({ screen: 'workshop', view: 'bot', bot });
export const DESK: Where = { screen: 'workshop', view: 'desk' };
export const PIT: Where = { screen: 'arena' };
export const LIVE: Where = { screen: 'live' };

/* ── Controls many lessons point at ────────────────────────── */

/** A field of the ticket editor, by its label. */
export const field = (label: string) => `label:${label}@.inspector`;
/** A ticket on the board whose sentence contains this. */
export const ticket = (says: string) => `ticket:${says}`;
/** A part in the parts list, by name. */
export const part = (name: string) => `part:${name}`;
export const START = '.playbook .ticket.root';
export const RUN = '.run-btn';
/** A screen's button in the top bar. */
export const nav = (screen: 'academy' | 'workshop' | 'arena' | 'live' | 'ladder') =>
  `.nav [data-nav="${screen}"]`;

/* ── The pit ───────────────────────────────────────────────── */

/** The pit's Play button, and one of its speed buttons. */
export const PLAY = '.transport .play';
export const speed = (x: number) => `text:${x}×@.speeds`;

/** The last tick of the session in the pit: its closing bell. */
export const bell = (c: Ctx): number | null => (c.s.run ? c.s.run.ticks - 1 : null);
/** The session in the pit has played to its closing bell. */
export const sessionOver = (c: Ctx): boolean =>
  c.s.run !== null && !c.s.playing && c.s.tick >= c.s.run.ticks - 1;

/**
 * The pit's results are up: the session is at its bell and they were not put away, or a lesson's step
 * holds them open. Read from the game's state, so it is true before the page has drawn them.
 */
export const resultsUp = (c: Ctx): boolean =>
  c.s.resultsHold === 'open' || (c.s.resultsHold === 'auto' && sessionOver(c) && !c.s.resultsShut);

/** A step that watches the session play: the clock runs, and the results keep out of the way. */
export const PLAYING: PitScene = { clock: 'run' };
/** The same for a step that sends the player on to the results: they open at the bell, as they do outside a lesson. */
export const PLAYS_OUT: PitScene = { clock: 'run', results: 'auto' };
/** A step about the results: the session is at its bell, and they stay open. */
export const RESULTS: PitScene = { results: 'open' };
/**
 * A step that asks the player to play the session out. The clock is as they left it and the results
 * open at the bell. When the session has already run out (the transport is theirs at every step), the
 * step is passed over: the step after it opens the results.
 */
export const TO_BELL: Pick<Step, 'pit' | 'skip'> = {
  pit: { clock: 'keep', results: 'auto' },
  skip: sessionOver,
};
