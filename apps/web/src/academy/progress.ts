/**
 * Where a learner stands inside one lesson: a bar in three stages (predict,
 * experiment, pass), and the next move the lab should point at.
 */
import type { LessonProgress } from '../store.ts';
import type { Lesson, LessonParam } from './types.ts';

export interface Stage {
  id: 'predict' | 'explore' | 'pass';
  label: string;
  done: number;
  of: number;
}

/** What the lab pings: the prediction, a knob, the understanding run, or the way on. */
export type Focus = 'predict' | 'knob' | 'goal' | 'next' | 'done';

export interface LessonState {
  stages: Stage[];
  percent: number;
  focus: Focus;
  /** One sentence on what to do now. */
  coach: string;
}

type Shape = Pick<Lesson, 'predict' | 'explore' | 'goals' | 'params'>;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The knob whose values have been tried least: the one worth moving next. */
export function leastTried(params: Pick<LessonParam, 'id'>[], tried: string[]): string | null {
  let best: string | null = null;
  let fewest = Number.POSITIVE_INFINITY;
  for (const p of params) {
    const seen = new Set<string>();
    for (const key of tried) {
      for (const part of key.split('&')) {
        const [id, value] = part.split('=');
        if (id === p.id && value !== undefined) seen.add(value);
      }
    }
    if (seen.size < fewest) {
      fewest = seen.size;
      best = p.id;
    }
  }
  return best;
}

/**
 * @param goalsMet goals holding at the setting on screen right now
 * @param hasNext whether another lesson follows this one
 */
export function lessonState(
  lesson: Shape,
  prog: LessonProgress,
  goalsMet: number,
  hasNext: boolean,
): LessonState {
  const tried = Math.min(prog.tried.length, lesson.explore);
  const goals = lesson.goals.length;
  const stages: Stage[] = [];
  if (lesson.predict) {
    stages.push({ id: 'predict', label: 'Predict', done: prog.predicted === undefined ? 0 : 1, of: 1 });
  }
  stages.push({ id: 'explore', label: 'Experiment', done: tried, of: lesson.explore });
  stages.push({
    id: 'pass',
    label: 'Pass',
    done: prog.passed ? goals : Math.max(0, Math.min(goalsMet, goals)),
    of: goals,
  });
  const done = stages.reduce((a, s) => a + s.done, 0);
  const of = stages.reduce((a, s) => a + s.of, 0);
  const left = lesson.explore - tried;
  const knob = lesson.params.find((p) => p.id === leastTried(lesson.params, prog.tried)) ?? lesson.params[0];
  const slider = knob ? `the “${knob.label}” slider` : 'the slider';

  let focus: Focus;
  let coach: string;
  if (lesson.predict && prog.predicted === undefined) {
    focus = 'predict';
    coach = 'Make a prediction to start the lab.';
  } else if (prog.passed) {
    focus = hasNext ? 'next' : 'done';
    coach =
      left > 0
        ? `Passed. Try ${plural(left, 'more setting')} to open the mechanism.`
        : hasNext
          ? 'Passed. The technical layer is open.'
          : 'Passed. That was the last lesson.';
  } else if (left > 0) {
    focus = 'knob';
    coach =
      prog.tried.length <= 1
        ? `Move ${slider} and watch the numbers.`
        : `Keep moving ${slider}: ${plural(left, 'more setting')} to go.`;
  } else {
    focus = 'goal';
    coach = `Find a setting where every goal holds. ${goalsMet} of ${goals} hold now.`;
  }
  return { stages, percent: of ? Math.round((100 * done) / of) : 0, focus, coach };
}
