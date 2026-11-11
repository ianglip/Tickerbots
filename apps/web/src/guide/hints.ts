/**
 * A campaign level's hints: one way to play the level, a step at a time, on the coach's strip.
 *
 * They are the steps of the level's walk of kind 'hints' (guide/walks), and they are not a lesson:
 * nothing is locked, the board is the player's own bot for that level, with the workshop's slot limit,
 * and a run earns its stars as any run does. The strip rings the control a step is about, ticks what
 * the step asks for, and "Show me" does it. Back and Next always answer, so a step can be passed over.
 *
 * Hints are off until the player switches them on: in a level's workshop for that level, or in the
 * options for every level they have not switched by hand (Prefs.levelHints). They show in the workshop
 * and in the pit of the level they belong to, and nowhere else; the step reached is kept by level
 * (store.ts, HintsAt), so leaving and coming back keeps the place.
 *
 * The steps follow a set build that begins from the level's starter fund (or the fund the walk brings).
 * A board that holds something else when hints are first shown is asked about, once: start from the
 * hints' fund, or keep the bot and read along. Whenever the hints put a fund on the board, every bot
 * that was there is saved as a version first.
 */
import { LEVEL_BY_ID, type Loadout, starterLoadout } from '@tb/content';
import { loadoutOf, type Setup, type SpaceMark, slotKey, useStore } from '../store.ts';
import { markOf, shapeOf } from './marks.ts';
import type { AppState, Walk } from './types.ts';
import { hintsOf } from './walks/index.ts';

type Shown = Pick<AppState, 'walk' | 'screen' | 'levelId' | 'run' | 'ranked' | 'hintsAt' | 'prefs'>;

/** Whether a level's hints are switched on: by hand on that level, else by the option. */
export function hintsOn(s: Pick<AppState, 'hintsAt' | 'prefs'>, levelId: string): boolean {
  return s.hintsAt[levelId]?.on ?? s.prefs.levelHints;
}

/**
 * The hints that belong to where the player is, switched on or not: those of the level open in the
 * workshop, or of the level whose session is in the pit. None while a locked lesson is played, on any
 * other screen, or while the pit shows a day of a ranked match or another level's run.
 */
export function hintsHere(s: Pick<Shown, 'walk' | 'screen' | 'levelId' | 'run' | 'ranked'>): Walk | null {
  if (s.walk) return null;
  const here = s.screen === 'workshop' || (s.screen === 'arena' && !s.ranked && s.run?.levelId === s.levelId);
  return here ? hintsOf(s.levelId) : null;
}

/** The hints on the strip right now, and the step they are at; null when none are shown. */
export function hintsShown(s: Shown): { walk: Walk; step: number } | null {
  const walk = hintsHere(s);
  const at = s.hintsAt[s.levelId];
  // Not before the player has started on them: a board that holds something else is asked about first.
  if (!walk || !hintsOn(s, s.levelId) || !at?.begun) return null;
  return { walk, step: Math.max(0, Math.min(walk.steps.length, at.step)) };
}

/** The same, for a component: it draws again when the hints, or their step, change. */
export function useHints(): { walk: Walk; step: number } | null {
  const id = useStore((s) => hintsShown(s)?.walk.id ?? null);
  const step = useStore((s) => hintsShown(s)?.step ?? 0);
  const levelId = useStore((s) => s.levelId);
  const walk = id === null ? null : hintsOf(levelId);
  return walk && walk.id === id ? { walk, step } : null;
}

/** The fund a level's hints begin from: the one the walk brings, else the level's starter. */
export function startFund(walk: Walk): Loadout {
  const lv = LEVEL_BY_ID.get(walk.levelId!)!;
  return walk.start?.(lv) ?? starterLoadout(lv);
}

/**
 * The level's fund as the hints expect it when a step begins, the way a saved game keeps a fund
 * (guide/marks.ts): only what is not the level's starter. Put on the level, it leaves the save exactly
 * as following the hints from the start would have.
 */
function markAt(walk: Walk, step: number): SpaceMark {
  const at = walk.steps[Math.max(0, Math.min(walk.steps.length - 1, step))];
  const mark = at ? markOf(walk.id, at.id) : null;
  if (mark) return mark;
  // No mark is kept for this step: the fund the hints begin from, kept the same way.
  const levelId = walk.levelId!;
  const fund = startFund(walk);
  return {
    drafts: Object.fromEntries(fund.bots.map((b, k) => [slotKey(levelId, k), b.playbook])),
    setups: { [levelId]: { accounts: fund.bots.map((b) => b.account), desk: fund.desk } },
  };
}

/** The fund the hints expect on the board as a step begins. */
export function fundAt(walk: Walk, step: number): Loadout {
  const mark = markAt(walk, step);
  return loadoutOf({ drafts: mark.drafts, setups: mark.setups as Record<string, Setup> }, walk.levelId!);
}

/** Whether two funds are built alike: every bot ticket for ticket, the trade types, and the desk. */
export function sameFund(a: Loadout, b: Loadout): boolean {
  return (
    a.bots.length === b.bots.length &&
    a.bots.every((bot, k) => {
      const other = b.bots[k]!;
      return bot.account === other.account && shapeOf(bot.playbook) === shapeOf(other.playbook);
    }) &&
    JSON.stringify(a.desk) === JSON.stringify(b.desk)
  );
}

type Board = Pick<AppState, 'drafts' | 'setups' | 'hintsAt'>;

/** The level's fund is its starter still: the player has built nothing there. */
function untouched(s: Board, walk: Walk): boolean {
  const lv = LEVEL_BY_ID.get(walk.levelId!)!;
  return sameFund(loadoutOf(s, lv.id), starterLoadout(lv));
}

/**
 * Whether switching a level's hints on has something to ask: the board holds a bot of the player's own,
 * which is not the one the hints have built by the step they are at.
 */
export function asksFirst(s: Board, walk: Walk): boolean {
  const levelId = walk.levelId!;
  if (s.hintsAt[levelId]?.begun) return false;
  const board = loadoutOf(s, levelId);
  return !untouched(s, walk) && !sameFund(board, fundAt(walk, s.hintsAt[levelId]?.step ?? 0));
}

/** How the workshop puts a fund on its boards, so that its Undo takes the change back. */
type Put = (fund: SpaceMark) => void;
let workshop: Put | null = null;

/** The workshop says how it puts a fund on its boards, for as long as it is open. Returns the way to take that back. */
export function boardTakes(put: Put): () => void {
  workshop = put;
  return () => {
    if (workshop === put) workshop = null;
  };
}

/**
 * Put a fund on the open level's boards. Every bot that was there is saved as a version first, and in
 * the workshop Undo brings the bot on the board back.
 */
function putFund(fund: SpaceMark): void {
  const s = useStore.getState();
  s.saveFundVersions();
  if (workshop && s.screen === 'workshop') workshop(fund);
  else s.putMark(s.levelId, fund);
}

/** Switch a level's hints on or off by hand. Switched on after they were read to the end, they start over. */
export function switchHints(levelId: string, on: boolean): void {
  const s = useStore.getState();
  const walk = hintsOf(levelId);
  const at = s.hintsAt[levelId];
  const over = !!walk && !!at && at.step >= walk.steps.length;
  s.setHintsAt(levelId, on && over ? { on, step: 0, begun: false } : { on });
}

/**
 * Read a level's hints again from the first. They are not started yet: the board holds the bot they
 * ended with, so the workshop asks whether to build it again from the start or to keep it.
 */
export function rereadHints(levelId: string): void {
  useStore.getState().setHintsAt(levelId, { on: true, step: 0, begun: false });
}

/**
 * Start on the open level's hints. `fresh` puts the fund they build from on the board; without it the
 * player keeps the bot they have and reads along. Either way the question is not asked again.
 */
export function beginHints(walk: Walk, fresh: boolean): void {
  const s = useStore.getState();
  if (s.levelId !== walk.levelId) return;
  if (fresh) {
    if (!sameFund(loadoutOf(s, s.levelId), fundAt(walk, 0))) putFund(markAt(walk, 0));
    s.setHintsAt(s.levelId, { begun: true, step: 0 });
  } else s.setHintsAt(s.levelId, { begun: true });
}

/** Put the fund the hints expect at a step on the open level's boards. What was there is saved as versions. */
export function putStep(walk: Walk, step: number): void {
  if (useStore.getState().levelId === walk.levelId) putFund(markAt(walk, step));
}

/**
 * Called while a level's hints are switched on and not yet started, with nothing to ask: start them. A
 * level the player has not touched takes the fund the hints build from, when that is not its starter.
 */
export function beginQuietly(walk: Walk): void {
  const s = useStore.getState();
  if (s.levelId !== walk.levelId || s.hintsAt[s.levelId]?.begun || asksFirst(s, walk)) return;
  beginHints(walk, untouched(s, walk) && (s.hintsAt[s.levelId]?.step ?? 0) === 0);
}
