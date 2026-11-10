/**
 * Marks: the fund each lesson expects at every one of its steps, as the lesson's own "Show me" builds
 * it. A lesson picked up part-way starts its step from the mark, and so does a step that is started
 * again, so a mistake made at one step is never carried into the next.
 *
 * marks.json is written by the browser tests (LESSON_MARKS=<folder> npm run e2e -- lessons, then copy
 * the file here). The same tests fail when a lesson no longer builds what its marks say.
 */
import type { Playbook } from '@tb/playbook';
import data from './marks.json';
import { WALK_BY_ID } from './walks/index.ts';

/** A lesson's save space at one step: its playbooks by slot, and its level's setup, without the space's prefix. */
export interface Mark {
  drafts: Record<string, Playbook>;
  setups: Record<string, unknown>;
}

interface LessonMarks {
  /** By step id: which of `funds` the step begins with. */
  steps: Record<string, number>;
  funds: Mark[];
}

const MARKS = data as unknown as Record<string, LessonMarks | undefined>;

/**
 * The fund a step of a lesson begins with, or null when the lesson keeps none (it has no level).
 *
 * A step that was passed over when the marks were written (one that only applies while the game server
 * is off, say) has none of its own. It begins with what the next step that has one begins with: a step
 * that is passed over builds nothing.
 */
export function markOf(walkId: string, stepId: string): Mark | null {
  const lesson = MARKS[walkId];
  if (!lesson) return null;
  const own = lesson.steps[stepId];
  if (own !== undefined) return lesson.funds[own] ?? null;
  const steps = WALK_BY_ID.get(walkId)?.steps ?? [];
  const at = steps.findIndex((s) => s.id === stepId);
  if (at < 0) return null;
  const near = [...steps.slice(at + 1), ...steps.slice(0, at).reverse()].find(
    (s) => lesson.steps[s.id] !== undefined,
  );
  return near ? (lesson.funds[lesson.steps[near.id]!] ?? null) : null;
}

/** A playbook as its tickets read, in order and without their ids: two bots built alike read alike. */
export function shapeOf(pb: Playbook): string {
  const read = (id: string): string => {
    const node = pb.nodes[id];
    if (!node) return '?';
    const { ch, ...own } = node as { ch?: string[] } & Record<string, unknown>;
    const settings = Object.keys(own)
      .sort()
      .map((k) => `${k}=${JSON.stringify(own[k])}`)
      .join(';');
    return `${settings}[${(ch ?? []).map(read).join(',')}]`;
  };
  return `${pb.name}|${pb.cls}|${read(pb.root)}|${(pb.loose ?? []).map((l) => read(l.id)).join(',')}`;
}

/** Whether a lesson's space holds what a mark says, ticket for ticket. */
export function matches(
  mark: Mark,
  drafts: Record<string, Playbook>,
  setups: Record<string, unknown>,
): boolean {
  const slots = Object.keys(mark.drafts).sort();
  if (slots.join() !== Object.keys(drafts).sort().join()) return false;
  if (slots.some((k) => shapeOf(mark.drafts[k]!) !== shapeOf(drafts[k]!))) return false;
  return JSON.stringify(mark.setups) === JSON.stringify(setups);
}
