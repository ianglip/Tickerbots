/**
 * The pit behind the main menu: the real pit's own panels, playing real sessions one after another.
 *
 * Each session is a practice day of a campaign level with the bot that level's lesson ends with
 * (ui/pitShow.ts picks them), worked out in the simulation worker and played here at 180 times real
 * time with no holds. At the end of each session the final standings stay up for a few seconds; the next
 * session is worked out while this one plays, so one follows the other with no gap.
 *
 * It is a picture, not a screen: nothing in it can be pointed at, pressed or reached with the keys.
 * The clock runs on animation frames and hands React a new moment at most 30 times a second, so the
 * menu in front never waits on it. Frames stop while the tab is hidden. With reduced motion, or the
 * "Still" setting, it shows one moment of one session and asks the worker for nothing more.
 */
import { LEVEL_BY_ID, levelName, type Market } from '@tb/content';
import { type CSSProperties, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { TracePane } from '../arena/Arena.tsx';
import { Chart, clock, coinOfRun, Floor, Ladder, runSeries, Standings, Tape } from '../arena/panels.tsx';
import { labWorker } from '../sim/client.ts';
import type { RunView } from '../sim/types.ts';
import { useStore } from '../store.ts';
import { signedDollars } from './format.ts';
import { type Pit, playlist, SHOW_SPEED, stage, stillShow } from './pitShow.ts';
import '../styles/backdrop.css';

/** A tick is five seconds of the session. */
const TICKS_PER_MS = SHOW_SPEED / 5_000;
/** React is handed a new moment no more often than this. */
const COMMIT_MS = 1000 / 30;
/** How long the final standings stay up before the next session starts. */
const RESULTS_MS = 4_000;
/** A frame that comes late moves the session on by no more than this. */
const MAX_FRAME_MS = 100;
/** How far into its session the still picture is taken. */
const STILL_AT = 0.62;
/** The board is laid out at least this wide and this tall, then scaled down to the room there is. */
const BOARD_W = 1040;
const BOARD_H = 1100;
const MIN_SCALE = 0.55;

interface Scene {
  run: RunView;
  tick: number;
  /** The session is over: the final standings are up. */
  over: boolean;
  /** Counts the sessions played, so each gets fresh panels. */
  n: number;
}

interface Fit {
  w: number;
  h: number;
  scale: number;
}

const pit: Pit = (levelId, fund, variant, guests, focus) =>
  labWorker().pit(levelId, fund, variant, guests, focus);

/** The session to show and the moment it has reached. Null until the first one is ready. */
function useShow(hold: boolean, on: boolean, market: Market): Scene | null {
  const [scene, setScene] = useState<Scene | null>(null);
  useEffect(() => {
    if (!on) return;
    let gone = false;
    const isGone = () => gone;
    if (hold) {
      stage(stillShow(market), pit, isGone).then(
        (run) => {
          if (run && !gone) {
            setScene({ run, tick: Math.floor((run.ticks - 1) * STILL_AT), over: false, n: 0 });
          }
        },
        () => {},
      );
      return () => {
        gone = true;
      };
    }

    // Every visit to the menu plays the levels in another order: the clock picks it.
    const next = playlist(Date.now() >>> 0, market);
    let cur: RunView | null = null;
    // The session after this one, worked out ahead of time.
    let ready: RunView | null = null;
    let asking = false;
    const ask = () => {
      if (asking || ready || gone) return;
      asking = true;
      stage(next(), pit, isGone).then(
        (run) => {
          asking = false;
          ready = run;
        },
        () => {
          asking = false;
        },
      );
    };

    let n = 0;
    let tick = 0;
    let part = 0;
    let rested = 0;
    let last: number | null = null;
    let shown = { tick: -1, over: false, at: 0 };
    let raf = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = last === null ? 0 : Math.min(MAX_FRAME_MS, now - last);
      last = now;
      if (!cur || rested >= RESULTS_MS) {
        if (ready) {
          cur = ready;
          ready = null;
          n += 1;
          tick = 0;
          part = 0;
          rested = 0;
          shown = { tick: -1, over: false, at: 0 };
        }
        ask();
        if (!cur) return;
      }
      const end = cur.ticks - 1;
      if (tick < end) {
        part += dt * TICKS_PER_MS;
        const step = Math.floor(part);
        part -= step;
        tick = Math.min(end, tick + step);
      } else rested += dt;
      const over = tick >= end;
      if ((tick !== shown.tick || over !== shown.over) && now - shown.at >= COMMIT_MS - 2) {
        shown = { tick, over, at: now };
        setScene({ run: cur, tick, over, n });
      }
    };
    const wake = () => {
      cancelAnimationFrame(raf);
      last = null;
      if (!document.hidden) raf = requestAnimationFrame(frame);
    };
    ask();
    wake();
    document.addEventListener('visibilitychange', wake);
    return () => {
      gone = true;
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [hold, on, market]);
  return scene;
}

/** The room the picture has, and the scale the board is drawn at to fill it. */
function useFit(box: RefObject<HTMLDivElement | null>): Fit | null {
  const [fit, setFit] = useState<Fit | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w === 0 || h === 0) {
        setFit(null);
        return;
      }
      const scale = Math.min(1, Math.max(MIN_SCALE, Math.min(w / BOARD_W, h / BOARD_H)));
      const next = { w: Math.round(w / scale), h: Math.round(h / scale), scale };
      setFit((was) => (was && was.w === next.w && was.h === next.h && was.scale === next.scale ? was : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [box]);
  return fit;
}

function Crown() {
  return (
    <svg className="lane-crown" viewBox="0 0 14 10" aria-hidden="true">
      <path d="M1 9h12L12 2.5 9 5.5 7 1 5 5.5 2 2.5z" />
    </svg>
  );
}

/** The end of the session: every fund's final P&L, best first, with the winner marked. */
function Final({ run, title }: { run: RunView; title: string }) {
  const s = runSeries(run);
  const t = s.ticks - 1;
  const rows = [...s.funds].sort((a, b) => (b.pnl[t] ?? 0) - (a.pnl[t] ?? 0) || a.fund - b.fund);
  return (
    <div className="bd-final">
      <div className="bd-final-card">
        <p className="bd-final-kicker">{coinOfRun(run) ? 'End of the session' : 'Closing bell'}</p>
        <p className="bd-final-title">Final standings</p>
        <ol className="bd-final-rows">
          {rows.map((f, k) => {
            const v = f.pnl[t] ?? 0;
            return (
              <li
                key={f.fund}
                className={k === 0 ? 'bd-final-row win' : 'bd-final-row'}
                style={{ '--jacket': f.jacket } as CSSProperties}
              >
                <span className="bd-final-rank num">{k + 1}</span>
                <span className="bd-final-badge">{f.badge}</span>
                <span className="bd-final-name">{f.name}</span>
                {k === 0 && (
                  <span className="bd-final-won">
                    <Crown />
                    Winner
                  </span>
                )}
                <span className={`bd-final-pnl num${v < -0.5 ? ' down' : v > 0.5 ? ' up' : ''}`}>
                  {signedDollars(v)}
                </span>
              </li>
            );
          })}
        </ol>
        <p className="bd-final-note">
          {title}. {run.symbol} practice day.
        </p>
      </div>
    </div>
  );
}

const noSeek = () => {};

function Board({ scene, fit }: { scene: Scene; fit: Fit }) {
  const { run, tick, over } = scene;
  const level = LEVEL_BY_ID.get(run.levelId);
  const title = level ? `${levelName(level)}: ${level.title}` : run.symbol;
  const end = Math.max(1, run.ticks - 1);
  return (
    <div className="bd-frame" style={{ width: fit.w, height: fit.h, transform: `scale(${fit.scale})` }}>
      <div className="bd-bar">
        <span className="bd-title">{title}</span>
        <span className="bd-day">{run.symbol} practice day</span>
        <span className="bd-clock num">
          {clock(tick)}
          <span className="bd-clock-of"> / {clock(end)}</span>
        </span>
        <span className="bd-speed num">{SHOW_SPEED}×</span>
        <span className="bd-progress" style={{ transform: `scaleX(${tick / end})` }} />
      </div>
      <div className="bd-stage board" data-over={over || undefined}>
        <Floor run={run} tick={tick} />
        <Chart run={run} tick={tick} onSeek={noSeek} />
        <Ladder run={run} tick={tick} />
        <Tape run={run} tick={tick} />
        <TracePane run={run} tick={tick} />
        <Standings run={run} tick={tick} />
      </div>
      {over && <Final run={run} title={title} />}
    </div>
  );
}

export function Backdrop({ still }: { still: boolean }) {
  const [calm] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const hold = still || calm;
  const box = useRef<HTMLDivElement>(null);
  const fit = useFit(box);
  // The pit plays the campaign the game is on. Too small a window hides the picture (backdrop.css):
  // then nothing is played either.
  const market = useStore((s) => s.prefs.campaign);
  const scene = useShow(hold, fit !== null, market);
  return (
    <div className="backdrop" ref={box} aria-hidden="true" inert data-mode={hold ? 'still' : 'moving'}>
      {scene && fit && <Board key={scene.n} scene={scene} fit={fit} />}
    </div>
  );
}
