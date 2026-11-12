/**
 * Where a lesson's step lets a ticket land.
 *
 * The lock (lock.ts) decides which controls answer. A ticket that may be carried, or a part that may
 * be added, could still be put anywhere on the board, and a ticket in the wrong place is one the next
 * steps cannot move or remove. So a step that carries something says where it goes (its ghost's `drag`
 * move: before, after or under another ticket), and the workshop asks here before it lets anything
 * land. Anywhere else the carried ticket goes back where it was, and no slot lights up under it.
 *
 * Outside a locked lesson there is no gate, and everything lands as the board allows.
 */
import { findAll } from './find.ts';
import type { Ctx, Step } from './types.ts';

/** A place in the playbook: under `parent`, as its child number `index`. */
export interface Landing {
  parent: string;
  index: number;
}

/** A place a step lets a ticket land: one slot under a ticket, or (index null) anywhere under it. */
interface Place {
  parent: string;
  index: number | null;
}

type Gate = (to: Landing | 'loose') => boolean;

let gate: Gate | null = null;
let refused: (() => void) | null = null;

/** Set by the coach while a locked lesson's step is open; null when nothing is gated. */
export function setGate(g: Gate | null, onRefused: (() => void) | null = null): void {
  gate = g;
  refused = g ? onRefused : null;
}

/** Whether a ticket may land there: always, unless a lesson's step says where its ticket goes. */
export function mayLand(to: Landing | 'loose'): boolean {
  return gate ? gate(to) : true;
}

/** The player let go of a ticket, or clicked a part, where the step does not take it: the coach says so. */
export function landRefused(): void {
  refused?.();
}

/**
 * The places a step lets a ticket land, as the board stands now: where its ghost would carry one. Null
 * when the step carries nothing by a `drag` move, and so says nothing about where tickets go.
 */
export function placesOf(step: Step, c: Ctx): Place[] | null {
  const drags = (step.auto ?? []).filter((a) => a.do === 'drag');
  if (drags.length === 0) return null;
  const out: Place[] = [];
  for (const a of drags) {
    for (const el of findAll(a.to)) {
      const id = el.getAttribute('data-id');
      if (!id || !c.pb.nodes[id]) continue;
      if (a.side === 'into') {
        out.push({ parent: id, index: null });
        continue;
      }
      for (const [pid, n] of Object.entries(c.pb.nodes)) {
        const at = 'ch' in n ? n.ch.indexOf(id) : -1;
        if (at >= 0) out.push({ parent: pid, index: a.side === 'before' ? at : at + 1 });
      }
    }
  }
  return out;
}

/** Whether a step lets a ticket land at a place. A ticket is never left loose on the board in a lesson. */
export function landsIn(places: Place[] | null, to: Landing | 'loose'): boolean {
  if (places === null) return true;
  if (to === 'loose') return false;
  return places.some((p) => p.parent === to.parent && (p.index === null || p.index === to.index));
}
