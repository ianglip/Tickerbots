/**
 * The coach: a hands-on lesson, played on the real screens.
 *
 * It is a strip under the top bar, not a window over the game: it says the one thing to do next and
 * rings the control for it. While a step is open the rest of the game is locked (lock.ts): only the
 * ringed control answers, so a lesson cannot be wandered out of or its bot broken on the way. A step
 * that asks for something moves on by itself when the player has done it. "Show me" has the ghost do
 * the step on the real controls, and a step that went wrong can be started again. Read aloud (the
 * speaker before the words) reads the step when asked.
 *
 * Going back never holds the player: a step before the furthest one reached was done already, so its
 * Next answers at once, and a step found done on the way back answers on everything it used, so a
 * setting made there can be put right. What a step lets land on the board, it lets land only where
 * the step says (gate.ts).
 *
 * A lesson keeps what the player builds in a save space of its own (store.ts), so it never changes a
 * campaign bot, and leaving it part-way keeps the place.
 *
 * A campaign level's hints (hints.ts) are read on the same strip, and are `free`: nothing is locked,
 * the board is the player's own bot for that level, and Back and Next always answer. A lesson's opening
 * card is too much for an aid that is optional, so in hints a `scene` step is a step on the strip like
 * any other, and nothing covers the workshop.
 */
import { LEVEL_BY_ID, type Loadout } from '@tb/content';
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { loadoutOf, spaceOf, useStore, withMark } from '../store.ts';
import '../styles/coach.css';
import '../styles/ping.css';
import { Explain } from '../ui/Explain.tsx';
import { offer, stopVoice } from '../voice/narrator.ts';
import { ReadAloud } from '../voice/ReadAloud.tsx';
import { type Guard, Missing, show } from './auto.ts';
import { Demo } from './Demo.tsx';
import { light, unlight } from './dim.ts';
import { find } from './find.ts';
import { landsIn, placesOf, setGate } from './gate.ts';
import type { GhostRun } from './ghost.ts';
import {
  fundWord,
  putAway,
  putMineBack,
  putStep,
  rereadHints,
  switchHints,
  useFundKept,
  useHints,
} from './hints.ts';
import { LessonMap } from './LessonMap.tsx';
import { type Hold, holdGame, inside, isFree, NOTHING, passOf, type Why } from './lock.ts';
import { markOf } from './marks.ts';
import { beginWalk, openWalk, resumeWalk, toTutorial } from './start.ts';
import type { AppState, Auto, Ctx, Step, Walk, Where } from './types.ts';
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
/** How long the step a lesson is picked up at waits before deciding whether it applies. */
const PICKUP_MS = 900;
/** How long the word beside the pointer stays after a press was stopped. */
const SHUT_MS = 2_600;
/** How long after a step was shown it may stay undone before the coach offers to start it again. */
const STUCK_MS = 2_500;
const CALM = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** What a control's scrolling panels leave of it on screen, or null when that is nothing. */
function shownPart(el: Element): { left: number; top: number; right: number; bottom: number } | null {
  const r = el.getBoundingClientRect();
  let left = Math.max(0, r.left);
  let top = Math.max(0, r.top);
  let right = Math.min(window.innerWidth, r.right);
  let bottom = Math.min(window.innerHeight, r.bottom);
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
    const b = p.getBoundingClientRect();
    // A panel cuts off what is outside its own edges, on the sides it scrolls or hides.
    if (s.overflowX !== 'visible') {
      left = Math.max(left, b.left);
      right = Math.min(right, b.right);
    }
    if (s.overflowY !== 'visible') {
      top = Math.max(top, b.top);
      bottom = Math.min(bottom, b.bottom);
    }
  }
  return right - left < 8 || bottom - top < 8 ? null : { left, top, right, bottom };
}

/** Something else lies over the middle of what can be seen of a control: a menu, the options sheet. */
function covered(el: Element, part: { left: number; top: number; right: number; bottom: number }): boolean {
  const top = document.elementFromPoint((part.left + part.right) / 2, (part.top + part.bottom) / 2);
  return top !== null && !el.contains(top) && !top.contains(el);
}

/** What lies over the game: a ring on a control inside one of these is drawn over it, and any other ring under them all. */
const OVERLAY = '.menu, .tip-card, .options, .coach';

/**
 * Follows a control around the screen with a ring and a word, without taking any clicks. The ring is
 * drawn on the part of the control that can be seen: never over the panel a control has scrolled
 * under, and never over a menu that lies on top of it.
 */
function Ring({ at, tag, nudge }: { at: string; tag?: string | null; nudge: number }) {
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let frame = 0;
    let n = 0;
    let hidden = true;
    const draw = () => {
      const el = find(at);
      const ring = box.current;
      if (ring) {
        const r = el?.isConnected ? shownPart(el) : null;
        // What lies over a control changes when a menu opens, not from frame to frame.
        if (el && r && n++ % 6 === 0) hidden = covered(el, r);
        if (!el || !r || hidden) ring.hidden = true;
        else {
          ring.hidden = false;
          ring.style.left = `${r.left}px`;
          ring.style.top = `${r.top}px`;
          ring.style.width = `${r.right - r.left}px`;
          ring.style.height = `${r.bottom - r.top}px`;
          ring.dataset.side = r.top < 150 ? 'below' : 'above';
          ring.toggleAttribute('data-over', el.closest(OVERLAY) !== null);
        }
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [at]);
  return createPortal(
    <span className="ping coach-ring" ref={box} hidden aria-hidden="true">
      {/* A stopped press draws the ring afresh, so it flashes. */}
      <i key={nudge} data-nudge={nudge > 0 || undefined} />
      <i />
      {tag && <em>{tag}</em>}
    </span>,
    document.body,
  );
}

/** A press the lock stopped: why, where the pointer was (null for a key), and when. */
interface Shut {
  why: Why;
  at: { x: number; y: number } | null;
  n: number;
}

/** The word beside the pointer when a press was stopped: what is locked, and what to press instead. */
function ShutNote({ shut, words, under }: { shut: Shut; words: string; under: number }) {
  const width = 300;
  const left = shut.at
    ? Math.max(12, Math.min(shut.at.x + 14, window.innerWidth - width - 12))
    : Math.max(12, window.innerWidth / 2 - width / 2);
  // Over the pointer, where the card of the thing pointed at (which opens under it) is not.
  const over = shut.at !== null && shut.at.y > under + 70;
  const top = shut.at ? (over ? shut.at.y - 14 : shut.at.y + 22) : under + 10;
  return createPortal(
    <div
      className="coach-shut"
      role="status"
      style={{ left, top, translate: over ? '0 -100%' : undefined }}
      key={shut.n}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M4.6 7V5.2a3.4 3.4 0 0 1 6.8 0V7" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M3 7h10v7H3z" fill="currentColor" />
      </svg>
      <span>{words}</span>
    </div>,
    document.body,
  );
}

/** The pit has something of this lesson's to show: a run and, for a level's hints, a run of that level. */
function pitOpen(s: AppState, walk: Walk): boolean {
  return s.run !== null && (walk.kind !== 'hints' || (s.ranked === null && s.run.levelId === walk.levelId));
}

/**
 * Set the pit as a step wants it (types.ts, PitScene): the clock, the tick and the results. A step in
 * the pit that says nothing has the session held where it is and the results kept away, so a session
 * cannot run out under a step that is about something else. Anywhere but the pit, the results are the
 * session's own again.
 *
 * A level's hints (`free`) set the same scene once, as the step's words describe it, and hold the
 * player to none of it: the results are never held shut or open, only put away or brought up the way
 * Close and Show results would, and only while the player is in the pit.
 */
function stage(step: Step | undefined, where: Where, ctx: () => Ctx, free = false): void {
  const s = useStore.getState();
  if (!step || where.screen !== 'arena' || !s.run || (free && s.screen !== 'arena')) {
    if (s.resultsHold !== 'auto') useStore.setState({ resultsHold: 'auto' });
    return;
  }
  const scene = step.pit ?? {};
  const results = scene.results ?? 'shut';
  const end = s.run.ticks - 1;
  let at: number | null = null;
  try {
    at = typeof scene.at === 'function' ? scene.at(ctx()) : (scene.at ?? null);
  } catch {
    // A tick that cannot be worked out leaves the session where it is.
  }
  // A step about the results has the session at its bell, stopped.
  const clock = results === 'open' ? 'hold' : (scene.clock ?? 'hold');
  if (results === 'open') at = end;
  // A clock asked to run on a session that has run out starts it again from the opening bell.
  else if (clock === 'run' && at === null && s.tick >= end) at = 0;
  useStore.setState({
    resultsHold: free ? 'auto' : results,
    ...(results === 'open' ? { resultsShut: false } : {}),
    // Where a lesson would hold the results shut over a session that stands still, hints put them
    // away once, so the step's part of the pit can be seen: Show results brings them back, and so
    // does playing on to the bell. A session the step sets running opens them at its bell as usual.
    ...(free && results === 'shut' && clock !== 'run' ? { resultsShut: true } : {}),
    ...(at === null ? {} : { tick: Math.max(0, Math.min(end, Math.round(at))) }),
    ...(clock === 'keep' ? {} : { playing: clock === 'run' }),
  });
}

/** Take the player to where a step happens. */
function goTo(w: Where, walk: Walk): void {
  const s = useStore.getState();
  if (walk.levelId && s.levelId !== walk.levelId)
    useStore.setState({ levelId: walk.levelId, bot: 0, deskOpen: false, selected: null });
  // The pit has nothing to show before a run: the step that needs it comes after one.
  if (s.screen !== w.screen && !(w.screen === 'arena' && !pitOpen(s, walk))) s.go(w.screen);
  if (w.screen !== 'workshop') return;
  const now = useStore.getState();
  if (w.bot !== undefined && now.bot !== w.bot) now.setBot(w.bot);
  const desk = w.view === 'desk';
  if (useStore.getState().deskOpen !== desk) useStore.getState().setDeskOpen(desk);
}

function CoachFor({ walk, k }: { walk: Walk; k: number }) {
  /** A level's hints: nothing is locked, the board is the player's own, and no step has to be done to go on. */
  const free = walk.kind === 'hints';
  const setStep = useStore((s) => (free ? s.setHintStep : s.setWalkStep));
  /**
   * The player has been past this step with the fund in hand, and came back to it: it does not hold
   * them. (A level's hints hold nobody anywhere.)
   */
  const again = useStore((s) => !free && s.walk !== null && k < s.walk.far);
  const rewind = useStore((s) => s.rewindWalk);
  const completeWalk = useStore((s) => s.completeWalk);
  const endWalk = useStore((s) => s.endWalk);
  const go = useStore((s) => s.go);
  const screen = useStore((s) => s.screen);
  const levelId = useStore((s) => s.levelId);
  const hasRun = useStore((s) => pitOpen(s, walk));
  /** In a level's hints: a fund of the player's own that the hints replaced is kept, and can be put back. */
  const kept = useFundKept(free ? (walk.levelId ?? '') : '');
  const total = walk.steps.length;
  const over = k >= total;
  const step: Step | undefined = walk.steps[k];
  const where = useMemo(() => whereOf(walk, k), [walk, k]);
  /**
   * In a level's hints the player may be on another tab of the fund than the step is about: another
   * bot's board, or the news desk. (A lesson's lock keeps them on the step's own.)
   */
  const astray = useStore(
    (s) =>
      free &&
      where.screen === 'workshop' &&
      s.screen === 'workshop' &&
      ((where.bot !== undefined && s.bot !== where.bot) || s.deskOpen !== (where.view === 'desk')),
  );

  const was = useRef<AppState>(useStore.getState());
  const latched = useRef<boolean[]>([]);
  /** When the step's control was first found missing, or 0 while it is on screen. */
  const missing = useRef(0);
  /** The step before this one, to know which way the player is going. */
  const lastK = useRef(k);
  /** The step the lesson was started or picked up at, until that step has opened. */
  const pickedUp = useRef(k);
  /** The step is waiting to learn whether it applies (see PICKUP_MS): nothing of it can be pressed yet. */
  const [opening, setOpening] = useState(false);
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
  /** The same, for the lock: it asks between renders. */
  const showingNow = useRef(false);
  const [note, setNote] = useState<string | null>(null);
  /** The last press the lock stopped, while its word is on screen. */
  const [shut, setShut] = useState<Shut | null>(null);
  /** The step was shown and is still not done. */
  const [stuck, setStuck] = useState(false);
  /** The step was already done when the player arrived at it: it waits for Next instead of moving on. */
  const [stale, setStale] = useState(false);
  /** The same, for the lock and the lights: they ask between renders. */
  const staleNow = useRef(false);
  /** The step was done when the player arrived, whatever they have done to it since. */
  const [arrivedDone, setArrivedDone] = useState(false);
  const arrivedNow = useRef(false);
  /** The player has changed the fund since the step began: it can be started again. */
  const [touched, setTouched] = useState(false);
  /** Mark the step as found done, or not, as the player arrives at it or starts it again. */
  const arrive = useCallback((done: boolean) => {
    staleNow.current = done;
    arrivedNow.current = done;
    setStale(done);
    setArrivedDone(done);
  }, []);
  /**
   * A step the player came back to and found done: everything its ghost uses answers, and stays
   * bright, until they move on. Changed and not yet put right, it is the same.
   */
  const wholeNow = useCallback(() => {
    const w = useStore.getState().walk;
    return !free && w !== null && k < w.far && arrivedNow.current;
  }, [free, k]);
  const run = useRef<GhostRun | null>(null);
  /** The step is done and waiting to move on: what it lit stays lit (dim.ts). */
  const settled = useRef(false);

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

  /** Which of the step's checks hold right now. A check that counts once stays counted. */
  const marks = useCallback((): boolean[] => {
    if (!step) return [];
    const c = ctx();
    return (step.checks ?? []).map((check, i) => {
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
  }, [step, ctx]);

  const judge = useCallback((): boolean[] => {
    if (!step) return [];
    const now = marks();
    const c = ctx();
    setPassed((prev) => (prev.length === now.length && prev.every((v, i) => v === now[i]) ? prev : now));
    // A step that was done on arrival and has been undone since is an open step again: done once
    // more, it moves on by itself.
    if (!now.every(Boolean)) {
      staleNow.current = false;
      setStale(false);
    }
    setTouched(c.s.drafts !== was.current.drafts || c.s.setups !== was.current.setups);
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
      // Out of the window, or cut off by the panel it scrolls in (an entry far down a long menu).
      const part = shownPart(el);
      const out =
        !part ||
        part.right - part.left < Math.min(r.width, window.innerWidth) - 2 ||
        (fits && part.bottom - part.top < r.height - 2);
      if (out) {
        scrolled.current = t;
        el.scrollIntoView({
          block: fits ? 'center' : 'start',
          inline: 'nearest',
          behavior: CALM ? 'auto' : 'smooth',
        });
      }
    }
    // In a level's hints the board is the player's own: a step that asks for something and finds
    // nothing of it to ring has lost its control too.
    const gone = free && step.kind === 'do' ? !el : at !== null && !el;
    missing.current = gone ? missing.current || t : 0;
    setLost(missing.current > 0 && t - missing.current >= LOST_MS);
    // What the step is about stays bright; the rest of the game is dimmed (dim.ts). A level's hints
    // lock nothing, so they dim nothing and mark nothing.
    // A step found done on the way back is open for changes, so it is lit as an open step is.
    const whole = wholeNow();
    settled.current = step.kind === 'do' && now.every(Boolean) && !(whole && staleNow.current);
    if (!free) light(step, c, settled.current, whole);
    return now;
  }, [free, step, ctx, marks, wholeNow]);

  /**
   * What the lock lets through right now. A step that asks for something answers on its ringed control
   * until it is done; a step that only shows something, one being shown, and one that is done answer
   * on nothing but the lesson's own strip. Once the lesson is over nothing is locked.
   */
  const hold = useCallback((): Hold | null => {
    // A level's hints lock nothing.
    if (free) return null;
    if (!step) return null;
    if (showingNow.current) return { why: 'showing', pass: NOTHING };
    if (step.kind !== 'do') return { why: 'look', pass: NOTHING };
    const whole = wholeNow();
    // Done just now, the step is on its way to the next. Found done on the way back, it stays open.
    if (marks().every(Boolean) && !(whole && staleNow.current)) return { why: 'done', pass: NOTHING };
    return { why: 'step', pass: passOf(step, ctx(), whole) };
  }, [free, step, marks, ctx, wholeNow]);
  useEffect(() => holdGame(hold, (why, at) => setShut({ why, at, n: performance.now() })), [hold]);
  // What the step lets land on the board lands only where the step says. The ghost is held to the same.
  useEffect(() => {
    if (free || !step) return;
    setGate(
      (to) => landsIn(placesOf(step, ctx()), to),
      () => setShut({ why: 'place', at: null, n: performance.now() }),
    );
    return () => setGate(null);
  }, [free, step, ctx]);
  useEffect(() => {
    if (!shut) return;
    const timer = window.setTimeout(() => setShut(null), SHUT_MS);
    return () => window.clearTimeout(timer);
  }, [shut]);

  // A step begins: go where it happens, set it up, say it, and start judging it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a step begins once, when its number changes
  useEffect(() => {
    run.current?.stop();
    run.current = null;
    showingNow.current = false;
    setShowing(false);
    setNote(null);
    setLost(false);
    setShut(null);
    setStuck(false);
    setTouched(false);
    arrive(false);
    latched.current = [];
    settled.current = false;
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
    // (A level's hints stay where they are, and say that the step waits for a session.)
    if (!free && where.screen === 'arena' && !useStore.getState().run) {
      for (let j = k - 1; j >= 0; j--) {
        if (whereOf(walk, j).screen !== 'arena') {
          // The run is gone, so that step is to be done again: it is the furthest one once more.
          rewind(j);
          return;
        }
      }
    }
    // Hints that come back on screen leave the player, and the pit, as they are: only a step the
    // player arrives at (Next, Back, the list of steps) takes them to its place and sets its scene.
    const arrived = !free || lastK.current !== k;
    if (arrived) goTo(where, walk);
    const open = () => {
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
      if (arrived) stage(step, where, ctx, free);
      try {
        step.enter?.(ctx());
      } catch {
        // Setting a step up is a convenience; the step still works without it.
      }
      // "Changed since the step began" is measured from the scene as the step set it.
      was.current = useStore.getState();
      const first = judge();
      arrive(step.kind === 'do' && first.length > 0 && first.every(Boolean));
      offer([step.id]);
    };
    // The step a lesson is picked up at may not know yet whether it applies: the screen has just
    // opened, and the news desk is still asking the game server what it can use. Give it a moment
    // before deciding to pass the step over, and keep the step's buttons still until then.
    if (step.skip && pickedUp.current === k) {
      setOpening(true);
      const timer = window.setTimeout(() => {
        pickedUp.current = -1;
        setOpening(false);
        open();
      }, PICKUP_MS);
      return () => window.clearTimeout(timer);
    }
    setOpening(false);
    open();
  }, [walk.id, k]);
  useEffect(() => stopVoice, []);

  // Past the last step the lesson counts as finished, whatever the player presses next.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the lesson ends once
  useEffect(() => {
    if (!over) return;
    if (!free) completeWalk();
    offer(free ? [] : ['cue-lesson']);
    // A level's hints never held the pit: there is nothing to give back.
    if (free) return;
    // The pit is the player's again. A session the last step was holding carries on.
    const s = useStore.getState();
    const lastStep = walk.steps[total - 1];
    const held =
      whereOf(walk, total - 1).screen === 'arena' &&
      (lastStep?.pit?.results ?? 'shut') !== 'open' &&
      (lastStep?.pit?.clock ?? 'hold') === 'hold';
    const carryOn = held && s.screen === 'arena' && s.run !== null && s.tick < s.run.ticks - 1;
    useStore.setState({ resultsHold: 'auto', ...(carryOn ? { playing: true } : {}) });
  }, [over, free, completeWalk]);

  // Keep judging while the step is open: on every change, and on a slow clock for the things only the
  // page knows (a menu is open, a control has come on screen).
  useEffect(() => {
    if (!step) return;
    const offStore = useStore.subscribe((s, prev) => {
      // A session started under a step is set at once as the next step wants it: held at its tick,
      // or playing. It never runs on by itself through the beat between two steps. (A level's hints
      // leave a session the player starts alone: its scene is set when they arrive at the step.)
      if (!free && s.run !== null && s.run !== prev.run) stage(walk.steps[k + 1], whereOf(walk, k + 1), ctx);
      judge();
    });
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
  }, [free, step, judge, walk, k, ctx]);

  // What is bright is marked afresh when the page itself changes (a menu opens, a ticket lands), in
  // the same frame, so nothing the step is about is ever drawn dimmed first.
  useEffect(() => {
    if (!step || free) {
      unlight();
      return;
    }
    let frame = 0;
    const mark = () => {
      frame = 0;
      light(step, ctx(), settled.current);
    };
    const seen = new MutationObserver(() => {
      if (frame === 0) frame = requestAnimationFrame(mark);
    });
    seen.observe(document.body, { childList: true, subtree: true });
    return () => {
      seen.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [free, step, ctx]);
  // While a lesson is on the page says so, so that what is dimmed fades in and out (coach.css). When
  // it is put down nothing stays dimmed, and the pit's results are the session's own again. A level's
  // hints are not a lesson to the page: nothing of it is ever dimmed.
  useEffect(() => {
    const root = document.documentElement;
    if (!free) root.setAttribute('data-lesson', '');
    return () => {
      root.removeAttribute('data-lesson');
      unlight();
      if (useStore.getState().resultsHold !== 'auto') useStore.setState({ resultsHold: 'auto' });
    };
  }, [free]);

  const needs = step?.kind === 'do' ? (step.checks?.length ?? 0) : 0;
  const done = !!step && (needs === 0 || (passed.length === needs && passed.every(Boolean)));
  /**
   * Next answers: the step is done, or the player has been past it already. Not when they found it
   * done on the way back and have undone it since: that is theirs to put right, or to start again.
   */
  const mayGoOn = done || (again && !arrivedDone);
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

  /**
   * Put the step back as it should begin: the fund the lesson expects here (marks.ts), and the board
   * and the place as they were when the step opened. Whatever was tried since, or went wrong before,
   * is undone, so the step can be done, or shown, from a clean start.
   */
  const restart = () => {
    if (!step) return;
    const w = was.current;
    const mark = markOf(walk.id, step.id);
    // A level's hints put the fund on the player's own boards, and save what was there as versions
    // first. Not for a step in the pit: there only the session and the results are put back, and the
    // fund the session was run with is left alone.
    if (free && where.screen !== 'arena') putStep(walk, k);
    const s = useStore.getState();
    // A step the player came back to holds what the later steps built: it goes back to how they found
    // it, not to the lesson's fund for the step, which has none of that.
    const fresh = !free && !again && mark !== null;
    useStore.setState({
      ...(free ? {} : fresh ? withMark(s, spaceOf(s), mark) : { drafts: w.drafts, setups: w.setups }),
      folds: w.folds,
      board: w.board,
      // A mark's tickets have ids of their own: nothing of the old board is selected on it.
      selected: (free ? mark : fresh) ? null : w.selected,
      optionsOpen: w.optionsOpen,
    });
    latched.current = [];
    goTo(where, walk);
    stage(step, where, ctx, free);
    try {
      step.enter?.(ctx());
    } catch {
      // As when the step began: it still works without its scene set.
    }
    was.current = useStore.getState();
    began.current = performance.now();
    missing.current = 0;
    shown.current = null;
    setLost(false);
    setNote(null);
    setStuck(false);
    const first = judge();
    arrive(step.kind === 'do' && first.length > 0 && first.every(Boolean));
  };

  // The ghost only does what the player could: each control it uses must be one the lock lets through.
  const guard: Guard = (el, how, at) => {
    // A tool that is free at every step is the ghost's to use as well. In a level's hints everything is.
    if (!step || free || isFree(el)) return;
    const c = ctx();
    // A press on the ticket that is selected already changes nothing: the ghost makes sure, a player need not.
    if (how === 'press' && c.s.selected !== null && el.getAttribute('data-id') === c.s.selected) return;
    const pass = passOf(step, c);
    const ok =
      how === 'menu'
        ? inside(el, pass.menu)
        : inside(el, pass.at) && (how !== 'drag' || inside(el, pass.drag));
    if (!ok)
      console.error(`[lesson lock] ${step.id}: the ghost uses "${at}" (${how}), which the step keeps locked`);
  };

  const play = (again: boolean) => {
    if (!step?.auto) return;
    goTo(where, walk);
    // The board's zoom is the player's at every step. A ticket cannot be carried to a place that is
    // off the board's edge, so on a board zoomed in past what fits, the ghost first presses the
    // button that fits the playbook to the board.
    const pane = find('.playbook .tree-pane');
    const crowded =
      pane !== null &&
      (useStore.getState().board?.zoom ?? 1) > 1 &&
      (pane.scrollWidth > pane.clientWidth + 1 || pane.scrollHeight > pane.clientHeight + 1);
    const fit: Auto[] =
      crowded && step.auto.some((a) => a.do === 'drag')
        ? [{ do: 'click', at: '.board-tools .zoom-pct' }]
        : [];
    const r = show([...fit, ...step.auto], ctx, guard);
    run.current = r;
    const end = () => {
      if (run.current !== r) return;
      run.current = null;
      showingNow.current = false;
      setShowing(false);
      // A step that was shown and is still not done a moment later can be started again.
      if (!judge().every(Boolean)) {
        window.setTimeout(() => {
          if (run.current === null && lastK.current === k && !marks().every(Boolean)) setStuck(true);
        }, STUCK_MS);
      }
    };
    r.done.then(end, (err: unknown) => {
      if (run.current !== r) return;
      // The board is not as the step expects, because something else was tried first. Put the step
      // back as it began and show it once more from there. (Not in a level's hints: the board is the
      // player's own bot, and it is only replaced when they ask.)
      if (again && !free) {
        restart();
        play(false);
        return;
      }
      setNote(
        free
          ? 'That cannot be shown on the bot you have here.'
          : err instanceof Missing
            ? 'The control for this step is not on screen. Go back a step, or start the lesson again.'
            : 'That did not go as planned. Go back a step, or start the lesson again.',
      );
      if (free) setStuck(true);
      end();
    });
  };
  const showMe = () => {
    if (!step?.auto || showing) return;
    showingNow.current = true;
    setShowing(true);
    setNote(null);
    setStuck(false);
    play(true);
  };
  useEffect(() => () => run.current?.stop(), []);

  const leave = () => {
    // "Hints off" switches hints off for the whole campaign. The level stays as it is.
    if (free) return switchHints(false);
    endWalk(false);
    // A tutorial lesson is picked up from the main menu. A tour was offered on its own screen: stay there.
    if (walk.kind === 'tutorial') toTutorial();
  };

  /** Go back or skip ahead to a step of this lesson, set up as the lesson has it there. */
  const jump = (j: number) => {
    if (j === k) return;
    // Like a lesson picked up from the menu, the step waits a moment before deciding whether it applies.
    pickedUp.current = j;
    // A level's hints only move the strip: the board stays the player's own.
    if (free) setStep(j);
    else resumeWalk(walk.id, j);
  };
  /** Put this lesson down where it is, and open another where it was left. */
  const switchTo = (id: string) => {
    if (id === walk.id) return;
    endWalk(over);
    openWalk(id);
  };
  const map = (className: string, label: ReactNode) => (
    <LessonMap walk={walk} k={k} className={className} onStep={jump} onLesson={switchTo}>
      {label}
    </LessonMap>
  );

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

  // The way back to a fund of the player's own that the hints replaced: one press, on the strip.
  const mine = free && kept && (
    <button
      type="button"
      className="btn btn-quiet coach-mine"
      title="Puts back the fund you had before the hints put theirs on the board: every bot, the trade types and the news desk."
      onClick={() => putMineBack(walk.levelId!)}
    >
      Put my {fundWord(walk.levelId ?? '')} back
    </button>
  );

  // The last of a level's hints is behind the player: the strip says so, and offers them again.
  if (over && free) {
    return (
      <section className="coach coach-over" data-free="" aria-label="Hints" ref={strip}>
        {map(
          'coach-id',
          <>
            <span className="coach-name">{walk.title}</span>
            <span className="coach-count">Hints read</span>
          </>,
        )}
        <div className="coach-step" role="status">
          <strong className="coach-title">Those are the hints for this level.</strong>
          <span className="coach-body">
            The bot on the board is yours to change, and every run counts for stars as usual. Hints stay on
            for the other levels.
          </span>
        </div>
        <div className="coach-side">
          <div className="coach-actions">
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => {
                rereadHints(walk.levelId!);
                go('workshop');
              }}
            >
              Read them again
            </button>
            <button type="button" className="btn btn-quiet coach-leave" onClick={leave}>
              Hints off
            </button>
            {/* Puts the strip away on this level only: "Show hints here" in its workshop brings it back. */}
            <button
              type="button"
              className="btn btn-primary coach-next"
              onClick={() => putAway(walk.levelId!)}
            >
              Done
            </button>
          </div>
          {mine}
        </div>
      </section>
    );
  }
  if (over) {
    const next = nextWalk(walk.id);
    return (
      <section className="coach coach-over" aria-label="Lesson" ref={strip}>
        {map(
          'coach-id',
          <>
            <span className="coach-name">{walk.title}</span>
            <span className="coach-count">Lesson complete</span>
          </>,
        )}
        <div className="coach-step" role="status">
          <ReadAloud className="coach-read" />
          <strong className="coach-title">That is the whole lesson.</strong>
          <span className="coach-body">
            {walk.levelId ? 'What you built is yours to keep on this level. ' : ''}
            {next
              ? `Next: ${next.title}.`
              : walk.kind === 'tutorial'
                ? 'That was the last lesson of the tutorial. The campaign is next.'
                : 'You can play it again from Tutorial, on the main menu.'}
          </span>
        </div>
        <div className="coach-actions">
          <button type="button" className="btn btn-quiet" onClick={() => beginWalk(walk.id)}>
            Play it again
          </button>
          {walk.kind === 'tutorial' && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                endWalk(true);
                toTutorial();
              }}
            >
              Back to the tutorial
            </button>
          )}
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
  // In hints a scene is a step on the strip, over a workshop that is open already: its button is Next.
  const nextWord =
    free && step.kind === 'scene' ? 'Next' : (step.next ?? (k === total - 1 ? 'Finish' : 'Next'));
  const controls = (
    <div className="coach-actions">
      {k > 0 && (
        <button type="button" className="btn btn-quiet coach-prev" onClick={() => setStep(k - 1)}>
          Back
        </button>
      )}
      {step.kind === 'do' && step.auto && !done && (
        <button type="button" className="btn coach-show" onClick={showMe} disabled={showing || opening}>
          {showing ? 'Showing' : 'Show me'}
        </button>
      )}
      <button
        type="button"
        className="btn btn-primary coach-next"
        disabled={!free && (!mayGoOn || showing || opening)}
        onClick={() => setStep(k + 1)}
      >
        {nextWord}
      </button>
      <button type="button" className="btn btn-quiet coach-leave" onClick={leave}>
        {free ? 'Hints off' : 'Leave lesson'}
      </button>
    </div>
  );

  if (step.kind === 'scene' && !free) {
    return createPortal(
      <div
        className="coach-scene"
        role="dialog"
        aria-modal="true"
        aria-labelledby="coach-title"
        data-step={step.id}
        data-kind={step.kind}
      >
        <div className="coach-scene-demo">
          <Demo />
        </div>
        <div className="coach-scene-card">
          {map(
            'coach-count',
            <>
              {walk.title}, {free ? 'hint' : 'step'} {k + 1} of {total}
            </>,
          )}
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

  /** A hint about the pit, read before a session of this level has run: there is nothing to ring yet. */
  const noPit = free && pending && where.screen === 'arena' && !hasRun;
  /** In a level's hints, what "Start this step again" does to a board that is the player's own. */
  const word = fundWord(walk.levelId ?? '');
  const startAgain = !free
    ? again
      ? 'Puts the board back as it was when you came back to this step.'
      : 'Puts the board back as this step began.'
    : where.screen === 'arena'
      ? 'Puts the session and the results back as this step begins. Your fund is not touched.'
      : `Puts the ${word} the hints have built by this step on the board. The ${word} you had before the hints is kept: “Put my ${word} back” brings it back.`;
  const wandered = offTrack || ((astray || (lost && !noPit)) && pending && !showing);
  /**
   * In a lesson, a step that asks for something and has had the fund changed under it: by a slip, or
   * on the way to doing it. Either way the step can be put back as it began. Not once it is done and
   * moving on; a step found done on the way back keeps the offer while it is open.
   */
  const undoable = !free && step.kind === 'do' && touched && (!done || (again && arrivedDone));
  const ringed = ring !== null && pending && !showing && !offTrack && !astray;
  const shutWords = !shut
    ? ''
    : shut.why === 'showing'
      ? 'This step is being shown. Watch, then carry on.'
      : shut.why === 'look'
        ? `Nothing to press here. Read the step, then press ${nextWord}.`
        : shut.why === 'done'
          ? stale
            ? `This step is already done. Press ${nextWord}.`
            : 'Done. The next step is on its way.'
          : shut.why === 'place'
            ? 'This step does not put it there. Carry it to the place the step names, and let go when the slot lights up.'
            : mayGoOn
              ? `Not part of this step. Use what the step names, or press ${nextWord}.`
              : ringed
                ? 'Not part of this step. Use the control with the gold ring.'
                : 'Not part of this step. Press Show me to see it done.';
  return (
    <section
      className="coach"
      data-done={(step.kind === 'do' && done) || undefined}
      data-shut={shut?.why}
      data-step={step.id}
      data-kind={step.kind}
      data-free={free ? '' : undefined}
      aria-label={free ? 'Hints' : 'Lesson'}
      ref={strip}
    >
      {map(
        'coach-id',
        <>
          <span className="coach-name">{walk.title}</span>
          <span className="coach-count">
            {free ? 'Hint' : 'Step'} <span className="num">{k + 1}</span> of {total}
          </span>
        </>,
      )}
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
            {offTrack
              ? 'This step is on another screen.'
              : astray
                ? 'This step is on another tab of your fund.'
                : free && where.screen !== 'arena'
                  ? 'Your board does not have what this step points at.'
                  : 'The control for this step is not on screen.'}{' '}
            {offTrack || astray ? (
              <button
                type="button"
                className="btn coach-back"
                onClick={() => {
                  missing.current = 0;
                  setLost(false);
                  goTo(where, walk);
                }}
              >
                {offTrack ? 'Take me back' : 'Take me to it'}
              </button>
            ) : (
              <button type="button" className="btn coach-back" title={startAgain} onClick={restart}>
                Start this step again
              </button>
            )}
          </span>
        )}
        {stuck && pending && !wandered && !showing && (
          <span className="coach-note">
            Still not done?{' '}
            <button type="button" className="btn coach-back" title={startAgain} onClick={restart}>
              Start this step again
            </button>
          </span>
        )}
        {/* Anything changed on the board in a lesson's step can be taken back, however it went wrong. */}
        {undoable && !stuck && !wandered && !showing && (
          <span className="coach-note">
            Not what you meant?{' '}
            <button type="button" className="btn coach-back coach-undo" title={startAgain} onClick={restart}>
              Start this step again
            </button>
          </span>
        )}
        {noPit && <span className="coach-note">This step is in the pit. Run a session to see it.</span>}
        {note && <span className="coach-note">{note}</span>}
      </div>
      {free ? (
        <div className="coach-side">
          {controls}
          {mine}
        </div>
      ) : (
        controls
      )}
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
      {ring && ringed && (
        <Ring
          at={ring.at}
          tag={ring.tag}
          nudge={shut?.why === 'step' || shut?.why === 'place' ? shut.n : 0}
        />
      )}
      {shut && (
        <ShutNote
          shut={shut}
          words={shutWords}
          under={strip.current?.getBoundingClientRect().bottom ?? 160}
        />
      )}
    </section>
  );
}

/** The lesson in progress, or the hints of the level that is open, in its place under the top bar. */
export function Coach() {
  const walk = useStore((s) => s.walk);
  const hints = useHints();
  const def = walk ? WALK_BY_ID.get(walk.id) : hints?.walk;
  if (!def) return null;
  return (
    <div className="coach-slot">
      <CoachFor walk={def} k={walk ? walk.step : (hints?.step ?? 0)} key={def.id} />
    </div>
  );
}
