/**
 * Starting a locked lesson (the tutorial's, or a tour of a screen), and picking one up where it was
 * left. A campaign level's hints are not started here: they are switched on in the level (hints.ts).
 */
import { LEVEL_BY_ID } from '@tb/content';
import { type Screen, useStore, type WalkProgress, type WalkStart } from '../store.ts';
import { markOf } from './marks.ts';
import type { Walk } from './types.ts';
import { TUTORIAL, WALK_BY_ID, whereOf } from './walks/index.ts';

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

/** A lesson that is played under the lock, by id: a level's hints are not. */
function lesson(id: string): Walk | null {
  const walk = WALK_BY_ID.get(id);
  return walk && walk.kind !== 'hints' ? walk : null;
}

/** Play a lesson from its first step. What was built in it before is cleared. */
export function beginWalk(id: string): void {
  const walk = lesson(id);
  if (walk) useStore.getState().startWalk(id, startOf(walk, 0));
}

/**
 * Pick a lesson up at a step. Its fund is set to what the lesson expects at that step (marks.ts), so
 * whatever went wrong before it was put down does not follow the player in.
 */
export function resumeWalk(id: string, step: number): void {
  const walk = lesson(id);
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

/** Open a lesson from the main menu's Tutorial: carry on if it was left part-way, else start it. */
export function openWalk(id: string): void {
  const walk = lesson(id);
  if (!walk) return;
  const was = useStore.getState().walks[id];
  // A finished lesson starts over; one left part-way carries on from the furthest step reached.
  if (was && !was.done && was.step > 0 && was.step < walk.steps.length) resumeWalk(id, was.step);
  else beginWalk(id);
}

/** Go to the main menu with the Tutorial's list open beside it: where a lesson that was put down is picked up. */
export function toTutorial(): void {
  const s = useStore.getState();
  s.go('home');
  s.setHomePanel('tutorial');
}

type Done = Record<string, { done: boolean } | undefined>;

/** The tutorial lesson to offer on a level: the first one played there that is not finished, else none. */
export function lessonFor(levelId: string, walks: Done): Walk | null {
  return TUTORIAL.find((w) => w.levelId === levelId && !walks[w.id]?.done) ?? null;
}

/** The lessons that teach a screen rather than a level. */
const ABOUT: Partial<Record<Screen, string>> = { arena: 'the-pit', live: 'go-live', ladder: 'compete' };

/** The lesson that teaches a screen, to offer there until the player has finished it. */
export function lessonAbout(screen: Screen, walks: Done): Walk | null {
  const walk = lesson(ABOUT[screen] ?? '');
  return walk && !walks[walk.id]?.done ? walk : null;
}

/** The first lesson of the tutorial the player has not finished, or null when all are done. */
export function nextUp(walks: Done): Walk | null {
  return TUTORIAL.find((w) => !walks[w.id]?.done) ?? null;
}

/** How many of the tutorial's lessons are finished. */
export function tutorialDone(walks: Done): number {
  return TUTORIAL.filter((w) => walks[w.id]?.done).length;
}
