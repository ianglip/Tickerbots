/**
 * The ghost: a demonstration cursor that walks through a step before the player
 * does it. It glides to real controls, presses them, carries things, and rings
 * what matters, all in one layer above the page that never takes a click.
 *
 * Targets are measured every frame, so the ghost stays on a control while the
 * tutorial's camera moves or the page lays out again. A run always ends by
 * handing back to `restore`, whether it finished or was stopped, so whatever the
 * demonstration changed is put back before the player starts.
 */
import '../styles/ghost.css';
import '../styles/ping.css';

export interface Point {
  x: number;
  y: number;
}

/** A selector, an element, or anything that can say where it is right now. */
export type Target = string | Element | (() => Point | null);

export interface Ghost {
  /** Glide to a target and stay on it as it moves. */
  to(target: Target, ms?: number): Promise<void>;
  /** A press: the cursor dips and a ripple leaves it. */
  press(): Promise<void>;
  /** Ring an element, with an optional word. Returns the way to take the ring off. */
  ring(target: string | Element, label?: string): () => void;
  /** Hold a chip of text beside the cursor (null drops it). */
  carry(text: string | null): void;
  wait(ms: number): Promise<void>;
  /**
   * Wait for something outside the ghost, such as the narrator finishing a line:
   * at least `min` ms, and never longer than `max`.
   */
  until(event: Promise<unknown>, min?: number, max?: number): Promise<void>;
}

export interface GhostRun {
  /** End the run now. `restore` has run by the time this returns. */
  stop(): void;
  /** Settles when the run is over: true if it played to the end. */
  done: Promise<boolean>;
}

/** Thrown inside a script when its run is stopped. */
class Stopped extends Error {}

const CURSOR =
  '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">' +
  '<path d="M4 2.5 L4 19 L8.6 14.9 L11.6 21.5 L14.4 20.2 L11.5 13.8 L17.5 13.6 Z"/></svg>';

/** Where the cursor was when the last run ended, so the next one carries on from there. */
let lastSeen: Point | null = null;

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

function locate(target: Target): Point | null {
  if (typeof target === 'function') return target();
  const el = typeof target === 'string' ? document.querySelector(target) : target;
  if (!el?.isConnected) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

export function runGhost(script: (g: Ghost) => Promise<void>, restore?: () => void): GhostRun {
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const layer = document.createElement('div');
  layer.className = 'ghost-layer';
  layer.setAttribute('aria-hidden', 'true');
  const cursor = document.createElement('div');
  cursor.className = 'ghost-cursor';
  cursor.innerHTML = CURSOR;
  const chip = document.createElement('span');
  chip.className = 'ghost-chip';
  chip.hidden = true;
  cursor.append(chip);
  layer.append(cursor);
  document.body.append(layer);

  let pos: Point = lastSeen ?? { x: window.innerWidth / 2, y: window.innerHeight * 0.72 };
  let anchor: Target | null = null;
  let glide: { from: Point; t0: number; ms: number; arrive: () => void } | null = null;
  const rings = new Map<HTMLElement, string | Element>();
  const waits = new Set<(e: Stopped) => void>();
  let over = false;
  let frame = 0;

  const draw = (now: number) => {
    const dest = anchor ? locate(anchor) : null;
    if (glide) {
      const t = glide.ms <= 0 ? 1 : Math.min(1, (now - glide.t0) / glide.ms);
      const e = ease(t);
      const d = dest ?? glide.from;
      pos = { x: glide.from.x + (d.x - glide.from.x) * e, y: glide.from.y + (d.y - glide.from.y) * e };
      if (t >= 1) {
        const { arrive } = glide;
        glide = null;
        arrive();
      }
    } else if (dest) {
      pos = dest;
    }
    cursor.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
    for (const [box, target] of rings) {
      const el = typeof target === 'string' ? document.querySelector(target) : target;
      if (!el?.isConnected) {
        box.hidden = true;
        continue;
      }
      const r = el.getBoundingClientRect();
      box.hidden = false;
      box.style.left = `${r.left}px`;
      box.style.top = `${r.top}px`;
      box.style.width = `${r.width}px`;
      box.style.height = `${r.height}px`;
      box.dataset.side = r.top < 48 ? 'below' : 'above';
    }
    frame = requestAnimationFrame(draw);
  };
  frame = requestAnimationFrame(draw);

  /** A promise the run can break: stopping rejects everything still pending. */
  const breakable = <T>(start: (resolve: (v: T) => void) => void): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      if (over) {
        reject(new Stopped());
        return;
      }
      waits.add(reject);
      start((v) => {
        waits.delete(reject);
        resolve(v);
      });
    });

  const wait = (ms: number) => breakable<void>((ok) => window.setTimeout(ok, ms));

  const ghost: Ghost = {
    to: (target, ms = 700) =>
      breakable<void>((ok) => {
        anchor = target;
        glide = { from: pos, t0: performance.now(), ms: still ? 0 : ms, arrive: ok };
      }),
    press: async () => {
      const ripple = document.createElement('span');
      ripple.className = 'ghost-ripple';
      ripple.style.left = `${pos.x}px`;
      ripple.style.top = `${pos.y}px`;
      layer.append(ripple);
      cursor.dataset.down = '';
      await wait(still ? 60 : 260);
      delete cursor.dataset.down;
      window.setTimeout(() => ripple.remove(), 900);
    },
    ring: (target, label) => {
      const box = document.createElement('span');
      box.className = 'ping ghost-ring';
      box.hidden = true;
      box.append(document.createElement('i'), document.createElement('i'));
      if (label) {
        const word = document.createElement('em');
        word.textContent = label;
        box.append(word);
      }
      layer.append(box);
      rings.set(box, target);
      return () => {
        rings.delete(box);
        box.remove();
      };
    },
    carry: (text) => {
      chip.hidden = text === null;
      chip.textContent = text ?? '';
    },
    wait,
    until: (event, min = 0, max = 12_000) =>
      breakable<void>((ok) => {
        const t0 = performance.now();
        const cap = window.setTimeout(ok, max);
        void event.then(() => {
          window.setTimeout(
            () => {
              window.clearTimeout(cap);
              ok();
            },
            Math.max(0, min - (performance.now() - t0)),
          );
        });
      }),
  };

  const end = () => {
    if (over) return;
    over = true;
    cancelAnimationFrame(frame);
    lastSeen = pos;
    for (const reject of waits) reject(new Stopped());
    waits.clear();
    layer.remove();
    restore?.();
  };

  const done = script(ghost).then(
    () => {
      const finished = !over;
      end();
      return finished;
    },
    (e: unknown) => {
      end();
      if (!(e instanceof Stopped)) throw e;
      return false;
    },
  );

  return { stop: end, done };
}
