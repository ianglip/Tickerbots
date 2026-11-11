/**
 * Hints: one way to play a campaign level, a step at a time, on the coach's strip.
 *
 * They are the steps of the level's walk of kind 'hints' (guide/walks), and they are not a lesson:
 * nothing is locked, the board is the player's own fund for that level, with the workshop's slot limit,
 * and a run earns its stars as any run does. The strip rings the control a step is about, ticks what
 * the step asks for, and "Show me" does it. Back and Next always answer, so a step can be passed over.
 *
 * Hints are one setting for the whole campaign (Prefs.levelHints), off until the player switches it on:
 * with the Hints switch in any level's workshop, or with the row in the options, which are the same
 * switch. On, every level that has hints shows them, in its workshop and in its own pit, and nowhere
 * else. What is kept by level is only where the player is there (store.ts, HintsAt): the step reached,
 * whether they have started, whether the strip is put away there, and a fund of their own that the
 * hints replaced.
 *
 * The steps follow a set build that begins from the level's starter fund (or the fund the walk brings).
 * On a level whose board is still its starter the hints simply begin. A board that holds something else
 * is asked about, once for that level: start from the hints' fund, keep it and read along, or not now.
 * "Not now" leaves the setting on and keeps the strip away on that level, where "Show hints here" brings
 * it back.
 *
 * Nothing of the player's is lost when the hints put a fund on the board. The whole fund that was there
 * is kept (every bot's playbook, the trade types and the news desk) and offered back in one press, and
 * every bot is saved as a version as well.
 */
import { LEVEL_BY_ID, type Loadout, levelBots, starterLoadout } from '@tb/content';
import type { Playbook } from '@tb/playbook';
import { hasFund, loadoutOf, type Setup, type SpaceMark, slotKey, useStore } from '../store.ts';
import { markOf, shapeOf } from './marks.ts';
import type { AppState, Walk } from './types.ts';
import { hintsOf } from './walks/index.ts';

type Shown = Pick<AppState, 'walk' | 'screen' | 'levelId' | 'run' | 'ranked' | 'hintsAt' | 'prefs'>;

/** What a level's fund is called where the player reads it: a bot, until a level has more than that. */
export function fundWord(levelId: string): 'fund' | 'bot' {
  const lv = LEVEL_BY_ID.get(levelId);
  return lv && hasFund(lv) ? 'fund' : 'bot';
}

/** Whether hints are switched on: one setting, for every level. */
export function hintsOn(s: Pick<AppState, 'prefs'>): boolean {
  return s.prefs.levelHints;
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
  // Not before the player has started on them here (a board that holds something else is asked about
  // first), and not where they have put the strip away.
  if (!walk || !hintsOn(s) || !at?.begun || at.away) return null;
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

/** A fund kept the way the save keeps it, as the fund it is on its level. */
function fundOf(mark: SpaceMark, levelId: string): Loadout {
  return loadoutOf({ drafts: mark.drafts, setups: mark.setups as Record<string, Setup> }, levelId);
}

/** The fund the hints expect on the board as a step begins. */
export function fundAt(walk: Walk, step: number): Loadout {
  return fundOf(markAt(walk, step), walk.levelId!);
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
function untouched(s: Pick<Board, 'drafts' | 'setups'>, levelId: string): boolean {
  const lv = LEVEL_BY_ID.get(levelId)!;
  return sameFund(loadoutOf(s, levelId), starterLoadout(lv));
}

/**
 * Whether a level's hints have something to ask before they start: the board holds a fund of the
 * player's own, which is not the one the hints have built by the step they are at. Not once they have
 * started there, and not while the player has put them away there ("Not now").
 */
export function asksFirst(s: Board, walk: Walk): boolean {
  const levelId = walk.levelId!;
  const at = s.hintsAt[levelId];
  if (at?.begun || at?.away) return false;
  return !untouched(s, levelId) && !sameFund(loadoutOf(s, levelId), fundAt(walk, at?.step ?? 0));
}

/* ── The player's own fund, kept while the hints' is on the board ───────────── */

/** A level's fund as the save keeps it right now: only what the player has changed from the starter. */
function saveOf(s: Pick<Board, 'drafts' | 'setups'>, levelId: string): SpaceMark {
  const drafts: Record<string, Playbook> = {};
  levelBots(LEVEL_BY_ID.get(levelId)!).forEach((_, k) => {
    const key = slotKey(levelId, k);
    const pb = s.drafts[key];
    if (pb) drafts[key] = pb;
  });
  const setup = s.setups[levelId];
  return { drafts, setups: setup ? { [levelId]: setup } : {} };
}

/** The last answer of `fundKept`, by what it was worked out from: the pit's clock ticks many times a second. */
let keptMemo: {
  drafts: unknown;
  setups: unknown;
  mine: SpaceMark;
  levelId: string;
  differs: boolean;
} | null = null;

/**
 * The fund of the player's own that is kept for a level and can be put back: the one the hints replaced,
 * for as long as it is not what the board holds. Null when there is nothing to put back.
 */
export function fundKept(s: Board, levelId: string): SpaceMark | null {
  const mine = s.hintsAt[levelId]?.mine;
  if (!mine || !LEVEL_BY_ID.has(levelId)) return null;
  const m = keptMemo;
  const fresh =
    m !== null && m.drafts === s.drafts && m.setups === s.setups && m.mine === mine && m.levelId === levelId;
  const differs = fresh ? m.differs : !sameFund(loadoutOf(s, levelId), fundOf(mine, levelId));
  if (!fresh) keptMemo = { drafts: s.drafts, setups: s.setups, mine, levelId, differs };
  return differs ? mine : null;
}

/** Whether a level has a fund of the player's own to put back. For a component: it draws again when that changes. */
export function useFundKept(levelId: string): boolean {
  return useStore((s) => fundKept(s, levelId) !== null);
}

/**
 * How the workshop puts a fund on its boards, so that its Undo takes the change back. `mine` says the
 * fund is the player's own, put back; otherwise it is the hints'.
 */
type Put = (fund: SpaceMark, mine: boolean) => void;
let workshop: Put | null = null;

/** The workshop says how it puts a fund on its boards, for as long as it is open. Returns the way to take that back. */
export function boardTakes(put: Put): () => void {
  workshop = put;
  return () => {
    if (workshop === put) workshop = null;
  };
}

/** Put a fund on the open level's boards. In the workshop, Undo brings the bot on the board back. */
function place(fund: SpaceMark, mine: boolean): void {
  const s = useStore.getState();
  s.saveFundVersions();
  if (workshop && s.screen === 'workshop') workshop(fund, mine);
  else s.putMark(s.levelId, fund);
}

/**
 * Put a fund of the hints' on the open level's boards. The fund that was there is kept whole first,
 * unless a fund of the player's own is being kept already (then the board holds the hints' fund, or
 * what the player has made of it) or the level was never touched. Every bot is saved as a version too.
 */
function putFund(fund: SpaceMark): void {
  const s = useStore.getState();
  const levelId = s.levelId;
  if (fundKept(s, levelId) === null && !untouched(s, levelId))
    s.setHintsAt(levelId, { mine: structuredClone(saveOf(s, levelId)) });
  place(fund, false);
}

/**
 * Put the player's own fund back on a level: every bot's playbook, the trade types and the news desk,
 * as they were when the hints replaced them. The bots that were on the board are saved as versions.
 */
export function putMineBack(levelId: string): void {
  const s = useStore.getState();
  const mine = fundKept(s, levelId);
  if (!mine || s.levelId !== levelId) return;
  place(mine, true);
  useStore.getState().setHintsAt(levelId, { mine: undefined });
}

/* ── Switching, starting, and putting away ──────────────────────────────────── */

/**
 * Bring a level's hints back where the player had put them away. Read to the end, they start over, and
 * a board that holds something else is asked about again.
 */
export function showHere(levelId: string): void {
  const s = useStore.getState();
  const walk = hintsOf(levelId);
  const at = s.hintsAt[levelId];
  if (!walk || !at) return;
  const over = at.step >= walk.steps.length;
  if (at.away || over) s.setHintsAt(levelId, over ? { away: false, step: 0, begun: false } : { away: false });
}

/**
 * Switch hints on or off, for the whole campaign. Switched on in a level's workshop, they also come
 * back on that level if they were put away there: the player has just asked for them.
 */
export function switchHints(on: boolean, levelId?: string): void {
  useStore.getState().setPrefs({ levelHints: on });
  if (on && levelId) showHere(levelId);
}

/** Keep the strip away on one level, with hints still on: "Not now", or "Done" after the last step. */
export function putAway(levelId: string): void {
  useStore.getState().setHintsAt(levelId, { away: true });
}

/**
 * Read a level's hints again from the first. They are not started yet: the board holds the fund they
 * ended with, so the workshop asks whether to build it again from the start or to keep it.
 */
export function rereadHints(levelId: string): void {
  useStore.getState().setHintsAt(levelId, { step: 0, begun: false, away: false });
}

/**
 * Start on the open level's hints. `fresh` puts the fund they build from on the board; without it the
 * player keeps the fund they have and reads along. Either way the question is not asked again.
 */
export function beginHints(walk: Walk, fresh: boolean): void {
  const s = useStore.getState();
  if (s.levelId !== walk.levelId) return;
  if (fresh) {
    if (!sameFund(loadoutOf(s, s.levelId), fundAt(walk, 0))) putFund(markAt(walk, 0));
    useStore.getState().setHintsAt(s.levelId, { begun: true, step: 0, away: false });
  } else s.setHintsAt(s.levelId, { begun: true, away: false });
}

/** Put the fund the hints expect at a step on the open level's boards. What was there is kept, and saved as versions. */
export function putStep(walk: Walk, step: number): void {
  if (useStore.getState().levelId === walk.levelId) putFund(markAt(walk, step));
}

/**
 * Called while hints are on, on a level where they have not started and have nothing to ask: start
 * them. A level the player has not touched takes the fund the hints build from, when that is not its
 * starter.
 */
export function beginQuietly(walk: Walk): void {
  const s = useStore.getState();
  const levelId = walk.levelId!;
  const at = s.hintsAt[levelId];
  if (s.levelId !== levelId || !hintsOn(s) || at?.begun || at?.away || asksFirst(s, walk)) return;
  beginHints(walk, untouched(s, levelId) && (at?.step ?? 0) === 0);
}
