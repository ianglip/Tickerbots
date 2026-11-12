/**
 * The lock, seen: while a lesson's step holds the game (lock.ts), what will not answer is dimmed, and
 * what the step is about keeps its full strength, so the eye goes to the one thing to do.
 *
 * This file only marks what is bright. The dimming itself is CSS (styles/coach.css), which dims the
 * rest: every other control, and every panel that holds nothing the step is about.
 *
 *   data-lit="step"     on what the step is about: the ringed control, whatever else the lock lets
 *                       through, and where a carried ticket may be dropped
 *   data-lit="free"     on a tool that answers at every step (lock.ts, TOOLS), and on the lesson's own
 *   data-lit-in         on everything one of those is inside: "step", or "free" when only tools are
 *   data-lesson-dim     on the page, while a step holds the game
 *
 * A panel with something of the step's in it stays lit, and its other controls dim one by one. A panel
 * with only a free tool in it dims around the tool. A handful of lookups each time the step is judged
 * or the page changes: nothing here walks the whole page.
 *
 * A list the step asks for a choice from is narrowed the same way: the choices its ghost does not make
 * are shut, so the open list shows the one to take and a wrong setting cannot be chosen by a slip.
 */
import { findAll } from './find.ts';
import { OWN, passOf, TOOLS } from './lock.ts';
import type { Ctx, Step } from './types.ts';

type Kind = 'step' | 'free';

/** What answers at every step: the free tools, and the lesson's own strip and cards. */
const FREE = `${TOOLS}, ${OWN}`;

/** What is marked right now, so that only what changes is written to the page. */
let lit = new Map<Element, Kind>();
let paths = new Map<Element, Kind>();
/** The step the marks were last worked out for. */
let last: string | null = null;

/** The choices of a list this file has shut, so that it opens only the ones it shut itself. */
let shut = new Set<HTMLOptionElement>();

/**
 * Shut every choice of a list but the ones the step's ghost makes there (its `pick` moves) and the one
 * the list is on now. Called with no step, every choice is open again.
 */
function narrow(step: Step | null): void {
  const now = new Set<HTMLOptionElement>();
  const wanted = new Map<HTMLSelectElement, Set<string>>();
  for (const a of step?.auto ?? []) {
    if (a.do !== 'pick') continue;
    for (const el of findAll(a.at)) {
      if (!(el instanceof HTMLSelectElement)) continue;
      wanted.set(el, (wanted.get(el) ?? new Set()).add(a.value));
    }
  }
  for (const [list, values] of wanted) {
    for (const o of list.options) {
      // A choice the page itself has shut stays the page's.
      if (values.has(o.value) || o.selected || (o.disabled && !shut.has(o))) continue;
      now.add(o);
    }
  }
  for (const o of shut) if (!now.has(o)) o.disabled = false;
  for (const o of now) if (!o.disabled) o.disabled = true;
  shut = now;
}

/** The ticket the editor under the board is editing. */
const EDITED = '.playbook .tree-canvas .ticket.selected';

/**
 * The locators of everything a step keeps bright: what its lock lets through while it is open, its ring
 * (a step that only shows something rings what to look at), the places its ghost carries a ticket to,
 * and whatever else its words send the eye to (`read`).
 */
export function litOf(step: Step, c: Ctx, whole = false): string[] {
  const pass = passOf(step, c, whole);
  const out = [...pass.at, ...pass.menu, ...pass.drag, ...(step.read ?? [])];
  try {
    const ring = typeof step.target === 'function' ? step.target(c) : (step.target ?? null);
    if (ring !== null) out.push(ring);
  } catch {
    // A ring that cannot be worked out lights nothing.
  }
  for (const a of step.auto ?? []) if (a.do === 'drag') out.push(a.to);
  return out;
}

function sync(attr: string, was: Map<Element, Kind>, now: Map<Element, Kind>): void {
  for (const el of was.keys()) if (!now.has(el)) el.removeAttribute(attr);
  for (const [el, kind] of now) if (was.get(el) !== kind) el.setAttribute(attr, kind);
}

/**
 * Mark what is bright for a step. `settled` is for a step that is done and waiting to move on: what it
 * lit stays lit, even where its control is gone (a ticket that was deleted, a menu that closed), so
 * the screen does not go dark for the beat before the next step. `whole` is for a step the player came
 * back to and found done: everything it used answers (lock.ts, passOf), so all of it is bright.
 */
export function light(step: Step, c: Ctx, settled: boolean, whole = false): void {
  // The first marks since the page was last clear start from a clear page.
  if (last === null) sweep();
  const now = new Map<Element, Kind>();
  const hold = new Map<Element, Kind>();
  if (settled && last === step.id) {
    for (const [el, kind] of lit) if (kind === 'step' && el.isConnected) now.set(el, kind);
    for (const [el, kind] of paths) if (kind === 'step' && el.isConnected) hold.set(el, kind);
  } else {
    for (const at of litOf(step, c, whole)) {
      for (const el of findAll(at)) {
        now.set(el, 'step');
        // A label's words stand for its field.
        const labels = (el as HTMLInputElement).labels;
        if (labels) for (const label of labels) now.set(label, 'step');
      }
    }
  }
  last = step.id;
  // A step about a field of the editor is about the ticket being edited too: its sentence changes as
  // the field does.
  let editing = false;
  for (const el of now.keys()) if (el.closest('.inspector')) editing = true;
  const edited = editing ? document.querySelector(EDITED) : null;
  if (edited) now.set(edited, 'step');
  for (const el of document.querySelectorAll(FREE)) if (!now.has(el)) now.set(el, 'free');
  // Everything a bright thing is inside, up to the page's body.
  for (const [el, kind] of now) {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const was = hold.get(p);
      if (was === 'step' || was === kind) break;
      hold.set(p, kind);
    }
  }
  sync('data-lit', lit, now);
  sync('data-lit-in', paths, hold);
  lit = now;
  paths = hold;
  narrow(step);
  document.documentElement.setAttribute('data-lesson-dim', '');
}

/**
 * Take every mark off the page: the ones kept track of above, and any this file has lost track of (the
 * dev server swaps the file in afresh when it is edited).
 */
function sweep(): void {
  for (const el of document.querySelectorAll('[data-lit], [data-lit-in]')) {
    el.removeAttribute('data-lit');
    el.removeAttribute('data-lit-in');
  }
  lit = new Map();
  paths = new Map();
}

/** Nothing is dimmed: the lesson is over, or no step holds the game. */
export function unlight(): void {
  sweep();
  narrow(null);
  last = null;
  document.documentElement.removeAttribute('data-lesson-dim');
}
