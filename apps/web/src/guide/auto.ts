/**
 * "Show me": the ghost does a step on the real controls. Nothing here reaches into the app's state:
 * every action is a click, a choice, a drag or a keystroke on the control the player would use, so what
 * is shown is exactly what the player can do, and the step's own checks decide whether it worked.
 */

import { find } from './find.ts';
import { type Ghost, type GhostRun, type Point, runGhost } from './ghost.ts';
import type { Auto, Ctx } from './types.ts';

/** A control the ghost was sent to never turned up. */
export class Missing extends Error {
  override name = 'Missing';
}

const GLIDE_MS = 620;
const APPEAR_MS = 4_000;

const onPage = (el: Element | null): el is HTMLElement =>
  el instanceof HTMLElement && el.isConnected && el.getClientRects().length > 0;

/** Wait for a locator to find something that is on the page and has a size. */
async function appear(g: Ghost, at: string): Promise<HTMLElement> {
  const t0 = performance.now();
  for (;;) {
    const el = find(at);
    if (onPage(el)) return el;
    if (performance.now() - t0 > APPEAR_MS) throw new Missing(at);
    await g.wait(80);
  }
}

/** Set a field's value the way typing or choosing does, so the app hears it. */
function setValue(el: HTMLElement, value: string): void {
  const proto =
    el instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

/**
 * Hears of each control the ghost is about to use, and how: the coach checks that the step's lock would
 * let a player do the same (Coach.tsx), so a lesson never shows a move the player cannot make.
 */
export type Guard = (el: Element, how: 'press' | 'menu' | 'drag', at: string) => void;

async function reach(
  g: Ghost,
  at: string,
  guard?: Guard,
  how: 'press' | 'menu' | 'drag' = 'press',
): Promise<HTMLElement> {
  const el = await appear(g, at);
  guard?.(el, how, at);
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  await g.to(el, GLIDE_MS);
  await g.press();
  return el;
}

const centre = (el: Element): Point => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

function mouse(target: EventTarget, type: string, at: Point): void {
  target.dispatchEvent(
    new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      button: 0,
      buttons: type === 'mouseup' ? 0 : 1,
      clientX: at.x,
      clientY: at.y,
    }),
  );
}

/** Where to let go of a carried ticket so it lands before, after or under another one. */
function dropPoint(el: Element, side: 'before' | 'after' | 'into'): Point {
  const r = el.getBoundingClientRect();
  const y = r.top + r.height / 2;
  if (side === 'into') return { x: r.left + r.width / 2, y };
  // The slots sit in the gaps between tickets: aim a little outside the ticket's edge.
  return { x: side === 'before' ? r.left - 10 : r.right + 10, y };
}

async function perform(g: Ghost, a: Auto, ctx: () => Ctx, guard?: Guard): Promise<void> {
  if (a.when && !a.when(ctx())) return;
  switch (a.do) {
    case 'wait':
      await g.wait(a.ms);
      return;
    case 'until': {
      const t0 = performance.now();
      while (onPage(find(a.at)) === (a.gone === true)) {
        if (performance.now() - t0 > 30_000) throw new Missing(a.at);
        await g.wait(120);
      }
      return;
    }
    case 'run':
      a.fn(ctx());
      await g.wait(120);
      return;
    case 'click': {
      const el = await reach(g, a.at, guard);
      el.click();
      await g.wait(180);
      return;
    }
    case 'hover': {
      const el = await appear(g, a.at);
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      await g.to(el, GLIDE_MS);
      // The page hears a pointer arrive, and a moment later leave.
      el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }));
      await g.wait(1_400);
      el.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
      await g.wait(120);
      return;
    }
    case 'pick': {
      const el = await reach(g, a.at, guard);
      setValue(el, a.value);
      await g.wait(220);
      return;
    }
    case 'check': {
      const el = await reach(g, a.at, guard);
      if (el instanceof HTMLInputElement && el.checked !== a.on) el.click();
      await g.wait(180);
      return;
    }
    case 'type': {
      const el = await reach(g, a.at, guard);
      el.focus();
      // A number goes in whole: half of one is a different number. Words are typed out, and no words
      // at all clears the field. A long line (a share code) goes in whole too, as a paste would.
      const whole = el instanceof HTMLInputElement && (el.type === 'number' || el.type === 'range');
      if (whole || a.text === '' || a.text.length > 60 || /^-?[\d.]+$/.test(a.text)) setValue(el, a.text);
      else {
        for (let k = 1; k <= a.text.length; k++) {
          setValue(el, a.text.slice(0, k));
          await g.wait(26);
        }
      }
      await g.wait(200);
      return;
    }
    case 'menu': {
      const el = await reach(g, a.at, guard, 'menu');
      const r = el.getBoundingClientRect();
      el.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: r.left + Math.min(24, r.width / 2),
          clientY: r.top + r.height / 2,
          button: 2,
        }),
      );
      // A menu may open a second page: "Add a part under this > Close" names both.
      for (const label of a.item.split(' > ')) {
        const item = await reach(g, `text:${label}@.menu`, guard);
        item.click();
        await g.wait(160);
      }
      return;
    }
    case 'drag': {
      const el = await reach(g, a.at, guard, 'drag');
      const from = centre(el);
      // The board picks a ticket up once the pointer has moved a little with the button held.
      mouse(el, 'mousedown', from);
      await g.wait(40);
      mouse(document, 'mousemove', { x: from.x + 4, y: from.y + 4 });
      mouse(document, 'mousemove', { x: from.x + 10, y: from.y + 10 });
      await g.wait(160);
      const dest = await appear(g, a.to);
      const to = () => dropPoint(dest, a.side);
      // Carry it there in small moves, so the board can follow the pointer as it would a hand.
      const steps = 14;
      const move = g.to(to, GLIDE_MS);
      for (let k = 1; k <= steps; k++) {
        const end = to();
        mouse(document, 'mousemove', {
          x: from.x + ((end.x - from.x) * k) / steps,
          y: from.y + ((end.y - from.y) * k) / steps,
        });
        await g.wait(GLIDE_MS / steps);
      }
      await move;
      mouse(document, 'mousemove', to());
      await g.wait(140);
      mouse(document, 'mouseup', to());
      await g.wait(220);
      return;
    }
    case 'key': {
      const el = a.at ? await appear(g, a.at) : (document.activeElement ?? document.body);
      if (a.at && el instanceof HTMLElement) el.focus();
      const init = {
        key: a.key,
        bubbles: true,
        cancelable: true,
        ctrlKey: a.ctrl === true,
        shiftKey: a.shift === true,
        altKey: a.alt === true,
      };
      el.dispatchEvent(new KeyboardEvent('keydown', init));
      el.dispatchEvent(new KeyboardEvent('keyup', init));
      await g.wait(220);
      return;
    }
  }
}

/** Play a step's actions in order. Its promise settles true when all of them were carried out. */
export function show(actions: readonly Auto[], ctx: () => Ctx, guard?: Guard): GhostRun {
  return runGhost(async (g) => {
    for (const a of actions) await perform(g, a, ctx, guard);
    await g.wait(250);
  });
}
