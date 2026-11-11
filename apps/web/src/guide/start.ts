/** Starting a hands-on lesson, and picking one up where it was left. */
import { LEVEL_BY_ID } from '@tb/content';
import { type Screen, useStore, type WalkProgress, type WalkStart } from '../store.ts';
import { markOf } from './marks.ts';
import type { Walk } from './types.ts';
import { WALK_BY_ID, WALKS, whereOf } from './walks/index.ts';

/** Where a lesson begins, and the fund it begins with. */
function startOf(walk: Walk, step: number): WalkStart {
  const lv = walk.levelId ? LEVEL_BY_ID.get(walk.levelId) : undefined;
  return {
    screen: whereOf(walk, step).screen,
    levelId: walk.levelId ?? undefined,
    fund: lv && walk.start ? walk.start(lv) : undefined,
    // Picked up part-way, a lesson begins its step with the fund the lesson expects there.
    mark: step > 0 ? (markOf(walk.id, walk.steps[step]!.id) ?? undefined) : undefined,
  };
}

/** Play a lesson from its first step. What was built in it before is cleared. */
export function beginWalk(id: string): void {
  const walk = WALK_BY_ID.get(id);
  if (walk) useStore.getState().startWalk(id, startOf(walk, 0));
}

/**
 * Pick a lesson up at a step. Its fund is set to what the lesson expects at that step (marks.ts), so
 * whatever went wrong before it was put down does not follow the player in.
 */
export function resumeWalk(id: string, step: number): void {
  const walk = WALK_BY_ID.get(id);
  if (!walk) return;
  const at = Math.max(0, Math.min(walk.steps.length - 1, step));
  if (at === 0) beginWalk(id);
  else useStore.getState().startWalk(id, startOf(walk, at), at);
}

/** Whether a lesson is finished, left part-way, or not begun. */
export function stateOf(walk: Walk, prog: WalkProgress | undefined): 'done' | 'going' | 'new' {
  if (prog?.done) return 'done';
  return prog && prog.step > 0 && prog.step < walk.steps.length ? 'going' : 'new';
}

/** Open a lesson from the Academy: carry on if it was left part-way, else start it. */
export function openWalk(id: string): void {
  const walk = WALK_BY_ID.get(id);
  if (!walk) return;
  const was = useStore.getState().walks[id];
  // A finished lesson starts over; one left part-way carries on from the furthest step reached.
  if (was && !was.done && was.step > 0 && was.step < walk.steps.length) resumeWalk(id, was.step);
  else beginWalk(id);
}

/** The lesson to offer on a level: the first one played there that is not finished, else the first. */
export function lessonFor(
  levelId: string,
  walks: Record<string, { done: boolean } | undefined>,
): Walk | null {
  const here = WALKS.filter((w) => w.levelId === levelId);
  return here.find((w) => !walks[w.id]?.done) ?? here[0] ?? null;
}

/** The lessons that teach a screen rather than a level. */
const ABOUT: Partial<Record<Screen, string>> = { arena: 'the-pit', live: 'go-live', ladder: 'compete' };

/** The lesson that teaches a screen, to offer there until the player has finished it. */
export function lessonAbout(
  screen: Screen,
  walks: Record<string, { done: boolean } | undefined>,
): Walk | null {
  const walk = WALK_BY_ID.get(ABOUT[screen] ?? '');
  return walk && !walks[walk.id]?.done ? walk : null;
}

/** The first lesson the player has not finished, or null when all are done. */
export function nextUp(walks: Record<string, { done: boolean } | undefined>): Walk | null {
  return WALKS.find((w) => !walks[w.id]?.done) ?? null;
}
