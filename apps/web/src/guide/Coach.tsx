/**
 * The coach: a hands-on lesson, played on the real screens.
 *
 * It is a strip under the top bar, not a window over the game: it says the one thing to do next, rings
 * the control for it, and leaves every other control working. A step that asks for something moves on
 * by itself when the player has done it, whichever way they did it. "Show me" has the ghost do the step
 * on the real controls. Read aloud (the speaker before the words) reads the step when asked.
 *
 * A lesson keeps what the player builds in a save space of its own (store.ts), so it never changes a
 * campaign bot, and leaving it part-way keeps the place.
 */
import { LEVEL_BY_ID, type Loadout } from '@tb/content';
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { loadoutOf, spaceOf, useStore } from '../store.ts';
import '../styles/coach.css';
import '../styles/ping.css';
import { Explain } from '../ui/Explain.tsx';
import { offer, stopVoice } from '../voice/narrator.ts';
import { ReadAloud } from '../voice/ReadAloud.tsx';
import { Missing, show } from './auto.ts';
import { Demo } from './Demo.tsx';
import { find } from './find.ts';
import type { GhostRun } from './ghost.ts';
import { beginWalk } from './start.ts';
import type { AppState, Ctx, Step, Walk, Where } from './types.ts';
import { nextWalk, WALK_BY_ID, whereOf } from './walks/index.ts';

/** How long a finished step stays on screen before the next one takes its place. */
const ADVANCE_MS = 1_100;
/** A step is not finished while the player is still typing into it. */
const TYPING_MS = 900;
const POLL_MS = 250;
/** How long the step's control may be missing from the screen before the coach offers the way back. */
const LOST_MS = 2_000;
/** How long after a step begins the page may still be laying itself out under the ring. */
const SETTLE_MS = 4_000;
const CALM = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Follows a control around the screen with a ring and a word, without taking any clicks. */
function Ring({ at, tag }: { at: string; tag?: string | null }) {
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let frame = 0;
    const draw = () => {
      const el = find(at);
      const ring = box.current;
      if (ring) {
        const r = el?.isConnected ? el.getBoundingClientRect() : null;
        if (!r || r.width === 0 || r.height === 0) ring.hidden = true;
        else {
          ring.hidden = false;
          ring.style.left = `${r.left}px`;
          ring.style.top = `${r.top}px`;
          ring.style.width = `${r.width}px`;
          ring.style.height = `${r.height}px`;
          ring.dataset.side = r.top < 150 ? 'below' : 'above';
        }
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [at]);
  return createPortal(
    <span className="ping coach-ring" ref={box} hidden aria-hidden="true">
      <i />
      <i />
      {tag && <em>{tag}</em>}
    </span>,
    document.body,
  );
}

/** Take the player to where a step happens. */
function goTo(w: Where, walk: Walk): void {
  const s = useStore.getState();
  if (walk.levelId && s.levelId !== walk.levelId)
    useStore.setState({ levelId: walk.levelId, bot: 0, deskOpen: false, selected: null });
  // The pit has nothing to show before a run: the step that needs it comes after one.
  if (s.screen !== w.screen && !(w.screen === 'arena' && !s.run)) s.go(w.screen);
  if (w.screen !== 'workshop') return;
  const now = useStore.getState();
  if (w.bot !== undefined && now.bot !== w.bot) now.setBot(w.bot);
  const desk = w.view === 'desk';
  if (useStore.getState().deskOpen !== desk) useStore.getState().setDeskOpen(desk);
}

function CoachFor({ walk, k }: { walk: Walk; k: number }) {
  const setStep = useStore((s) => s.setWalkStep);
  const completeWalk = useStore((s) => s.completeWalk);
  const endWalk = useStore((s) => s.endWalk);
  const go = useStore((s) => s.go);
  const screen = useStore((s) => s.screen);
  const levelId = useStore((s) => s.levelId);
  const hasRun = useStore((s) => s.run !== null);
  const total = walk.steps.length;
  const over = k >= total;
  const step: Step | undefined = walk.steps[k];
  const where = useMemo(() => whereOf(walk, k), [walk, k]);

  const was = useRef<AppState>(useStore.getState());
  const latched = useRef<boolean[]>([]);
  /** When the step's control was first found missing, or 0 while it is on screen. */
  const missing = useRef(0);
  /** The step before this one, to know which way the player is going. */
  const lastK = useRef(k);
  /** The locator the ring last brought into view. */
  const shown = useRef<string | null>(null);
  /** When the step began, and when its control was last scrolled to. */
  const began = useRef(0);
  const scrolled = useRef(0);
  const typedAt = useRef(0);
  const fundMemo = useRef<{ key: unknown[]; fund: Loadout } | null>(null);
  const [passed, setPassed] = useState<boolean[]>([]);
  const [ring, setRing] = useState<{ at: string; tag: string | null } | null>(null);
  const [lost, setLost] = useState(false);
  const [showing, setShowing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  /** The step was already done when the player arrived at it: it waits for Next instead of moving on. */
  const [stale, setStale] = useState(false);
  const run = useRef<GhostRun | null>(null);

  const ctx = useCallback((): Ctx => {
    const s = useStore.getState();
    const lv = LEVEL_BY_ID.get(s.levelId)!;
    // The fund is rebuilt only when something it is made of changed: the pit's clock ticks many times a second.
    const key = [s.drafts, s.setups, s.levelId, s.walk?.id];
    const memo = fundMemo.current;
    const fund = memo?.key.every((v, i) => v === key[i]) ? memo.fund : loadoutOf(s, s.levelId, spaceOf(s));
    fundMemo.current = { key, fund };
    return {
      s,
      lv,
      fund,
      pb: fund.bots[Math.min(s.bot, fund.bots.length - 1)]!.playbook,
      el: find,
      was: was.current,
    };
  }, []);

  const judge = useCallback((): boolean[] => {
    if (!step) return [];
    const c = ctx();
    const now = (step.checks ?? []).map((check, i) => {
      if (check.once && latched.current[i]) return true;
      let ok = false;
      try {
        ok = check.ok(c);
      } catch {
        // A check that cannot be answered yet (nothing built, no run) is simply not passed.
      }
      if (ok && check.once) latched.current[i] = true;
      return ok;
    });
    setPassed((prev) => (prev.length === now.length && prev.every((v, i) => v === now[i]) ? prev : now));
    // The ring follows the step's next move.
    let at: string | null = null;
    let tag: string | null = null;
    try {
      at = typeof step.target === 'function' ? step.target(c) : (step.target ?? null);
      tag = typeof step.tag === 'function' ? step.tag(c) : (step.tag ?? null);
    } catch {
      // No ring is better than a wrong one.
    }
    setRing((prev) => (at === null ? null : prev?.at === at && prev.tag === tag ? prev : { at, tag }));
    const el = at === null ? null : find(at);
    const t = performance.now();
    // A control further down a scrolling panel is brought into view when the ring first finds it, and
    // again while the page is still settling under it (a column that fills in pushes it back down).
    // After that the player's own scrolling is left alone.
    if (el && (shown.current !== at || t - began.current < SETTLE_MS) && t - scrolled.current > 400) {
      shown.current = at;
      const r = el.getBoundingClientRect();
      const fits = r.height <= window.innerHeight - 160;
      const out =
        r.top < 0 || r.left < 0 || r.right > window.innerWidth || (fits && r.bottom > window.innerHeight);
      if (out) {
        scrolled.current = t;
        el.scrollIntoView({
          block: fits ? 'center' : 'start',
          inline: 'nearest',
          behavior: CALM ? 'auto' : 'smooth',
        });
      }
    }
    missing.current = at !== null && !el ? missing.current || t : 0;
    setLost(missing.current > 0 && t - missing.current >= LOST_MS);
    return now;
  }, [step, ctx]);

  // A step begins: go where it happens, set it up, say it, and start judging it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a step begins once, when its number changes
  useEffect(() => {
    run.current?.stop();
    run.current = null;
    setShowing(false);
    setNote(null);
    setLost(false);
    latched.current = [];
    began.current = performance.now();
    scrolled.current = 0;
    missing.current = 0;
    shown.current = null;
    if (!step) {
      setPassed([]);
      setRing(null);
      return;
    }
    // A step in the pit needs a run. Picked up after a reload there is none: go back to the step that makes one.
    if (where.screen === 'arena' && !useStore.getState().run) {
      for (let j = k - 1; j >= 0; j--) {
        if (whereOf(walk, j).screen !== 'arena') {
          setStep(j);
          return;
        }
      }
    }
    goTo(where, walk);
    // A step that does not apply right now is passed over, the way the player was going.
    let skip = false;
    try {
      skip = step.skip?.(ctx()) === true;
    } catch {
      // A step that cannot tell is played.
    }
    if (skip) {
      const back = k < lastK.current;
      lastK.current = k;
      setStep(back && k > 0 ? k - 1 : k + 1);
      return;
    }
    lastK.current = k;
    was.current = useStore.getState();
    try {
      step.enter?.(ctx());
    } catch {
      // Setting a step up is a convenience; the step still works without it.
    }
    // "Changed since the step began" is measured from the scene as the step set it.
    was.current = useStore.getState();
    const first = judge();
    setStale(step.kind === 'do' && first.length > 0 && first.every(Boolean));
    offer([step.id]);
  }, [walk.id, k]);
  useEffect(() => stopVoice, []);

  // Past the last step the lesson counts as finished, whatever the player presses next.
  useEffect(() => {
    if (!over) return;
    completeWalk();
    offer(['cue-lesson']);
  }, [over, completeWalk]);

  // Keep judging while the step is open: on every change, and on a slow clock for the things only the
  // page knows (a menu is open, a control has come on screen).
  useEffect(() => {
    if (!step) return;
    const offStore = useStore.subscribe(() => void judge());
    const clock = window.setInterval(judge, POLL_MS);
    const typed = () => {
      typedAt.current = performance.now();
    };
    window.addEventListener('input', typed, true);
    return () => {
      offStore();
      window.clearInterval(clock);
      window.removeEventListener('input', typed, true);
    };
  }, [step, judge]);

  const needs = step?.kind === 'do' ? (step.checks?.length ?? 0) : 0;
  const done = !!step && (needs === 0 || (passed.length === needs && passed.every(Boolean)));
  /** There is still something on screen for the player to look at or do. */
  const pending = !!step && (step.kind !== 'do' || !done);
  const offTrack =
    pending &&
    (screen !== where.screen || (walk.levelId !== null && levelId !== walk.levelId)) &&
    !(where.screen === 'arena' && !hasRun);

  // A step the player has just completed moves on by itself after a beat, once they have stopped typing.
  useEffect(() => {
    if (step?.kind !== 'do' || !done || stale || showing) return;
    let timer = 0;
    const tryNext = (ms: number) => {
      timer = window.setTimeout(() => {
        const quiet = performance.now() - typedAt.current;
        if (quiet < TYPING_MS) tryNext(TYPING_MS - quiet);
        else setStep(k + 1);
      }, ms);
    };
    tryNext(ADVANCE_MS);
    return () => window.clearTimeout(timer);
  }, [step, done, stale, showing, k, setStep]);

  const showMe = () => {
    if (!step?.auto || showing) return;
    setShowing(true);
    setNote(null);
    goTo(where, walk);
    const r = show(step.auto, ctx);
    run.current = r;
    r.done
      .then(
        () => undefined,
        (err: unknown) => {
          setNote(
            err instanceof Missing
              ? 'The control for this step is not on screen. Go back a step, or start the lesson again.'
              : 'That did not go as planned. Try it yourself, or start the lesson again.',
          );
        },
      )
      .finally(() => {
        if (run.current === r) {
          run.current = null;
          setShowing(false);
          judge();
        }
      });
  };
  useEffect(() => () => run.current?.stop(), []);

  const leave = () => {
    endWalk(false);
    go('academy');
  };

  // Things that open beside the lesson (the options sheet) keep clear of its strip.
  const strip = useRef<HTMLElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the strip element changes with the kind of step
  useLayoutEffect(() => {
    const el = strip.current;
    const root = document.documentElement;
    if (!el) return;
    const measure = () =>
      root.style.setProperty('--coach-bottom', `${Math.round(el.getBoundingClientRect().bottom)}px`);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty('--coach-bottom');
    };
  }, [over, step?.kind === 'scene']);

  if (over) {
    const next = nextWalk(walk.id);
    return (
      <section className="coach coach-over" aria-label="Lesson" ref={strip}>
        <div className="coach-id">
          <span className="coach-name">{walk.title}</span>
          <span className="coach-count">Lesson complete</span>
        </div>
        <div className="coach-step" role="status">
          <ReadAloud className="coach-read" />
          <strong className="coach-title">That is the whole lesson.</strong>
          <span className="coach-body">
            {walk.levelId ? 'What you built is yours to keep on this level. ' : ''}
            {next ? `Next: ${next.title}.` : 'That was the last lesson.'}
          </span>
        </div>
        <div className="coach-actions">
          <button type="button" className="btn btn-quiet" onClick={() => beginWalk(walk.id)}>
            Play it again
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              endWalk(true);
              go('academy');
            }}
          >
            Back to the Academy
          </button>
          {next ? (
            <button
              type="button"
              className="btn btn-primary coach-next"
              onClick={() => {
                endWalk(true);
                beginWalk(next.id);
              }}
            >
              Next lesson
            </button>
          ) : (
            <button type="button" className="btn btn-primary coach-next" onClick={() => endWalk(true)}>
              Keep playing here
            </button>
          )}
        </div>
      </section>
    );
  }
  if (!step) return null;

  const bar: CSSProperties = { '--at': `${((k + (done ? 1 : 0)) / total) * 100}%` } as CSSProperties;
  const nextWord = step.next ?? (k === total - 1 ? 'Finish' : 'Next');
  const controls = (
    <div className="coach-actions">
      {k > 0 && (
        <button type="button" className="btn btn-quiet coach-prev" onClick={() => setStep(k - 1)}>
          Back
        </button>
      )}
      {step.kind === 'do' && step.auto && !done && (
        <button type="button" className="btn coach-show" onClick={showMe} disabled={showing}>
          {showing ? 'Showing' : 'Show me'}
        </button>
      )}
      <button
        type="button"
        className="btn btn-primary coach-next"
        disabled={!done || showing}
        onClick={() => setStep(k + 1)}
      >
        {nextWord}
      </button>
      <button type="button" className="btn btn-quiet coach-leave" onClick={leave}>
        Leave lesson
      </button>
    </div>
  );

  if (step.kind === 'scene') {
    return createPortal(
      <div
        className="coach-scene"
        role="dialog"
        aria-modal="true"
        aria-labelledby="coach-title"
        data-step={step.id}
      >
        <div className="coach-scene-demo">
          <Demo />
        </div>
        <div className="coach-scene-card">
          <span className="coach-count">
            {walk.title}, step {k + 1} of {total}
          </span>
          <div className="coach-scene-title">
            <ReadAloud className="coach-read" />
            <h2 id="coach-title">{step.title}</h2>
          </div>
          <p>
            <Explain>{step.body}</Explain>
          </p>
          {controls}
          <div className="coach-bar" style={bar}>
            <span />
          </div>
        </div>
      </div>,
      document.body,
    );
  }

  const wandered = offTrack || (lost && pending && !showing);
  return (
    <section
      className="coach"
      data-done={(step.kind === 'do' && done) || undefined}
      data-step={step.id}
      aria-label="Lesson"
      ref={strip}
    >
      <div className="coach-id">
        <span className="coach-name">{walk.title}</span>
        <span className="coach-count">
          Step <span className="num">{k + 1}</span> of {total}
        </span>
      </div>
      <div className="coach-step" aria-live="polite">
        <ReadAloud className="coach-read" />
        <strong className="coach-title" id="coach-title">
          {step.title}
        </strong>
        <span className="coach-body">
          <Explain>{step.body}</Explain>
        </span>
        {step.kind === 'do' && (step.checks?.length ?? 0) > 1 && (
          <ul className="coach-checks" aria-label="What this step needs">
            {step.checks!.map((c, i) => (
              <li key={c.label} data-ok={passed[i] || undefined}>
                <span aria-hidden="true">{passed[i] ? '✓' : '○'}</span>
                {c.label}
                <span className="sr-only">{passed[i] ? ', done' : ', not yet'}</span>
              </li>
            ))}
          </ul>
        )}
        {wandered && (
          <span className="coach-note">
            {offTrack ? 'This step is on another screen.' : 'The control for this step is not on screen.'}{' '}
            <button
              type="button"
              className="btn coach-back"
              onClick={() => {
                missing.current = 0;
                setLost(false);
                goTo(where, walk);
              }}
            >
              Take me back
            </button>
          </span>
        )}
        {note && <span className="coach-note">{note}</span>}
      </div>
      {controls}
      <div
        className="coach-bar"
        style={bar}
        role="progressbar"
        aria-label="Lesson progress"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={k + (done ? 1 : 0)}
      >
        <span />
      </div>
      {ring && pending && !showing && !offTrack && <Ring at={ring.at} tag={ring.tag} />}
    </section>
  );
}

/** The lesson in progress, in its place under the top bar. */
export function Coach() {
  const walk = useStore((s) => s.walk);
  const def = walk ? WALK_BY_ID.get(walk.id) : undefined;
  if (!walk || !def) return null;
  return (
    <div className="coach-slot">
      <CoachFor walk={def} k={walk.step} key={def.id} />
    </div>
  );
}
