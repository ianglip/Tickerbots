/**
 * The lesson's name on the coach's strip opens a list of every step of the lesson, and of the other
 * lessons: the tutorial's, and the tours of a screen. A step can be gone back to or skipped ahead to: it
 * opens with the fund the lesson expects there (marks.ts), so nothing done or undone before follows the
 * player in. Another lesson opens where it was left, as it would from the main menu's Tutorial.
 *
 * A campaign level's hints list their own steps only. Choosing one moves the strip and nothing else: the
 * board stays the player's own.
 */
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../store.ts';
import '../styles/hints.css';
import { stateOf } from './start.ts';
import type { Walk } from './types.ts';
import { TOURS, TUTORIAL } from './walks/index.ts';

const WIDTH = 660;
const WIDTH_SOLO = 360;

/** The lessons the list offers, under the names the main menu's Tutorial gives them. */
const GROUPS: { title: string; lessons: Walk[] }[] = [
  { title: 'Tutorial', lessons: TUTORIAL },
  { title: 'Screen tours', lessons: TOURS },
];

export function LessonMap({
  walk,
  k,
  className,
  children,
  onStep,
  onLesson,
}: {
  walk: Walk;
  /** The step on screen: the lesson's length once it is over. */
  k: number;
  className?: string;
  /** What the button says: the lesson's name and the step. */
  children: ReactNode;
  onStep(j: number): void;
  onLesson(id: string): void;
}) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const walks = useStore((s) => s.walks);
  /** A level's hints: no step is ahead of the player, and there are no other lessons to list. */
  const free = walk.kind === 'hints';
  const furthest = free ? walk.steps.length : (walks[walk.id]?.step ?? k);
  const width = free ? WIDTH_SOLO : WIDTH;

  useLayoutEffect(() => {
    if (!open) return;
    const r = button.current?.getBoundingClientRect();
    if (!r) return;
    setAt({ left: Math.max(12, Math.min(r.left, window.innerWidth - width - 12)), top: r.bottom + 6 });
  }, [open, width]);

  // The step on screen is where the list opens; a press anywhere else, or Esc, puts it away.
  useEffect(() => {
    if (!open) return;
    const here = panel.current?.querySelector<HTMLElement>('.coach-map-steps [data-here]');
    here?.scrollIntoView({ block: 'center' });
    here?.focus({ preventScroll: true });
    const press = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Esc would open the options too: it closes only this.
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [open]);

  const pick = (go: () => void) => {
    setOpen(false);
    go();
  };

  return (
    <>
      <button
        type="button"
        ref={button}
        className={`coach-map-btn ${className ?? ''}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={free ? 'Every step of these hints' : 'Every step and every lesson'}
        onClick={() => setOpen((v) => !v)}
      >
        {children}
        <svg className="coach-map-chev" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      </button>
      {open &&
        at &&
        createPortal(
          <div
            className="coach-map pop"
            role="dialog"
            aria-label={free ? 'Steps of these hints' : 'Steps and lessons'}
            data-solo={free ? '' : undefined}
            ref={panel}
            style={{ left: at.left, top: at.top, width: Math.min(width, window.innerWidth - 24) }}
          >
            <section className="coach-map-col coach-map-steps" aria-labelledby="coach-map-steps">
              <h3 id="coach-map-steps">Steps in {walk.title}</h3>
              <ol>
                {walk.steps.map((s, j) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      data-here={j === k || undefined}
                      data-ahead={j > furthest || undefined}
                      aria-current={j === k ? 'step' : undefined}
                      onClick={() => pick(() => onStep(j))}
                    >
                      <span className="num">{j + 1}</span>
                      <span className="coach-map-name">{s.title}</span>
                      {j === k && <span className="coach-map-state">You are here</span>}
                    </button>
                  </li>
                ))}
              </ol>
            </section>
            {!free && (
              <section className="coach-map-col coach-map-lessons" aria-labelledby="coach-map-lessons">
                <h3 id="coach-map-lessons">All lessons</h3>
                {GROUPS.map((g) => {
                  if (g.lessons.length === 0) return null;
                  return (
                    <div key={g.title}>
                      <h4>{g.title}</h4>
                      <ol>
                        {g.lessons.map((w, n) => {
                          const now = w.id === walk.id;
                          const prog = walks[w.id];
                          const state = stateOf(w, prog);
                          return (
                            <li key={w.id}>
                              <button
                                type="button"
                                data-here={now || undefined}
                                data-state={state}
                                aria-current={now ? 'true' : undefined}
                                disabled={now}
                                onClick={() => pick(() => onLesson(w.id))}
                              >
                                <span className="num" aria-hidden="true">
                                  {state === 'done' ? '✓' : n + 1}
                                </span>
                                <span className="coach-map-name">{w.title}</span>
                                <span className="coach-map-state">
                                  {now
                                    ? 'This lesson'
                                    : state === 'done'
                                      ? 'Finished'
                                      : state === 'going'
                                        ? `Carry on at step ${prog!.step + 1}`
                                        : 'Not started'}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ol>
                    </div>
                  );
                })}
              </section>
            )}
            <p className="coach-map-foot">
              {free
                ? 'Go back to a step, or skip ahead. Only the strip moves: the bot on the board stays as you have it.'
                : 'A step opens with the bot the lesson has built by then, so you can go back or skip ahead. A lesson left part-way carries on from the furthest step you reached, and a finished one starts again.'}
            </p>
          </div>,
          document.body,
        )}
    </>
  );
}
