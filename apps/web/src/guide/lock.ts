/**
 * The lesson's lock: while a step is open, only what the step is about answers the player.
 *
 * A step that asks for something lets through the control with the ring on it, and whatever else the
 * step names (`also`). A step that only shows something lets nothing through but the lesson's own
 * strip. Any other press or key is stopped before the game hears it, so a lesson cannot be wandered out
 * of, and the bot it is building cannot be broken on the way. Pointing, scrolling, the cards on market
 * words, the sound and the way out of the lesson always work, and so do the tools that cannot change
 * where a lesson is going (TOOLS, below): the pit's transport, the board's zoom and view, and the like.
 *
 * Only a real hand is held back. What the ghost does when asked to show a step is let through: it
 * only ever does the step.
 *
 * What the lock holds is also dimmed on screen, so it looks locked before it is pressed (dim.ts).
 */
import { findAll } from './find.ts';
import type { Ctx, Step } from './types.ts';

/** What a step lets the player use: locators (find.ts) and key presses ("Ctrl+Z"). */
export interface Pass {
  /** Controls that answer a press. */
  at: string[];
  /** Tickets and parts that open their menu on a right-click. */
  menu: string[];
  /** Tickets and parts that can be carried. */
  drag: string[];
  /** Keys that work wherever the pointer is. */
  keys: KeyPass[];
}

/**
 * A key a step lets through, by name ("Ctrl+V"). The board's keys act on the selected ticket, so a key
 * the ghost presses on a ticket (`at`) answers only while that ticket is the selected one: a paste or
 * a delete cannot land on some other ticket by a slip.
 */
export interface KeyPass {
  key: string;
  at?: string;
}

export const NOTHING: Pass = { at: [], menu: [], drag: [], keys: [] };

/**
 * Why a press was stopped: the step is waiting for another control, it only wants to be read, it is
 * being shown, or it is already done. `place` is the coach's own: a ticket was let go, or a part
 * clicked, where the step does not take it (gate.ts).
 */
export type Why = 'step' | 'look' | 'showing' | 'done' | 'place';

export interface Hold {
  why: Why;
  pass: Pass;
}

/**
 * The lesson's own: its strip, its opening card, its list of steps and lessons, the word beside the
 * pointer, the cards that explain a word, and the dev server's voice lab. (coach.css names these too:
 * nothing in them is ever dimmed.)
 */
export const OWN = '.coach, .coach-scene, .coach-map, .coach-shut, .tip-card, .vlab-wrap, .vlab';
/**
 * Things that only explain themselves when pointed at or pressed: market words, the small i, the chips
 * and numbers that open a card. A press on one changes nothing, so it is never stopped. On screen they
 * look as the panel they are in looks. (coach.css names these too.)
 */
export const EXPLAIN = '.term, .tip-btn, .info-dot, .hud-stat';
/**
 * Tools that cannot change where a lesson is going, free at every step. The test for each: pressing it
 * cannot change the fund the lesson is building, leave the screen or the level a step is on, or make a
 * later step impossible or its check wrong. A step that asks for one of them still rings it and is
 * judged as any step is.
 *
 * Not here, because they fail that test: anything that edits a ticket or the desk, undo and redo, the
 * level menu, the fund's tabs, the top bar's screens, Run session, the Options that reset or hold keys.
 * Folding a branch hides tickets a later step rings. Close and Show results on the pit's results change
 * what a step is showing, as a change of screen would: the lesson decides whether they are open
 * (types.ts, PitScene). The pit's "which bot to follow" changes what a step's words describe.
 */
export const TOOLS = [
  // Marked in the page itself: the sound, the Options button, and inside Options the sound rows, the
  // board's switches and Resume. So are the strip about the saved game (ui/SaveNotice.tsx), the crash
  // screen (ui/Crash.tsx), and the buttons that ask the simulation again after it failed ("Check
  // again" on the results, "Try again" in a lab): none of them changes the fund or where a lesson is.
  '[data-lesson-free]',
  // The pit's transport: play and pause, the two "Your fill" jumps, the session slider, the speeds.
  '.pit .transport .play',
  '.pit .transport .fill-jumps',
  '.pit .transport .scrub',
  '.pit .transport .speeds',
  // The price chart, in the pit and on Live: a click on it goes to a trade, as the slider would.
  '.chart-canvas',
  // The pit's feed: its News and Trades tabs.
  '.wire-tabs',
  // Live: the session slider and Follow live.
  '.live .transport',
  // The board's zoom, and the Board menu's own zoom and view entries (the button opens the menu).
  '.board-tools [aria-label="Zoom out"]',
  '.board-tools .zoom-pct',
  '.board-tools [aria-label="Zoom in"]',
  '.board-menu-btn',
  ...[
    'Zoom in',
    'Zoom out',
    'Zoom to fit',
    'Actual size',
    'Grid dots',
    'Compact tickets',
    'Firing meters',
  ].map((label) => `.menu[aria-label="Board options"] .menu-item[data-label="${label}"]`),
  // The analyst's cards open and shut, in the workshop and on the results; so do a rival's playbook in
  // the scouting report, the rest of the analyst's notes, and the fund report's list of stories.
  '.tool-card button.tool-name',
  '.scouting button[aria-expanded]',
  '.notes-toggle',
  '.fund-stories > summary',
].join(', ');
/** Never locked: the lesson's own, what only explains, and the tools above. */
const FREE = `${OWN}, ${EXPLAIN}, ${TOOLS}`;
/** Things that look pressable: a stopped press on one of these is worth a word to the player. (coach.css dims these.) */
export const CONTROL =
  'button, a[href], input, select, textarea, summary, label, [role="button"], [role="tab"], [role="switch"], [role="menuitem"], .ticket, .part';
const FIELD = 'input, select, textarea, [contenteditable="true"]';
/** With Ctrl held, the keys the workshop listens for. Every other one is the browser's. */
const BOARD_KEYS = 'zyxcvda';

/** Whether something is never locked: one of the lesson's own, an explanation, or a free tool, or part of one. */
export function isFree(el: Element): boolean {
  return el.closest(FREE) !== null;
}

/** A key press by name: "Ctrl+Shift+Z", "Delete". The Mac's command key counts as Ctrl. */
export function keyName(k: { key: string; ctrl?: boolean; shift?: boolean; alt?: boolean }): string {
  const key = k.key.length === 1 ? k.key.toUpperCase() : k.key;
  return `${k.ctrl ? 'Ctrl+' : ''}${k.shift ? 'Shift+' : ''}${k.alt ? 'Alt+' : ''}${key}`;
}

/**
 * Whether a key the step lets through answers right now: the ticket it acts on is the selected one,
 * and the key is not pressed on some other ticket that has the focus (Delete removes the focused one).
 */
function keyed(k: KeyPass, on: Element): boolean {
  if (k.at === undefined) return true;
  const tickets = findAll(k.at).filter((el) => el.matches('.ticket'));
  if (tickets.length > 0) {
    const focused = on.closest('.ticket');
    return tickets.some((el) => el.matches('.selected')) && (focused === null || tickets.includes(focused));
  }
  // A ticket that is not on the board takes no key. Anything else (a menu, a panel) only has to be named.
  return !k.at.startsWith('ticket:') && !k.at.includes('.ticket');
}

/**
 * What a step lets the player use, as things stand right now. `whole` is for a step the player has
 * come back to and finds done: every control its ghost uses answers, not only the ringed one, so a
 * setting made there can be put right.
 */
export function passOf(step: Step, c: Ctx, whole = false): Pass {
  const pass: Pass = { at: [], menu: [], drag: [], keys: [] };
  const auto = step.auto ?? [];
  let ring: string | null = null;
  try {
    ring = typeof step.target === 'function' ? step.target(c) : (step.target ?? null);
  } catch {
    // A ring that cannot be worked out is no ring.
  }
  // The ring is on something: that is the control that answers. With nothing ringed, whatever the
  // ghost would press answers, so a step whose ring has lost its control can still be done by hand.
  const found = ring !== null && findAll(ring).length > 0;
  if (found) pass.at.push(ring!);
  if (!found || whole)
    for (const a of auto) if ('at' in a && a.at && a.do !== 'until' && a.do !== 'key') pass.at.push(a.at);
  for (const a of auto) {
    if (a.do === 'menu') {
      pass.menu.push(a.at);
      for (const label of a.item.split(' > ')) pass.at.push(`text:${label}@.menu`);
    } else if (a.do === 'drag') pass.drag.push(a.at);
    else if (a.do === 'key') pass.keys.push({ key: keyName(a), at: a.at });
  }
  for (const extra of step.also ?? []) {
    if (extra.startsWith('key:')) pass.keys.push({ key: extra.slice(4) });
    else if (extra.startsWith('menu:')) pass.menu.push(extra.slice(5));
    else if (extra.startsWith('drag:')) pass.drag.push(extra.slice(5));
    else pass.at.push(extra);
  }
  return pass;
}

/** Whether an element is one of the controls these locators name, or part of one. */
export function inside(el: Element, locators: readonly string[]): boolean {
  if (locators.length === 0) return false;
  // A label's words stand for its field.
  const label = el.closest('label');
  const field = label ? (label.control ?? label.querySelector('input, select, textarea')) : null;
  for (const at of locators) {
    for (const m of findAll(at)) if (m.contains(el) || (field !== null && m.contains(field))) return true;
  }
  return false;
}

const elOf = (t: EventTarget | null): Element | null =>
  t instanceof Element ? t : t instanceof Node ? t.parentElement : null;

/** A press on a panel's scroll bar scrolls it: that is never locked. */
function onScrollBar(e: MouseEvent, el: Element): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const r = el.getBoundingClientRect();
  const x = e.clientX - r.left - el.clientLeft;
  const y = e.clientY - r.top - el.clientTop;
  return (
    (el.scrollHeight > el.clientHeight && x >= el.clientWidth) ||
    (el.scrollWidth > el.clientWidth && y >= el.clientHeight)
  );
}

/**
 * Hold the game back while a lesson is on. `read` says what the open step lets through right now (null
 * when nothing is locked); `stopped` hears of each press that was stopped on something pressable, with
 * where the pointer was (null for a key). Returns the way to let go.
 */
export function holdGame(
  read: () => Hold | null,
  stopped: (why: Why, at: { x: number; y: number } | null) => void,
): () => void {
  /** The press under way may be carried across the board. */
  let carry = true;
  /** The last press was stopped: the menu event that follows a right press says nothing more. */
  let downStopped = false;
  /** The field the player was last let type in: a step that is done still lets them finish the word. */
  let field: Element | null = null;
  let frame = 0;
  const root = document.documentElement;

  const stop = (e: Event) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };

  const onPress = (e: Event) => {
    if (!e.isTrusted) return;
    const down = e.type === 'pointerdown' || e.type === 'mousedown' || e.type === 'touchstart';
    const hold = read();
    const el = elOf(e.target);
    if (!hold || !el || el.closest(FREE) || (down && e instanceof MouseEvent && onScrollBar(e, el))) {
      if (down) carry = true;
      downStopped = false;
      return;
    }
    const ok = e.type === 'contextmenu' ? inside(el, hold.pass.menu) : inside(el, hold.pass.at);
    if (ok) {
      if (down) carry = inside(el, hold.pass.drag);
      downStopped = false;
      return;
    }
    // The pointer's own event is only kept from the game. The mouse event that follows it is the one
    // the browser acts on (focus, a list dropping open), so that is the one refused outright.
    if (e.type === 'pointerdown') e.stopImmediatePropagation();
    else stop(e);
    if (down) carry = false;
    const first = e.type === 'pointerdown' || (e.type === 'contextmenu' && !downStopped);
    if (e.type === 'pointerdown') downStopped = true;
    if (first && el.closest(CONTROL) && e instanceof MouseEvent)
      stopped(hold.why, { x: e.clientX, y: e.clientY });
  };

  // A press that was let through as a click may not turn into a carry: the board never hears it move.
  const onMove = (e: Event) => {
    if (!e.isTrusted || carry || !(e instanceof MouseEvent) || e.buttons === 0) return;
    if (read()) e.stopImmediatePropagation();
  };

  const onKey = (e: KeyboardEvent) => {
    if (!e.isTrusted) return;
    const hold = read();
    if (!hold) return;
    const k = e.key;
    // Moving focus, closing what is open, and a modifier on its own are never locked.
    if (k === 'Tab' || k === 'Escape' || k === 'Shift' || k === 'Control' || k === 'Alt' || k === 'Meta')
      return;
    if (/^F\d+$/.test(k)) return;
    const el = elOf(e.target) ?? document.body;
    const ctrl = e.ctrlKey || e.metaKey;
    const boardKey = ctrl && BOARD_KEYS.includes(k.toLowerCase());
    const name = keyName({ key: k, ctrl, shift: e.shiftKey, alt: e.altKey });
    if (hold.pass.keys.some((p) => p.key === name && keyed(p, el))) return;
    // What is never locked takes its own keys. The board's shortcuts are not among them: the workshop
    // hears those wherever focus is, so focus on the sound button must not let one through.
    if (el.closest(FREE) && (el.matches(FIELD) || !boardKey)) return;
    if (el.matches(FIELD)) {
      if (inside(el, hold.pass.at)) {
        field = el;
        return;
      }
      if (hold.why === 'done' && el === field) return;
    } else {
      // Enter and Space press the control that has focus.
      if ((k === 'Enter' || k === ' ') && inside(el, hold.pass.at)) return;
      // The browser's own keys (reload, zoom, find) are not the game's to stop.
      if (ctrl && !boardKey) return;
      // With nothing in focus, a plain key only scrolls.
      const idle = el === document.body || el === root;
      if (!ctrl && (idle || k === 'PageUp' || k === 'PageDown' || k === 'Home' || k === 'End')) return;
    }
    stop(e);
    if (!e.repeat) stopped(hold.why, null);
  };

  const onText = (e: Event) => {
    if (!e.isTrusted) return;
    const hold = read();
    const el = elOf(e.target);
    if (!hold || !el || el.closest(FREE)) return;
    if (inside(el, hold.pass.at) || (hold.why === 'done' && el === field)) return;
    stop(e);
  };

  // A number field that has the focus steps up and down under the wheel: not one that is locked.
  const onWheel = (e: Event) => {
    if (!e.isTrusted) return;
    const el = elOf(e.target);
    if (!el?.matches('input[type="number"]') || el !== document.activeElement || el.closest(FREE)) return;
    const hold = read();
    if (hold && !inside(el, hold.pass.at)) e.preventDefault();
  };

  // The pointer shows what is shut before anything is pressed.
  const onPoint = (e: Event) => {
    if (!e.isTrusted || frame !== 0 || !(e instanceof MouseEvent) || e.buttons !== 0) return;
    const el = elOf(e.target);
    frame = requestAnimationFrame(() => {
      frame = 0;
      const hold = read();
      const shut =
        !!hold &&
        !!el?.isConnected &&
        !!el.closest(CONTROL) &&
        !el.closest(FREE) &&
        !inside(el, hold.pass.at);
      root.toggleAttribute('data-lesson-shut', shut);
    });
  };

  const presses = ['pointerdown', 'mousedown', 'click', 'dblclick', 'auxclick', 'contextmenu', 'touchstart'];
  const moves = ['pointermove', 'mousemove'];
  const texts = ['beforeinput', 'paste', 'cut', 'drop'];
  // The document hears everything before the game does. The window hears it before the document, which
  // is where an open menu listens for the press that closes it: that still works.
  for (const t of presses) document.addEventListener(t, onPress, true);
  for (const t of moves) document.addEventListener(t, onMove, true);
  for (const t of texts) document.addEventListener(t, onText, true);
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('pointermove', onPoint, true);
  document.addEventListener('wheel', onWheel, { capture: true, passive: false });
  return () => {
    for (const t of presses) document.removeEventListener(t, onPress, true);
    for (const t of moves) document.removeEventListener(t, onMove, true);
    for (const t of texts) document.removeEventListener(t, onText, true);
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointermove', onPoint, true);
    document.removeEventListener('wheel', onWheel, true);
    cancelAnimationFrame(frame);
    root.removeAttribute('data-lesson-shut');
  };
}
