/**
 * The tours. The first-visit one: two scenes set the stakes over a live miniature
 * of the battle lanes; then a spotlight walks the real workshop: the playbook,
 * the parts, the stars, the analyst, Run session and Live. The second opens with
 * chapter 2 and walks the fund bar, the news desk, trade types and the new parts.
 *
 * Each spotlight step moves a camera: the whole app zooms in on the part being
 * explained and the spotlight closes around it. A ghost cursor then plays the
 * move on the real controls, puts back whatever it changed, and leaves a ping on
 * the control to use. A narrator reads each step in a line; the caption is its
 * transcript. Captions slide in the direction you are moving. Skip sits in the
 * bottom-right the whole way. Esc skips; the arrow keys and Enter move; clicking
 * the spotlit part moves on too.
 */
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../store.ts';
import { Explain } from '../ui/Explain.tsx';
import { Ping } from '../ui/Ping.tsx';
import { say, stopVoice } from '../voice/narrator.ts';
import { VoiceToggle } from '../voice/VoiceToggle.tsx';
import { Demo } from './Demo.tsx';
import { hasDemo, tourDemo } from './demos.ts';
import { type GhostRun, runGhost } from './ghost.ts';
import { type Step, TOURS } from './steps.ts';

const GAP = 14;
const TIP_W = 340;
/** How far the camera may zoom in on a small target. */
const ZOOM_MAX = 1.6;
/** Outgoing captions stay this long to slide away. */
const SLIDE_MS = 280;
/** The walkthrough waits for the camera to arrive. */
const DEMO_AFTER_MS = 680;

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The app is drawn at `translate(x, y) scale(z)` from its top-left corner. */
interface Camera {
  z: number;
  x: number;
  y: number;
}

interface Spot {
  /** What the spotlight lights. */
  hole: Box;
  /** The step's own target: the caption stands beside it. */
  anchor: Box;
  ping: Box | null;
}

const STILL: Camera = { z: 1, x: 0, y: 0 };
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));

/** Where an element sits with the camera at rest, measured even while a move is in flight. */
function restBox(el: Element, app: HTMLElement): Box {
  const a = app.getBoundingClientRect();
  const z = a.width / app.offsetWidth || 1;
  const r = el.getBoundingClientRect();
  return {
    left: (r.left - a.left) / z,
    top: (r.top - a.top) / z,
    width: r.width / z,
    height: r.height / z,
  };
}

/** Zoom until the target fills about half the screen, pulling it toward the middle. */
function cameraFor(b: Box): Camera {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const z = clamp(Math.min((vw * 0.5) / b.width, (vh * 0.5) / b.height), 1, ZOOM_MAX);
  if (z < 1.04) return STILL;
  const cx = b.left + b.width / 2;
  const cy = b.top + b.height / 2;
  // On a phone the caption owns the bottom of the screen: keep the target above it.
  const wantY = vw < 700 ? Math.min(cy, vh * 0.3) : cy + (vh / 2 - cy) * 0.35;
  const wantX = cx + (vw / 2 - cx) * 0.35;
  // Never pan past the app's own edge.
  return {
    z,
    x: clamp(wantX - cx * z, vw * (1 - z), 0),
    y: clamp(wantY - cy * z, vh * (1 - z), 0),
  };
}

const through = (b: Box, c: Camera): Box => ({
  left: c.x + b.left * c.z,
  top: c.y + b.top * c.z,
  width: b.width * c.z,
  height: b.height * c.z,
});

const union = (a: Box, b: Box): Box => {
  const left = Math.min(a.left, b.left);
  const top = Math.min(a.top, b.top);
  return {
    left,
    top,
    width: Math.max(a.left + a.width, b.left + b.width) - left,
    height: Math.max(a.top + a.height, b.top + b.height) - top,
  };
};

/**
 * Moves the camera to the step's target and reports where the spotlight and ping land.
 * @param wide light the step's stage as well: its walkthrough is playing there
 */
function useSpot(step: Step, wide: boolean): Spot | null {
  const [spot, setSpot] = useState<Spot | null>(null);
  /** Looks again for a target that is not on the page yet: a panel that is still opening. */
  const [look, setLook] = useState(0);
  useLayoutEffect(() => {
    const app = document.querySelector<HTMLElement>('.app');
    const el = step.target ? document.querySelector(step.target) : null;
    if (!app || !el) {
      if (app) app.style.transform = '';
      setSpot(null);
      if (!app || !step.target || look >= 6) return;
      const again = window.setTimeout(() => setLook((n) => n + 1), 80);
      return () => window.clearTimeout(again);
    }
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const stage = wide && step.stage ? document.querySelector(step.stage) : null;
    const place = () => {
      const box = restBox(el, app);
      const lit = stage ? union(box, restBox(stage, app)) : box;
      const cam = still ? STILL : cameraFor(lit);
      app.style.transform = cam.z === 1 ? '' : `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})`;
      const mark = step.ping ? document.querySelector(step.ping) : null;
      setSpot({
        hole: through(lit, cam),
        anchor: through(box, cam),
        ping: mark ? through(restBox(mark, app), cam) : null,
      });
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    window.addEventListener('resize', place);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [step, wide, look]);
  // A new step starts its own search.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset when the step changes
  useEffect(() => setLook(0), [step]);
  // Leaving the tutorial puts the camera back.
  useEffect(
    () => () => {
      const app = document.querySelector<HTMLElement>('.app');
      if (app) app.style.transform = '';
    },
    [],
  );
  return spot;
}

/** Beside the target when there is room, else below or above it; inside it when it fills the screen. */
function tipPosition(r: Box | null): CSSProperties {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = Math.min(TIP_W, vw - 2 * GAP);
  const clampTop = (t: number) => clamp(t, GAP, vh - 260);
  if (vw < 700) return { left: GAP, right: GAP, bottom: 76 };
  // The target is missing from this screen: the caption stands alone.
  if (!r) return { left: (vw - w) / 2, top: vh * 0.3, width: w };
  const right = r.left + r.width;
  const bottom = r.top + r.height;
  if (r.width > vw * 0.4 && r.height > vh * 0.45) {
    return { left: right - w - 24, top: clampTop(r.top + 24), width: w };
  }
  if (right + GAP + w < vw) return { left: right + GAP, top: clampTop(r.top), width: w };
  if (r.left - GAP - w > 0) return { left: r.left - GAP - w, top: clampTop(r.top), width: w };
  const left = clamp(r.left, GAP, vw - w - GAP);
  if (bottom + GAP + 240 < vh) return { left, top: bottom + GAP, width: w };
  return { left, bottom: vh - r.top + GAP, width: w };
}

interface Leaving {
  k: number;
  dir: number;
  style?: CSSProperties;
}

export function Tutorial({ onFirstGesture }: { onFirstGesture: () => void }) {
  const close = useStore((s) => s.closeTutorial);
  const go = useStore((s) => s.go);
  const tourFrom = useStore((s) => s.tourFrom);
  const tour = useStore((s) => s.tour);
  const setDeskOpen = useStore((s) => s.setDeskOpen);
  const STEPS = TOURS[tour];
  const [at, setAt] = useState({ k: 0, dir: 1 });
  const [gone, setGone] = useState<Leaving | null>(null);
  /** The walkthrough is playing. */
  const [demoing, setDemoing] = useState(false);
  /** Replays asked for on this step. */
  const [replays, setReplays] = useState(0);
  const dialog = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  const k = at.k;
  const step = STEPS[k]!;
  const spot = useSpot(step, demoing);
  const last = k === STEPS.length - 1;
  const scene = !step.target;
  const tipStyle = scene ? undefined : tipPosition(spot?.anchor ?? null);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  // The narrator opens the step, and again on a replay; the walkthrough cues the rest
  // as it plays. Leaving the tutorial cuts it off.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a replay says the step again
  useEffect(() => {
    say([STEPS[k]!.id], true);
  }, [k, replays]);
  useEffect(() => stopVoice, []);

  // The walkthrough: the ghost plays the step once the camera has arrived, then puts
  // back whatever it changed. With reduced motion it plays only when asked for.
  useEffect(() => {
    const id = STEPS[k]!.id;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!hasDemo(id) || (still && replays === 0)) return;
    let run: GhostRun | null = null;
    const wait = window.setTimeout(() => {
      const demo = tourDemo(id);
      if (!demo) return;
      setDemoing(true);
      const mine = runGhost(demo.run, demo.restore);
      run = mine;
      void mine.done.then(() => {
        if (run === mine) setDemoing(false);
      });
    }, DEMO_AFTER_MS);
    return () => {
      window.clearTimeout(wait);
      const was = run;
      run = null;
      was?.stop();
      setDemoing(false);
    };
  }, [k, replays, STEPS]);

  const move = (to: number) => {
    if (to === k || to < 0 || to >= STEPS.length) return;
    const dir = to > k ? 1 : -1;
    // The workshop shows what the next step points at, in the same breath as the step changes.
    const view = STEPS[to]!.view;
    if (view) setDeskOpen(view === 'desk');
    setGone({ k, dir, style: tipStyle });
    setAt({ k: to, dir });
    setReplays(0);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setGone(null), SLIDE_MS);
  };
  const finish = () => {
    close();
    // The basics end where the first lesson starts. The wire tour ends where it began: on the level.
    if (tour === 'basics') go('academy');
  };
  const next = () => {
    onFirstGesture();
    if (last) finish();
    else move(k + 1);
  };
  const back = () => move(k - 1);
  /** Leaving early goes back to where the tour was opened from. */
  const skip = () => {
    onFirstGesture();
    close();
    go(tourFrom);
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: handlers read the current step
  useEffect(() => {
    // Focus sits on the dialog, so the keys below work without a ring on any button.
    dialog.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      // A focused button handles its own Enter.
      if (e.key === 'Enter' && (e.target as HTMLElement).closest('button')) return;
      // An open word card takes Esc for itself.
      if (e.key === 'Escape' && document.querySelector('.tip-card')) return;
      if (e.key === 'Escape') skip();
      else if (e.key === 'ArrowRight' || e.key === 'Enter') next();
      else if (e.key === 'ArrowLeft') back();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [k]);

  /** One caption: the step in view, or the one sliding away. */
  const panel = (j: number, dir: number, out: boolean, style?: CSSProperties) => {
    const st = STEPS[j]!;
    const isScene = !st.target;
    // The bar grows from where the last step left it.
    const from = out ? j : j - dir;
    return (
      <div
        key={`${out ? 'out' : 'in'}-${j}`}
        className={`tour-slot ${isScene ? 'scene' : 'tip'}`}
        style={style}
        aria-hidden={out || undefined}
        inert={out || undefined}
      >
        <div
          className={`tour-panel${isScene ? '' : ' tour-tip'}`}
          data-out={out || undefined}
          style={{ '--dir': dir } as CSSProperties}
        >
          <div className="tour-steps">
            <div
              className="tour-bar"
              role="progressbar"
              aria-label="Tutorial progress"
              aria-valuemin={1}
              aria-valuemax={STEPS.length}
              aria-valuenow={j + 1}
            >
              <span
                style={
                  {
                    '--from': `${((from + 1) / STEPS.length) * 100}%`,
                    '--to': `${((j + 1) / STEPS.length) * 100}%`,
                  } as CSSProperties
                }
              />
            </div>
            <span className="tour-count num">
              {j + 1} / {STEPS.length}
            </span>
          </div>
          <h2 id={out ? undefined : 'tour-title'} className="tour-title">
            {st.title}
          </h2>
          <p className="tour-body" id={out ? undefined : 'tour-body'}>
            <Explain>{st.body}</Explain>
          </p>
          <div className="tour-actions">
            {j > 0 && (
              <button type="button" className="btn btn-quiet" onClick={back}>
                Back
              </button>
            )}
            {!out && hasDemo(st.id) && (
              <button
                type="button"
                className="btn btn-quiet tour-replay"
                disabled={demoing}
                onClick={() => setReplays((n) => n + 1)}
              >
                {demoing ? 'Playing' : 'Replay'}
              </button>
            )}
            <button type="button" className={`btn btn-primary${isScene ? ' btn-big' : ''}`} onClick={next}>
              {st.next ?? 'Next'}
            </button>
          </div>
        </div>
      </div>
    );
  };

  const sceneLeaving = !scene && !!gone && !STEPS[gone.k]!.target;
  const hole = spot?.hole;

  return createPortal(
    <div
      className="tour"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tour-title"
      aria-describedby="tour-body"
      tabIndex={-1}
      ref={dialog}
    >
      {/* The spotlight: one box whose shadow darkens everything else. Between spotlights it opens to the whole screen. */}
      <button
        type="button"
        className="tour-hole"
        data-on={hole ? true : undefined}
        tabIndex={-1}
        aria-label="Continue"
        onClick={next}
        style={
          hole
            ? { top: hole.top - 6, left: hole.left - 6, width: hole.width + 12, height: hole.height + 12 }
            : { top: -12, left: -12, width: 'calc(100vw + 24px)', height: 'calc(100vh + 24px)' }
        }
      />
      {(scene || sceneLeaving) && (
        <div className="tour-scene" data-out={sceneLeaving || undefined}>
          <Demo />
        </div>
      )}
      {spot?.ping && !demoing && (
        <Ping
          key={k}
          className="tour-ping"
          label={step.pingLabel}
          side={spot.ping.top < 48 ? 'below' : 'above'}
          style={spot.ping}
        />
      )}
      {gone && panel(gone.k, gone.dir, true, gone.style)}
      {panel(k, at.dir, false, tipStyle)}
      <div className="tour-corner">
        <VoiceToggle />
        <button type="button" className="tour-skip" onClick={skip}>
          {tour === 'basics' ? 'Skip tutorial' : 'Skip the tour'}
        </button>
      </div>
    </div>,
    document.body,
  );
}
