/**
 * The Academy: the library of labs. Its front page lists them by chapter (Hub.tsx),
 * and a lab opens here.
 *
 * A lab gives you a ready-made bot with one or two knobs, re-tests it on hidden
 * days every time you move one, and plots each experiment so you find the curve
 * yourself. The track on the left lists the labs by chapter. The explanation opens
 * in layers: a first look, the mechanism once you have tried enough settings, and
 * the technical layer once you pass the understanding run.
 *
 * A bar pinned above the lesson tracks its stages (predict, experiment, pass), a
 * coach line says the next move, and a ping marks the control for it. Before your
 * first move a ghost cursor works each knob once and puts it back. The speaker at
 * the start of the coach line reads its short version aloud, when asked.
 *
 * The labs of the last chapter test a whole fund. Their knobs may turn the news
 * desk or a trade type, so under the knobs a card says in plain words what the
 * fund is, and marks what the knobs set.
 */
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import { type Ghost, type GhostRun, runGhost } from '../guide/ghost.ts';
import { labWorker, simFailure } from '../sim/client.ts';
import type { DayStats, Profile } from '../sim/types.ts';
import { type LessonProgress, useStore } from '../store.ts';
import { DayBars } from '../ui/charts.tsx';
import { Explain } from '../ui/Explain.tsx';
import { Ping } from '../ui/Ping.tsx';
import { InfoDot } from '../ui/Tip.tsx';
import { offer, stopVoice } from '../voice/narrator.ts';
import { ReadAloud, useVoice } from '../voice/ReadAloud.tsx';
import { FundCard } from './FundCard.tsx';
import { Hub } from './Hub.tsx';
import { CHAPTERS, LESSONS } from './lessons.ts';
import { betterWay, formatMetric, METRICS, type MetricId, measure, meets } from './metrics.ts';
import { type Focus, leastTried, lessonState, type Stage } from './progress.ts';
import { LAB_DAYS, LAB_FIRST, type Lesson, type LessonParam, subject } from './types.ts';

const NONE: LessonProgress = { tried: [], passed: false };
/** The browser's slider thumb, near enough, for placing the ping on it. */
const THUMB = 16;
/** Pings step aside this long after the last touch of a knob. */
const QUIET_MS = 6_000;
/** The walkthrough waits this long after the first result before it takes the knob. */
const DEMO_AFTER_MS = 900;

type Values = Record<string, number>;
type Measured = Record<MetricId, number>;

interface Experiment {
  key: string;
  values: Values;
  metrics: Measured;
  /** Tried by the walkthrough, not by you: shown while it plays, then forgotten. */
  demo?: boolean;
}

const keyOf = (lesson: Lesson, v: Values) => lesson.params.map((p) => `${p.id}=${v[p.id]}`).join('&');

/** A metric's name in this lab: its own word for it, or the usual one. */
const labelOf = (lesson: Lesson, id: MetricId) => lesson.labels?.[id] ?? METRICS[id].label;

function paramText(p: LessonParam, v: number): string {
  const name = p.names?.[v];
  if (name) return name;
  const n = Number.isInteger(p.step)
    ? String(v)
    : v.toFixed(Math.min(2, String(p.step).split('.')[1]?.length ?? 1));
  return p.unit === '¢' || p.unit === '%' || p.unit === '×' ? `${n}${p.unit}` : `${n} ${p.unit}`;
}

/** A knob whose settings are words too long for the big figures a number gets. */
function longNames(p: LessonParam): boolean {
  return Object.values(p.names ?? {}).some((name) => name.length > 8);
}

/** The nearest value the slider can actually take. */
function snap(p: LessonParam, raw: number): number {
  const v = p.min + Math.round((raw - p.min) / p.step) * p.step;
  return Number(Math.min(p.max, Math.max(p.min, v)).toFixed(6));
}

/** Where the slider's thumb is on screen right now. */
function thumbOf(input: HTMLInputElement, p: LessonParam) {
  const r = input.getBoundingClientRect();
  const pct = (Number(input.value) - p.min) / (p.max - p.min || 1);
  return { x: r.left + pct * r.width + (0.5 - pct) * THUMB, y: r.top + r.height / 2 };
}

/** The stage of the bar a focus belongs to. */
function stageOf(focus: Focus): Stage['id'] | null {
  return focus === 'predict' ? 'predict' : focus === 'knob' ? 'explore' : focus === 'goal' ? 'pass' : null;
}

/* ── The track ─────────────────────────────────────────────── */

function Track({ current }: { current: string }) {
  const academy = useStore((s) => s.academy) ?? {};
  const openLesson = useStore((s) => s.openLesson);
  const closeLesson = useStore((s) => s.closeLesson);
  const done = LESSONS.filter((l) => academy[l.id]?.passed).length;
  return (
    <nav className="ac-track" aria-label="Labs">
      <button type="button" className="btn btn-quiet ac-back" onClick={closeLesson}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M9.5 3.5 5 8l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
        All labs
      </button>
      <div className="ac-track-head">
        <h2>Labs</h2>
        <p className="ac-progress">
          <span className="num">{done}</span> of {LESSONS.length} passed
        </p>
      </div>
      {CHAPTERS.map((c) => (
        <section key={c.n} className="ac-chapter" aria-label={`Chapter ${c.n}: ${c.title}`}>
          <h3>
            <span className="ac-ch-n num">{c.n}</span>
            {c.title}
          </h3>
          <ol className="ac-lessons">
            {LESSONS.map((l, k) => {
              if (l.chapter !== c.n) return null;
              const prog = academy[l.id];
              const passed = prog?.passed ?? false;
              const pct = prog ? lessonState(l, prog, 0, true).percent : 0;
              const started = !passed && pct > 0;
              return (
                <li key={l.id}>
                  <button
                    type="button"
                    className="ac-lesson"
                    data-current={l.id === current || undefined}
                    data-state={passed ? 'passed' : 'open'}
                    aria-current={l.id === current ? 'page' : undefined}
                    onClick={() => openLesson(l.id)}
                  >
                    <span className="ac-mark" aria-hidden="true">
                      {passed ? '✓' : k + 1}
                    </span>
                    <span className="ac-lesson-title">{l.title}</span>
                    {started && (
                      <span className="ac-mini" aria-hidden="true">
                        <i style={{ width: `${pct}%` }} />
                      </span>
                    )}
                    <span className="sr-only">{passed ? ', passed' : started ? `, ${pct}% done` : ''}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </nav>
  );
}

/* ── The experiment plot: each run is a dot ─────────────────── */

function ExperimentPlot({
  lesson,
  history,
  current,
}: {
  lesson: Lesson;
  history: Experiment[];
  current: string;
}) {
  const p = lesson.params[0]!;
  const metric = lesson.metrics[0]!;
  const goal = lesson.goals.find((g) => g.metric === metric);
  const ys = [...history.map((h) => h.metrics[metric]), ...(goal ? [goal.value] : []), 0];
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const span = hi - lo || 1;
  const W = 320;
  const H = 150;
  const pad = { l: 8, r: 8, t: 10, b: 22 };
  const x = (v: number) => pad.l + ((W - pad.l - pad.r) * (v - p.min)) / (p.max - p.min || 1);
  const y = (v: number) => pad.t + ((H - pad.t - pad.b) * (hi - v)) / span;
  return (
    <figure className="ac-plot">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${labelOf(lesson, metric)} for each ${p.label.toLowerCase()} you tried`}
      >
        <line className="ac-axis" x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} />
        {goal && (
          <line className="ac-goal-line" x1={pad.l} x2={W - pad.r} y1={y(goal.value)} y2={y(goal.value)} />
        )}
        {history.map((h) => {
          const v = h.metrics[metric];
          const ok = !goal || meets(goal.op, v, goal.value);
          return (
            <circle
              key={h.key}
              cx={x(h.values[p.id]!)}
              cy={y(v)}
              r={h.key === current ? 5 : 3.5}
              className={`ac-dot${h.key === current ? ' now' : ''}${ok ? ' ok' : ''}`}
            />
          );
        })}
        <text className="ac-tick" x={pad.l} y={H - 6}>
          {paramText(p, p.min)}
        </text>
        <text className="ac-tick" x={W - pad.r} y={H - 6} textAnchor="end">
          {paramText(p, p.max)}
        </text>
      </svg>
      <figcaption>
        {labelOf(lesson, metric)} for every {p.label.toLowerCase()} you tried
        {goal ? '; the dashed line is the goal' : ''}.
      </figcaption>
    </figure>
  );
}

/* ── The lab ───────────────────────────────────────────────── */

function Lab({ lesson, index, dir }: { lesson: Lesson; index: number; dir: number }) {
  const prog = useStore((s) => s.academy?.[lesson.id]) ?? NONE;
  const record = useStore((s) => s.recordExperiment);
  const setPrediction = useStore((s) => s.setPrediction);
  const openLesson = useStore((s) => s.openLesson);
  const [values, setValues] = useState<Values>(() =>
    Object.fromEntries(lesson.params.map((p) => [p.id, p.start])),
  );
  const [days, setDays] = useState<DayStats[] | null>(null);
  const [history, setHistory] = useState<Experiment[]>([]);
  const [busy, setBusy] = useState(false);
  /** Why the last test came to nothing, as a sentence; and a count that rises to ask for it again. */
  const [failed, setFailed] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const key = keyOf(lesson, values);
  const waiting = !!lesson.predict && prog.predicted === undefined;
  const latest = useRef(values);
  latest.current = values;
  /** The walkthrough is driving the knobs right now. */
  const demo = useRef(false);
  const ghost = useRef<GhostRun | null>(null);
  const [demoing, setDemoing] = useState(false);
  /** You have moved a knob yourself, so the walkthrough no longer starts on its own. */
  const touched = useRef(false);
  const autoPlayed = useRef(false);
  const { speaking } = useVoice();

  // biome-ignore lint/correctness/useExhaustiveDependencies: a setting's key fully determines the run
  useEffect(() => {
    if (waiting) return;
    // A setting the walkthrough tries is measured and shown, but it is not your experiment.
    const isDemo = demo.current;
    let live = true;
    setBusy(true);
    setFailed(null);
    const t = setTimeout(async () => {
      let prof: Profile;
      try {
        prof = await labWorker().profile(lesson.levelId, subject(lesson, values), LAB_DAYS, LAB_FIRST);
      } catch (err) {
        // The test never ran: say why, and stop saying it is being tested.
        if (live) {
          setFailed(simFailure(err));
          setBusy(false);
        }
        return;
      }
      if (!live) return;
      const m = measure(prof.days);
      setDays(prof.days);
      setHistory((h) =>
        h.some((e) => e.key === key)
          ? h
          : [...h, { key, values, metrics: m, ...(isDemo ? { demo: true } : {}) }].slice(-40),
      );
      if (!isDemo)
        record(
          lesson.id,
          key,
          lesson.goals.every((g) => meets(g.op, m[g.metric], g.value)),
        );
      setBusy(false);
    }, 140);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [key, waiting, again]);

  const now = history.find((h) => h.key === key) ?? null;
  const prev = now ? history[history.indexOf(now) - 1] : undefined;
  const goalsMet = now ? lesson.goals.filter((g) => meets(g.op, now.metrics[g.metric], g.value)).length : 0;
  const passingNow = !!now && goalsMet === lesson.goals.length;
  const tested = now !== null;
  const tried = prog.tried.length;
  const secondOpen = tried >= lesson.explore;
  const tiersOpen = [true, secondOpen, prog.passed];
  const next = LESSONS[index + 1] ?? null;
  const chapter = CHAPTERS.find((c) => c.n === lesson.chapter);
  const sorted = useMemo(() => (days ? [...days].sort((a, b) => a.pnlUsd - b.pnlUsd) : []), [days]);
  const state = lessonState(lesson, prog, goalsMet, !!next);
  const pingKnob = leastTried(lesson.params, prog.tried);
  const firstFail = now
    ? lesson.goals.find((g) => !meets(g.op, now.metrics[g.metric], g.value))?.label
    : undefined;

  // Pings step aside while you work a knob, and return when you pause or the stage changes.
  const [quiet, setQuiet] = useState(false);
  const quietTimer = useRef(0);
  const hush = () => {
    setQuiet(true);
    window.clearTimeout(quietTimer.current);
    quietTimer.current = window.setTimeout(() => setQuiet(false), QUIET_MS);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new stage brings the ping back
  useEffect(() => {
    window.clearTimeout(quietTimer.current);
    setQuiet(false);
  }, [state.focus]);
  useEffect(() => () => window.clearTimeout(quietTimer.current), []);
  const guide = quiet || demoing ? null : state.focus;

  // The walkthrough: the ghost works each knob to its far side and back, the lab re-tests
  // as it goes, and everything is put back where it was before you start.
  const playDemo = () => {
    if (ghost.current || waiting) return;
    const before = latest.current;
    demo.current = true;
    setDemoing(true);
    offer(['cue-watch']);
    const script = async (g: Ghost) => {
      for (const p of lesson.params.slice(0, 2)) {
        const input = document.querySelector<HTMLInputElement>(`.ac-knob[data-knob="${p.id}"] input`);
        if (!input) continue;
        input.scrollIntoView({ block: 'nearest' });
        const from = before[p.id]!;
        const far = from - p.min > p.max - from ? p.min : p.max;
        const to = snap(p, from + (far - from) * 0.7);
        const sweep = async (a: number, b: number) => {
          const n = Math.min(14, Math.max(1, Math.round(Math.abs(b - a) / p.step)));
          for (let i = 1; i <= n; i++) {
            const v = snap(p, a + ((b - a) * i) / n);
            setValues((x) => ({ ...x, [p.id]: v }));
            await g.wait(60);
          }
        };
        await g.to(() => thumbOf(input, p), 800);
        await g.press();
        await sweep(from, to);
        const off = g.ring('.ac-metrics', 'The numbers answer');
        await g.wait(1700);
        off();
        await g.press();
        await sweep(to, from);
        await g.wait(700);
      }
    };
    const run = runGhost(script, () => {
      demo.current = false;
      ghost.current = null;
      setDemoing(false);
      setValues(before);
      setHistory((h) => h.filter((e) => !e.demo));
    });
    ghost.current = run;
    void run.done.then((finished) => {
      if (finished) offer(['cue-turn']);
    });
  };
  const stopDemo = () => ghost.current?.stop();

  // It plays by itself once, after the first result, and not over a reading the player asked for.
  // biome-ignore lint/correctness/useExhaustiveDependencies: playDemo reads the latest state through refs
  useEffect(() => {
    if (waiting || busy || !tested || speaking || tried > 1) return;
    if (autoPlayed.current || touched.current) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = window.setTimeout(() => {
      if (touched.current || autoPlayed.current) return;
      autoPlayed.current = true;
      playDemo();
    }, DEMO_AFTER_MS);
    return () => window.clearTimeout(t);
  }, [waiting, busy, tested, speaking, tried]);

  // Any click or key press takes the lab back from the walkthrough.
  useEffect(() => {
    if (!demoing) return;
    const stop = () => ghost.current?.stop();
    window.addEventListener('pointerdown', stop, true);
    window.addEventListener('keydown', stop, true);
    return () => {
      window.removeEventListener('pointerdown', stop, true);
      window.removeEventListener('keydown', stop, true);
    };
  }, [demoing]);

  // Read aloud starts with the lesson's introduction, and stops with the lesson.
  // biome-ignore lint/correctness/useExhaustiveDependencies: offered once, when the lesson opens
  useEffect(() => {
    const t = window.setTimeout(() => offer([lesson.id, ...(waiting ? ['cue-predict'] : [])]), 0);
    return () => {
      window.clearTimeout(t);
      ghost.current?.stop();
      stopVoice();
    };
  }, []);
  const predict = (k: number) => {
    setPrediction(lesson.id, k);
    const right = k === lesson.predict?.answer;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // With no walkthrough coming, the line goes straight on to the next move.
    offer([right ? 'cue-right' : 'cue-wrong', ...(still || tried > 1 ? ['cue-knob'] : [])]);
  };

  // A layer that opens while you watch zooms in, and the coach offers to take you to it.
  const [fresh, setFresh] = useState<number | null>(null);
  const [offered, setOffered] = useState(false);
  const wasOpen = useRef([secondOpen, prog.passed]);
  useEffect(() => {
    const [second, third] = wasOpen.current;
    wasOpen.current = [secondOpen, prog.passed];
    const opened = prog.passed && !third ? 2 : secondOpen && !second ? 1 : null;
    if (opened === null) return;
    setFresh(opened);
    setOffered(true);
    offer(opened === 2 ? ['cue-pass'] : ['cue-layer', ...(prog.passed ? [] : ['cue-goal'])]);
  }, [secondOpen, prog.passed]);
  // One goal short of a pass on the understanding run: the coach line says so, once a visit.
  const closeSaid = useRef(false);
  const close =
    !!now && !now.demo && !demoing && !prog.passed && tried > lesson.explore && lesson.goals.length > 1;
  useEffect(() => {
    if (!close || closeSaid.current || goalsMet !== lesson.goals.length - 1) return;
    closeSaid.current = true;
    offer(['cue-close']);
  }, [close, goalsMet, lesson]);
  // An open layer shows its first paragraph; the rest is one press away.
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  const expand = (k: number, on: boolean) =>
    setExpanded((was) => {
      const next = new Set(was);
      if (on) next.add(k);
      else next.delete(k);
      return next;
    });
  const readFresh = () => {
    setOffered(false);
    if (fresh !== null) expand(fresh, true);
    const tier = fresh === null ? null : document.getElementById(`ac-tier-${fresh}`);
    if (!tier) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    tier.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
    // Play the zoom again now that it is on screen.
    for (const a of tier.getAnimations()) {
      a.cancel();
      a.play();
    }
  };

  return (
    <article className="ac-lab" aria-labelledby="ac-title">
      <div className="ac-bar">
        <div
          className="ac-stages"
          role="progressbar"
          aria-label="Lab progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={state.percent}
          aria-valuetext={state.stages.map((st) => `${st.label} ${st.done} of ${st.of}`).join(', ')}
          style={{
            gridTemplateColumns: `${state.stages.map((st) => `minmax(88px, ${st.of}fr)`).join(' ')} auto`,
          }}
        >
          {state.stages.map((st) => (
            <div
              key={st.id}
              className="ac-stage"
              data-state={st.done >= st.of ? 'done' : stageOf(state.focus) === st.id ? 'now' : 'todo'}
            >
              <span className="ac-seg">
                <i style={{ width: `${(100 * st.done) / st.of}%` }} />
              </span>
              <span className="ac-stage-label">
                {st.label}
                {st.done >= st.of ? (
                  <span className="ac-stage-tick">✓</span>
                ) : (
                  st.id !== 'predict' && (
                    <span>
                      <span className="num">
                        {st.done}/{st.of}
                      </span>
                      {st.id === 'pass' && <span className="ac-stage-unit"> goals</span>}
                    </span>
                  )
                )}
              </span>
            </div>
          ))}
          <span className="ac-pct num">{state.percent}%</span>
        </div>
        <div className="ac-coach">
          <p aria-live="polite">
            <ReadAloud className="ac-read" />
            <span>
              {demoing ? (
                'Watch: each move re-tests the bot on hidden days.'
              ) : (
                <Explain>{state.coach}</Explain>
              )}
            </span>
            {offered && fresh !== null && !demoing && (
              <button type="button" className="btn btn-quiet" onClick={readFresh}>
                Read “{lesson.tiers[fresh]!.title}”
              </button>
            )}
          </p>
          <div className="ac-coach-tools">
            {!waiting && (
              <button type="button" className="btn btn-quiet ac-demo" disabled={demoing} onClick={playDemo}>
                {demoing ? 'Playing' : 'Watch demo'}
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="ac-slide" style={{ '--dir': dir } as CSSProperties}>
        <header className="ac-head">
          <p className="ac-where">
            Unit {lesson.chapter}
            {chapter ? `: ${chapter.title}` : ''}
          </p>
          <h1 id="ac-title">
            <span className="ac-num num" aria-hidden="true">
              {index + 1}
            </span>
            <Explain>{lesson.title}</Explain>
          </h1>
          <p className="ac-skill">
            <Explain>{lesson.skill}</Explain>
          </p>
        </header>

        <div className="ac-cols">
          <section className="ac-learn" aria-label="Experiment and explanation">
            {lesson.predict && prog.predicted === undefined ? (
              <div className="ac-predict">
                <h2>Before you run it</h2>
                <p>
                  <Explain>{lesson.predict.question}</Explain>
                </p>
                <div className="ac-options">
                  {lesson.predict.options.map((o, k) => (
                    <button key={o} type="button" className="btn" onClick={() => predict(k)}>
                      {o}
                    </button>
                  ))}
                  {guide === 'predict' && <Ping label="Pick one" side="below" />}
                </div>
              </div>
            ) : (
              <>
                <div className="ac-knobs">
                  {lesson.params.map((p) => {
                    const v = values[p.id]!;
                    const pct = (v - p.min) / (p.max - p.min || 1);
                    const pinged = (guide === 'knob' || guide === 'goal') && p.id === pingKnob;
                    return (
                      <div key={p.id} className="ac-knob" data-knob={p.id}>
                        <label className="ac-knob-main">
                          <span className="ac-knob-head">
                            <span className="ac-knob-label">{p.label}</span>
                            <span className="ac-knob-value num" data-long={longNames(p) || undefined}>
                              {paramText(p, v)}
                            </span>
                          </span>
                          <span className="ac-range">
                            <input
                              type="range"
                              min={p.min}
                              max={p.max}
                              step={p.step}
                              value={v}
                              aria-valuetext={paramText(p, v)}
                              aria-describedby={`ac-hint-${p.id}`}
                              onChange={(e) => {
                                touched.current = true;
                                stopDemo();
                                hush();
                                setValues((x) => ({ ...x, [p.id]: Number(e.target.value) }));
                              }}
                            />
                            {pinged && (
                              <Ping
                                className="ac-thumb-ping"
                                label={guide === 'goal' ? 'Adjust' : 'Drag'}
                                side={pct > 0.6 ? 'left' : 'right'}
                                style={{ left: `calc(${pct * 100}% + ${(0.5 - pct) * THUMB}px)` }}
                              />
                            )}
                          </span>
                        </label>
                        <p className="ac-knob-hint" id={`ac-hint-${p.id}`}>
                          <Explain>{p.hint}</Explain>
                        </p>
                      </div>
                    );
                  })}
                  {failed ? (
                    <p className="ac-status ac-failed" role="alert">
                      This setting could not be tested. {failed}{' '}
                      <button
                        type="button"
                        className="btn ac-retry"
                        data-lesson-free=""
                        onClick={() => setAgain((n) => n + 1)}
                      >
                        Try again
                      </button>
                    </p>
                  ) : (
                    <p className="ac-status" role="status">
                      {busy
                        ? `Testing on ${LAB_DAYS} hidden days…`
                        : `Tested on ${LAB_DAYS} hidden days. ${tried} setting${tried === 1 ? '' : 's'} tried.`}
                    </p>
                  )}
                </div>
                {lesson.fund && <FundCard lesson={lesson} values={values} />}
                {lesson.predict && prog.predicted !== undefined && (
                  <p className={`ac-reveal ${prog.predicted === lesson.predict.answer ? 'right' : 'wrong'}`}>
                    <strong>
                      {prog.predicted === lesson.predict.answer ? 'You called it.' : 'Not quite.'}
                    </strong>{' '}
                    <Explain>{lesson.predict.why}</Explain>
                  </p>
                )}
              </>
            )}

            <div className="ac-tiers">
              {lesson.tiers.map((t, k) => (
                <section
                  key={t.title}
                  id={`ac-tier-${k}`}
                  className="ac-tier"
                  data-open={tiersOpen[k] || undefined}
                  data-fresh={fresh === k || undefined}
                >
                  <h2>
                    <span className="ac-tier-n" aria-hidden="true">
                      {k + 1}
                    </span>
                    {t.title}
                  </h2>
                  {tiersOpen[k] ? (
                    <>
                      {(expanded.has(k) ? t.paragraphs : t.paragraphs.slice(0, 1)).map((para) => (
                        <p key={para.slice(0, 40)}>
                          <Explain>{para}</Explain>
                        </p>
                      ))}
                      {t.paragraphs.length > 1 && (
                        <button
                          type="button"
                          className="ac-more"
                          aria-expanded={expanded.has(k)}
                          onClick={() => expand(k, !expanded.has(k))}
                        >
                          {expanded.has(k) ? 'Show less' : 'Read more'}
                        </button>
                      )}
                    </>
                  ) : (
                    <p className="ac-locked">
                      {k === 1
                        ? `Try ${lesson.explore - tried} more setting${lesson.explore - tried === 1 ? '' : 's'} to open this layer.`
                        : 'Pass the understanding run to open the technical layer.'}
                    </p>
                  )}
                </section>
              ))}
            </div>
          </section>

          <section className="ac-results" aria-label="Results">
            <div className="ac-goals">
              <h2>Understanding run</h2>
              <ul>
                {lesson.goals.map((g) => {
                  const v = now?.metrics[g.metric];
                  const ok = v !== undefined && meets(g.op, v, g.value);
                  return (
                    <li key={g.label} data-ok={ok || undefined}>
                      <span className="ac-goal-mark" aria-hidden="true">
                        {v === undefined ? '·' : ok ? '✓' : '✕'}
                      </span>
                      <span className="ac-goal-label">
                        <Explain>{g.label}</Explain>
                      </span>
                      <span className="ac-goal-value num ac-pop" key={v ?? 'none'}>
                        {v === undefined ? '…' : formatMetric(g.metric, v)}
                      </span>
                      {guide === 'goal' && g.label === firstFail && <Ping />}
                    </li>
                  );
                })}
              </ul>
              {prog.passed && (
                <div className="ac-passed" role="status">
                  <p>
                    <strong>{passingNow ? 'Passed.' : 'Passed earlier.'}</strong> The technical layer is open.
                  </p>
                  {next && (
                    <span className="ac-next">
                      <button
                        type="button"
                        className="btn btn-primary btn-big"
                        onClick={() => openLesson(next.id)}
                      >
                        Next: {next.title}
                      </button>
                      {guide === 'next' && <Ping />}
                    </span>
                  )}
                </div>
              )}
            </div>

            <dl className="ac-metrics">
              {lesson.metrics.map((id) => {
                const v = now?.metrics[id];
                const before = prev?.metrics[id];
                const d = v !== undefined && before !== undefined ? v - before : 0;
                return (
                  <div key={id} className="ac-metric">
                    <dt>
                      {labelOf(lesson, id)}
                      <InfoDot info={{ title: labelOf(lesson, id), what: METRICS[id].about }} />
                    </dt>
                    <dd>
                      <span className="num ac-pop" key={v ?? 'none'}>
                        {v === undefined ? '…' : formatMetric(id, v)}
                      </span>
                      {Math.abs(d) > 0.5 && (
                        <span
                          className={`ac-delta${
                            betterWay(id) === null
                              ? ''
                              : d > 0 === (betterWay(id) === 'up')
                                ? ' good'
                                : ' bad'
                          }`}
                        >
                          {d > 0 ? '▲' : '▼'} {formatMetric(id, Math.abs(d)).replace('−', '')}
                        </span>
                      )}
                    </dd>
                  </div>
                );
              })}
            </dl>

            {history.length > 0 && <ExperimentPlot lesson={lesson} history={history} current={key} />}

            {days && (
              <figure className="ac-days">
                <DayBars
                  values={sorted.map((d) => d.pnlUsd)}
                  label="P&L of each hidden day, worst first"
                  height={56}
                />
                <figcaption>Each hidden day's P&amp;L, worst first.</figcaption>
              </figure>
            )}
          </section>
        </div>
      </div>
    </article>
  );
}

export function Academy() {
  const chosen = useStore((s) => s.lessonId);
  const lesson = LESSONS.find((l) => l.id === chosen);
  // With no lab open, the Academy shows its front page: every unit, its lessons and its labs.
  if (!lesson) return <Hub />;
  return <LabView lesson={lesson} />;
}

function LabView({ lesson }: { lesson: Lesson }) {
  const index = LESSONS.indexOf(lesson);
  // A lesson slides in from the side you are heading to.
  const last = useRef(index);
  const dir = index < last.current ? -1 : 1;
  useEffect(() => {
    last.current = index;
  }, [index]);
  return (
    <main className="academy">
      <Track current={lesson.id} />
      <Lab lesson={lesson} index={index} dir={dir} key={lesson.id} />
    </main>
  );
}
