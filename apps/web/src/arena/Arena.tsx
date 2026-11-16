import {
  LEVEL_BY_ID,
  type LevelDef,
  levelName,
  levelNumber,
  levelsOf,
  marketOf,
  nextLevel,
  type StarDef,
} from '@tb/content';
import type { FundResult } from '@tb/engine';
import { compile, NodeState, replayTrace } from '@tb/playbook';
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ToolGrid } from '../analyst/Cards.tsx';
import { GLOSSARY, type TermKey } from '../analyst/glossary.ts';
import { analystToolsFor, type Reading, runTools, type Status, type ToolId } from '../analyst/tools.ts';
import { describe } from '../editor/describe.ts';
import { TreeView } from '../editor/TreeView.tsx';
import { lessonAbout, openWalk } from '../guide/start.ts';
import { watchDay } from '../ladder/play.ts';
import { change, daysOf, outcomeWords, ratingChange, whole } from '../ladder/words.ts';
import { checkStarsAgain } from '../sim/stars.ts';
import type { DayStats, RunView, SplitUsd, TicketUse } from '../sim/types.ts';
import { isUnlocked, type RankedDay, useStore } from '../store.ts';
import { Bridge, DayBars, type SplitRow } from '../ui/charts.tsx';
import { Explain } from '../ui/Explain.tsx';
import { dollars, mean, plural, signedDollars } from '../ui/format.ts';
import { type Coin, marketWords } from '../ui/market.ts';
import { Term } from '../ui/Term.tsx';
import { InfoDot, Tip } from '../ui/Tip.tsx';
import {
  Chart,
  clock,
  coinOfRun,
  dramaTicks,
  Floor,
  Ladder,
  MarketTerm,
  ordinal,
  practiceWords,
  runSeries,
  Standings,
  Timeline,
  wavesIn,
} from './panels.tsx';
import { FundReport, InfoFeed } from './Wire.tsx';

/** At most one director hold per this many ms, so a bot picked off 100 times still plays fast. */
const HOLD_GAP_MS = 2_500;

/**
 * Advance the playhead at `speed`× real time (one tick = 5 s). The broadcast
 * director holds briefly on moments that matter to you (you were picked off,
 * or you sniped someone) so they cannot fly past at high speed.
 */
function usePlayback(run: RunView) {
  const last = useRef<number | null>(null);
  const acc = useRef(0);
  const holdUntil = useRef(0);
  const lastHold = useRef(Number.NEGATIVE_INFINITY);
  const drama = useMemo(() => dramaTicks(run), [run]);
  useEffect(() => {
    let raf = 0;
    const frame = (now: number) => {
      const { playing, speed, tick, setTick, setPlaying } = useStore.getState();
      if (playing && now >= holdUntil.current) {
        const dt = last.current === null ? 0 : now - last.current;
        acc.current += (dt * speed) / 5_000;
        const step = Math.floor(acc.current);
        if (step > 0) {
          acc.current -= step;
          let next = Math.min(run.ticks - 1, tick + step);
          if (speed >= 60 && now - lastHold.current > HOLD_GAP_MS) {
            for (let k = tick + 1; k <= next; k++) {
              if (drama.has(k)) {
                next = k;
                acc.current = 0;
                holdUntil.current = now + 900;
                lastHold.current = now;
                break;
              }
            }
          }
          setTick(next);
          if (next >= run.ticks - 1) setPlaying(false);
        }
      } else if (!playing) acc.current = 0;
      last.current = now;
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [run, drama]);
}

/** Below this the tickets stop being readable, so a tall tree scrolls instead. */
const TRACE_MIN_ZOOM = 0.72;

export function TracePane({
  run,
  tick,
  onFocus,
}: {
  run: RunView;
  tick: number;
  /** Follow another of the fund's bots. Left out where there is only one. */
  onFocus?: (unit: number) => void;
}) {
  const compiled = useMemo(() => compile(run.playbook), [run]);
  let k = Math.min(tick, run.traces.length - 1);
  while (k >= 0 && !run.traces[k]) k -= 1;
  const states = useMemo(() => {
    if (k < 0) return null;
    const st = replayTrace(compiled, Uint8Array.from(run.traces[k]!));
    return new Map(compiled.ids.map((id, i) => [id, st[i]!]));
  }, [compiled, run, k]);
  // The decision in a sentence: what it did, or the check that stopped it.
  const outcome = useMemo(() => {
    if (!states) return '';
    let ran: string | null = null;
    let stopped: string | null = null;
    for (const [id, st] of states) {
      if (st === NodeState.EXECUTED) ran = id;
      else if (st === NodeState.FAILED) stopped = id;
    }
    const text = (id: string) => {
      const node = run.playbook.nodes[id];
      return node ? describe(node, coinOfRun(run)) : '';
    };
    if (ran) return `your bot did this: ${text(ran)}.`;
    if (stopped) {
      // An action that cannot act (it is at its limit, or has nothing to close) lets the reading go on.
      const act = run.playbook.nodes[stopped]?.kind === 'act';
      return `your bot held: “${text(stopped)}” ${act ? 'had nothing it could do' : 'was not true'}.`;
    }
    return 'your bot held: no rule led to an action.';
  }, [states, run]);
  const body = useRef<HTMLDivElement>(null);
  // The whole tree in view when it can be: shrunk to the pane, but never below a readable size.
  const [zoom, setZoom] = useState(1);
  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    const fit = () => {
      const tree = el.querySelector<HTMLElement>('.tree-canvas');
      const w = Number.parseFloat(tree?.style.width ?? '');
      const h = Number.parseFloat(tree?.style.height ?? '');
      if (!w || !h || !el.clientWidth || !el.clientHeight) return;
      const z = Math.min(1, el.clientWidth / w, el.clientHeight / h);
      setZoom(Math.max(TRACE_MIN_ZOOM, Math.round(z * 100) / 100));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // When the bot carries out a different action, bring that ticket into view (a short pane can hide it).
  const shownAct = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = body.current;
    if (!el || !states) return;
    let ran: string | null = null;
    for (const [id, st] of states) if (st === NodeState.EXECUTED) ran = id;
    const key = ran && `${ran}@${zoom}`;
    if (!key || key === shownAct.current) return;
    shownAct.current = key;
    const node = el.querySelector<HTMLElement>('.ticket.state-3');
    if (!node) return;
    const pad = 12;
    const box = el.getBoundingClientRect();
    const r = node.getBoundingClientRect();
    if (r.bottom > box.bottom - pad) el.scrollTop += r.bottom - box.bottom + pad;
    else if (r.top < box.top + pad) el.scrollTop = Math.max(0, el.scrollTop + r.top - box.top - pad);
    if (r.right > box.right - pad) el.scrollLeft += r.right - box.right + pad;
    else if (r.left < box.left + pad) el.scrollLeft = Math.max(0, el.scrollLeft + r.left - box.left - pad);
  }, [states, zoom]);
  return (
    <section className="trace-pane" aria-label="Decision trace">
      <div className="trace-head">
        <h3>Decision</h3>
        {onFocus && run.bots.length > 1 && (
          <fieldset className="pick-seg trace-bots" aria-label="Which bot to follow">
            {run.bots.map((b) => (
              <button
                key={b.unit}
                type="button"
                aria-pressed={b.unit === run.player}
                onClick={() => onFocus(b.unit)}
              >
                {b.name}
              </button>
            ))}
          </fieldset>
        )}
        <span className="trace-caption">
          {k < 0
            ? 'No decision yet'
            : `At ${clock(k)} ${outcome}${k < tick ? ' It is waiting for its next turn.' : ''}`}
        </span>
        <span className="trace-key" aria-hidden="true">
          <span className="key-lit" /> the branch it took
        </span>
      </div>
      <div className="trace-body" ref={body}>
        <TreeView pb={run.playbook} states={states} compact wide zoom={zoom} coin={coinOfRun(run)} />
      </div>
    </section>
  );
}

/* ── Results ───────────────────────────────────────────────── */

const STEPS: { key: keyof SplitUsd; label: string; term: TermKey }[] = [
  { key: 'spread', label: 'Spread earned', term: 'spread' },
  { key: 'swept', label: 'Picked off', term: 'pickedOff' },
  { key: 'take', label: 'Taking', term: 'taking' },
  { key: 'weather', label: 'Market moves', term: 'weather' },
  { key: 'fees', label: 'Fees', term: 'fees' },
  { key: 'carry', label: 'Borrowing', term: 'carry' },
  { key: 'funding', label: 'Funding', term: 'funding' },
  { key: 'desk', label: 'News desk', term: 'deskBill' },
  { key: 'risk', label: 'Risk charge', term: 'risk' },
  { key: 'penalty', label: 'Quoting penalty', term: 'score' },
];

/** Steps only some levels have: shown when they moved the score. */
const SOMETIMES: ReadonlySet<keyof SplitUsd> = new Set(['carry', 'funding', 'desk', 'penalty']);

/** The steps of a day's bridge: every step, bar the sometime ones that moved nothing. */
function stepsOf(split: SplitUsd) {
  return STEPS.filter((s) => !SOMETIMES.has(s.key) || Math.round(split[s.key]) !== 0).map((s) => ({
    ...s,
    value: split[s.key],
  }));
}

/** The analyst's notes on a finished session: every tool that fits the level, bar the two that compare drafts. */
function noteTools(lv: LevelDef): ToolId[] {
  const fit = analystToolsFor(lv).filter((id) => id !== 'impact' && id !== 'outlook' && id !== 'rivals');
  return [...fit, 'rivals'];
}

const URGENCY: Record<Status, number> = { fix: 0, note: 1, good: 2, idle: 3 };

/**
 * The fund's split in whole dollars, for runs that arrive without `day` (older
 * workers). Rounds the running total, like the worker, so the parts add up.
 */
function splitFromResult(f: FundResult): SplitUsd {
  const s = f.split;
  let total = 0;
  let shown = 0;
  const part = (units: number): number => {
    total += units;
    const next = Math.round(total / 10_000) || 0;
    const d = next - shown;
    shown = next;
    return d;
  };
  return {
    spread: part(s.spread),
    swept: part(s.swept),
    take: part(s.take),
    weather: part(s.weather),
    fees: part(s.rebates - s.fees - s.closeFees),
    carry: part(-s.carry),
    desk: part(-s.desk),
    funding: part(s.funding ?? 0),
    risk: part(-f.risk),
    penalty: part(-f.penalty),
  };
}

/** How often each ticket did its job on the session you watched, from the decision traces. */
function ticketUsage(run: RunView): Record<string, TicketUse> {
  const c = compile(run.playbook);
  const n = c.ids.length;
  const reached = new Array<number>(n).fill(0);
  const passed = new Array<number>(n).fill(0);
  const ran = new Array<number>(n).fill(0);
  let decisions = 0;
  for (const t of run.traces) {
    if (!t) continue;
    const st = replayTrace(c, Uint8Array.from(t));
    decisions += 1;
    for (let i = 0; i < n; i++) {
      const v = st[i]!;
      if (v >= NodeState.FAILED) reached[i] += 1;
      if (v >= NodeState.PASSED) passed[i] += 1;
      if (v === NodeState.EXECUTED) ran[i] += 1;
    }
  }
  const per = decisions || 1;
  const out: Record<string, TicketUse> = {};
  c.ids.forEach((id, i) => {
    out[id] = { reached: reached[i]! / per, passed: passed[i]! / per, ran: ran[i]! / per };
  });
  return out;
}

/** One plain sentence on what moved the score most. `proof` names the days that tell skill from luck. */
function bridgeInsight(
  steps: { key: keyof SplitUsd; label: string; value: number }[],
  news: boolean,
  coin: Coin,
  proof = 'The hidden days show',
): string {
  const big = steps.reduce((a, b) => (Math.abs(b.value) > Math.abs(a.value) ? b : a), steps[0]!);
  if (!big || Math.round(big.value) === 0) return 'Nothing moved: your bot never traded.';
  const head = `${big.value > 0 ? 'Biggest boost' : 'Biggest cost'}: ${big.label.toLowerCase()}, ${signedDollars(big.value)}.`;
  const why: Partial<Record<keyof SplitUsd, string>> = {
    spread: 'Paid by traders who crossed your waiting orders: that is skill.',
    swept:
      'Your waiting orders went stale when the price moved. Quote wider when it is jumpy, or cancel sooner.',
    take:
      big.value > 0
        ? 'Well-timed taking: that is skill.'
        : 'Crossing the spread costs every time. Try posting and letting others pay you.',
    weather:
      news && big.value > 0
        ? `You held the right way when the price moved. If your desk called it, that is skill. ${proof} whether it holds up.`
        : 'That is mostly luck: on another day the same holding goes the other way.',
    fees: 'Taking pays a fee each time; waiting orders earn a rebate instead.',
    carry:
      'Borrowed shares and borrowed money cost a little every tick. Hold for less time, or trade smaller.',
    funding:
      big.value > 0
        ? 'Your bots held the side the funding rate pays when the payments were made.'
        : 'Your bots held the side that pays funding when the payments were made. Read Funding rate and Time to funding, and hold the other side, or nothing, at a payment.',
    desk: 'Every item a model reads is paid for. Filter out what does not need reading.',
    risk: 'You carried a big position through jumpy prices. Hold less, or close sooner.',
    penalty: 'You missed the quoting obligation: quote both sides close to the price.',
  };
  return marketWords(`${head} ${why[big.key] ?? ''}`.trim(), coin);
}

/**
 * Beside a P&L that funding or a wave of forced closes moved: what the practice days promise and a real
 * market does not.
 */
function CoinPractice({ run, steps }: { run: RunView; steps: { key: keyof SplitUsd }[] }) {
  const words = practiceWords(run);
  if (!words || !(steps.some((s) => s.key === 'funding') || wavesIn(run))) return null;
  return (
    <p className="res-insight res-practice">
      <Explain>{words.long}</Explain>
    </p>
  );
}

/** The third star's verdict on the hidden days, in one line. */
export function hiddenVerdict(
  def: StarDef,
  days: DayStats[],
  level: LevelDef,
): { ok: boolean; text: string } {
  const pnls = days.map((d) => d.pnlUsd);
  const wins = pnls.filter((p) => p > 0).length;
  switch (def.kind) {
    case 'hiddenMinPnlUsd': {
      const worst = Math.min(...pnls);
      const needs =
        def.value > 0
          ? `The star needs at least ${dollars(def.value)} on every day.`
          : def.value === 0
            ? 'The star needs no losing day.'
            : `The star allows a loss of up to ${dollars(-def.value)}.`;
      return { ok: worst >= def.value, text: `Worst day ${dollars(worst)}. ${needs}` };
    }
    case 'hiddenMeanAtLeast': {
      const avg = mean(pnls);
      return {
        ok: avg >= def.value,
        text: `Average ${dollars(avg)} a day. The star needs ${dollars(def.value)} or better.`,
      };
    }
    case 'hiddenWinsAtLeast':
      return {
        ok: wins >= def.value,
        text: `A profit on ${wins} of ${days.length} days. The star needs ${def.value} or more of ${level.hiddenWindows}.`,
      };
    case 'hiddenNoForcedClose': {
      const closes = days.reduce((a, d) => a + d.liquidations, 0);
      return {
        ok: closes === 0 && wins >= def.value,
        text: `A profit on ${wins} of ${days.length} days, and ${closes === 0 ? 'no forced close' : plural(closes, 'forced close')}. The star needs no forced close, and a profit on ${def.value} or more of ${level.hiddenWindows}.`,
      };
    }
    case 'fundingAtLeast': {
      const closes = days.reduce((a, d) => a + d.liquidations, 0);
      const avg = mean(days.map((d) => d.split.funding));
      return {
        ok: avg >= def.value && closes === 0,
        text: `Funding of ${dollars(avg)} a day on average, and ${closes === 0 ? 'no forced close' : plural(closes, 'forced close')}. The star needs ${dollars(def.value)} or more, with no forced close.`,
      };
    }
    case 'hiddenEveryBotWinsAtLeast': {
      const all = days.filter((d) => d.botPnlUsd.every((v) => v > 0)).length;
      return {
        ok: all >= def.value,
        text: `Every bot in profit on ${all} of ${days.length} days. The star needs ${def.value} or more of ${level.hiddenWindows}.`,
      };
    }
    default:
      return { ok: wins * 2 >= days.length, text: `A profit on ${wins} of ${days.length} days.` };
  }
}

const tidy = (detail: string) => detail.replace(/\$-(\d)/g, '−$$$1');

function Results({ run, onClose }: { run: RunView; onClose: () => void }) {
  const { runStars, runDays, go, openLevel, progress, setTick, setPlaying, walk, walks } = useStore();
  // Why the stars could not be checked, when they could not (sim/stars.ts).
  const starsDown = useStore((s) => (s.runStars ? null : s.starsDown));
  const [showAll, setShowAll] = useState(false);
  // The lesson on reading this screen, offered until it has been played.
  const lesson = walk ? null : lessonAbout('arena', walks);
  const lv = LEVEL_BY_ID.get(run.levelId)!;
  const coin = coinOfRun(run);
  const me = run.results.find((f) => !f.npc)!;
  const next = nextLevel(lv);
  // A campaign ends with its last level: a star there finishes it, and the way on is Competitive.
  const finished = !next && (progress[lv.id] ?? []).some(Boolean);
  const everyStar = levelsOf(marketOf(lv)).every((l) => (progress[l.id] ?? []).filter(Boolean).length === 3);
  // At the end of one campaign, the way into the other: its first open level with a star to earn.
  const other = finished
    ? levelsOf(marketOf(lv) === 'stocks' ? 'crypto' : 'stocks').find(
        (l) => isUnlocked(l.id, progress) && l.stars.some((_, k) => !progress[l.id]?.[k]),
      )
    : undefined;
  const split = run.day?.split ?? splitFromResult(me);
  const score = run.day?.scoreUsd ?? Math.round(me.score / 10_000);
  const pnl = run.day?.pnlUsd ?? Math.round(me.pnl / 10_000);
  const risk = split.risk;
  const steps = stepsOf(split);
  const usage = useMemo(() => ticketUsage(run), [run]);
  // Chapter 2 runs have more to account for: several bots, trade types, a news desk.
  const fund = run.bots.length > 1 || run.desk !== null || run.bots.some((b) => b.account !== 'classic');
  const notes = useMemo(() => {
    const readings = runTools(
      {
        level: lv,
        pb: run.playbook,
        draft: { days: runDays ?? [], shown: run.day ?? null, shownMetrics: run.metrics, usage },
        base: null,
        baseName: '',
      },
      noteTools(lv),
    );
    return readings
      .map((r, k) => ({ r, k }))
      .sort((a, b) => URGENCY[a.r.status] - URGENCY[b.r.status] || a.k - b.k)
      .map((x) => x.r);
  }, [lv, run, runDays, usage]);
  const fixes = notes.filter((r) => r.status === 'fix').length;
  const top: Reading[] = showAll ? notes : notes.slice(0, Math.min(4, Math.max(3, fixes)));
  const earned = runStars?.filter((s) => s.earned).length ?? 0;
  const third = lv.stars[2];
  const verdict = runDays?.length ? hiddenVerdict(third, runDays, lv) : null;
  const rival = run.results.length > 1;
  // With no rivals to rank against, the result is set against the run it raced.
  const line = runSeries(run);
  const gap = line.pace ? (line.you.pnl.at(-1) ?? 0) - (line.pace.pnl.at(-1) ?? 0) : null;
  return (
    <section className="results" aria-label="Results" data-fund={fund || undefined}>
      <div className="res-score">
        <div className="res-title">
          <span className="res-level">{levelName(lv)}: session over</span>
          <h2>{lv.title}</h2>
        </div>
        <div className="res-hero">
          <span className="res-label">
            <Term k="score">Score</Term>
          </span>
          <span className={`res-big num${score < 0 ? ' down' : ''}`}>{dollars(score)}</span>
        </div>
        <dl className="kpis">
          {run.results.length > 1 ? (
            <div>
              <dt>Rank</dt>
              <dd className="num">
                {ordinal(me.rank)}
                <span className="kpi-of"> of {run.results.length}</span>
              </dd>
            </div>
          ) : (
            gap !== null && (
              <div>
                <dt>{run.pace?.kind === 'starter' ? 'Vs starter bot' : 'Vs last run'}</dt>
                <dd className={`num${gap < -0.5 ? ' down' : gap > 0.5 ? ' up' : ''}`}>
                  {signedDollars(gap)}
                </dd>
              </div>
            )
          )}
          <div>
            <dt>
              <Tip
                info={{
                  title: 'P&L',
                  what: 'Profit or loss on the day: everything you made and lost trading, before the risk charge.',
                  why: 'Your score is this P&L minus the risk charge.',
                }}
              >
                <button type="button" className="term">
                  P&amp;L
                </button>
              </Tip>
            </dt>
            <dd className={`num${pnl < 0 ? ' down' : ''}`}>{dollars(pnl)}</dd>
          </div>
          <div>
            <dt>
              <Term k="risk" />
            </dt>
            <dd className={`num${risk < 0 ? ' down' : ''}`}>{dollars(risk)}</dd>
          </div>
        </dl>
        <div className="res-stars">
          <div className="stars-head">
            <span className="stars-big" aria-hidden="true">
              {lv.stars.map((s, k) => (
                <span
                  key={s.label}
                  className={`star${runStars?.[k]?.earned ? ' on' : ''}${runStars ? ' revealed' : ''}`}
                  style={{ '--k': k } as CSSProperties}
                >
                  ★
                </span>
              ))}
            </span>
            <span className="stars-count" role="status">
              {runStars
                ? `${earned} of 3 stars`
                : starsDown
                  ? 'The stars were not checked'
                  : 'Checking the hidden days…'}
            </span>
          </div>
          {starsDown && (
            <p className="stars-down" role="alert">
              The hidden days could not be checked. {starsDown}{' '}
              {/* Asking again changes nothing a lesson is building: it answers at every step (guide/lock.ts). */}
              <button type="button" className="btn stars-again" data-lesson-free="" onClick={checkStarsAgain}>
                Check again
              </button>
            </p>
          )}
          <ol className="star-goals">
            {lv.stars.map((s, k) => {
              const r = runStars?.[k];
              return (
                <li key={s.label} className={r ? (r.earned ? 'earned' : 'missed') : 'checking'}>
                  <span className={`star${r?.earned ? ' on' : ''}`} aria-hidden="true">
                    ★
                  </span>
                  <span className="sg-goal">{s.label}</span>
                  <span className="sg-result">
                    {r
                      ? `${r.earned ? 'Star earned' : 'Not yet earned'} · ${tidy(r.detail)}`
                      : starsDown
                        ? 'Not checked'
                        : 'Checking…'}
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
        <p className="res-lesson">{lv.lesson}</p>
        {finished && (
          <p className="res-finished" role="status">
            <Explain>
              {`${
                everyStar
                  ? `You have finished ${lv.coin ? 'the crypto campaign' : 'the campaign'}, with every star of every level.`
                  : `You have finished ${lv.coin ? 'the crypto campaign' : 'the campaign'}: this was its last level.`
              } In Competitive the fund you built for a level plays ranked matches against other players’ bots.`}
            </Explain>
          </p>
        )}
        <div className="res-actions">
          <button type="button" className="btn btn-primary btn-big" onClick={() => go('workshop')}>
            Edit playbook
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              onClose();
              setTick(0);
              setPlaying(true);
            }}
          >
            Watch again
          </button>
          {next && isUnlocked(next.id, progress) && (
            <button type="button" className="btn" onClick={() => openLevel(next.id)}>
              Next: {next.title}
            </button>
          )}
          {finished && (
            <button type="button" className="btn" onClick={() => go('ladder')}>
              Go to Competitive
            </button>
          )}
          {other && (
            <button type="button" className="btn" onClick={() => openLevel(other.id)}>
              Play {other.coin ? 'crypto' : 'campaign'} level {levelNumber(other)}
            </button>
          )}
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Close
          </button>
          {lesson && (
            <button
              type="button"
              className="btn btn-quiet level-lesson"
              title={`A hands-on lesson: ${lesson.blurb}`}
              onClick={() => openWalk(lesson.id)}
            >
              Lesson: {lesson.title}
            </button>
          )}
        </div>
      </div>

      <section className="res-bridge" aria-labelledby="res-bridge-title">
        <div className="res-head">
          <h3 id="res-bridge-title">Where your P&amp;L came from</h3>
          <span className="meta">The day you watched{rival ? '' : ', no rivals'}</span>
        </div>
        <Bridge
          steps={steps.map(
            (s): SplitRow => ({
              key: s.key,
              value: s.value,
              label: (
                <MarketTerm k={s.term} coin={coin}>
                  {s.label}
                </MarketTerm>
              ),
            }),
          )}
          total={{ label: <Term k="score">Score</Term>, value: score }}
        />
        <p className="res-insight">{bridgeInsight(steps, run.desk !== null, coin)}</p>
        <CoinPractice run={run} steps={steps} />
      </section>

      <section className="res-days" aria-labelledby="res-days-title">
        <div className="res-head">
          <h3 id="res-days-title">Hidden days</h3>
          <InfoDot info={GLOSSARY.hidden} />
        </div>
        {runDays?.length ? (
          <>
            <figure className="days-fig">
              <DayBars
                values={runDays.map((d) => d.pnlUsd)}
                threshold={third.kind === 'hiddenMinPnlUsd' ? third.value : null}
                height={112}
                label={`P&L on each of ${runDays.length} hidden days: ${runDays.map((d) => dollars(d.pnlUsd)).join(', ')}.`}
              />
              <div
                className="days-axis"
                aria-hidden="true"
                style={{ '--n': runDays.length } as CSSProperties}
              >
                {runDays.map((d, k) => (
                  <span key={d.variant}>{k + 1}</span>
                ))}
              </div>
              <figcaption>
                Your bot on the {runDays.length} hidden days the third star is judged on
                {third.kind === 'hiddenMinPnlUsd' ? ' (dashed: the star’s limit)' : ''}
              </figcaption>
            </figure>
            {verdict && (
              <p className={`res-verdict ${verdict.ok ? 'good' : 'fix'}`}>
                <span className="light" data-status={verdict.ok ? 'good' : 'fix'} aria-hidden="true">
                  {verdict.ok ? '✓' : '!'}
                </span>
                {verdict.text}
              </p>
            )}
          </>
        ) : (
          <div className="days-wait">
            <div className="days-ghost" aria-hidden="true">
              {Array.from({ length: lv.hiddenWindows }, (_, k) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: placeholder bars are positional
                <span key={k} />
              ))}
            </div>
            <p>
              {runStars
                ? 'Hidden-day details are not available for this run.'
                : starsDown
                  ? 'The hidden days could not be checked.'
                  : `Checking your bot on ${lv.hiddenWindows} hidden days…`}
            </p>
          </div>
        )}
      </section>

      {fund && <FundReport run={run} />}

      <section className="res-notes" aria-labelledby="res-notes-title">
        <div className="res-head">
          <h3 id="res-notes-title">The analyst’s notes</h3>
          <span className="meta">
            {runDays
              ? `From this day and ${runDays.length} hidden days`
              : starsDown
                ? 'From this day alone'
                : 'Reading the hidden days…'}
          </span>
          {notes.length > top.length || showAll ? (
            <button
              type="button"
              className="btn btn-quiet notes-toggle"
              aria-expanded={showAll}
              onClick={() => setShowAll((v) => !v)}
            >
              {showAll ? 'Show fewer' : `Show all ${notes.length}`}
            </button>
          ) : null}
        </div>
        <ToolGrid readings={top} />
      </section>
    </section>
  );
}

/* ── A ranked match ────────────────────────────────────────── */

/** The line over the lanes while a day of a ranked match plays. */
function rankedLine(ranked: RankedDay): string {
  const { result, day } = ranked;
  return `Ranked match: you against ${result.them.name}, day ${day} of ${daysOf(result.legs).length}`;
}

/**
 * The debrief of a day of a ranked match. It shows the match where a level's run shows its stars:
 * who won, both scores, what it did to the rating, and the way to the other days. No stars are
 * checked here and nothing is added to the campaign.
 */
function MatchDebrief({ run, ranked, onClose }: { run: RunView; ranked: RankedDay; onClose: () => void }) {
  const { go, setTick, setPlaying } = useStore();
  const [loading, setLoading] = useState<number | null>(null);
  const { result, day } = ranked;
  const lv = LEVEL_BY_ID.get(run.levelId)!;
  const coin = coinOfRun(run);
  const days = daysOf(result.legs);
  const me = run.results.find((f) => !f.npc)!;
  const them = run.results.find((f) => !f.npc && f.id !== me.id);
  const split = run.day?.split ?? splitFromResult(me);
  const score = run.day?.scoreUsd ?? Math.round(me.score / 10_000);
  const theirs = them ? Math.round(them.score / 10_000) || 0 : null;
  const steps = stepsOf(split);
  const moved = ratingChange(result.you);
  const fund = run.bots.length > 1 || run.desk !== null || run.bots.some((b) => b.account !== 'classic');
  /** Why the last day asked for could not be put in the pit, as a sentence. */
  const [watchFailed, setWatchFailed] = useState<string | null>(null);
  const watch = async (n: number) => {
    setLoading(n);
    setWatchFailed(null);
    try {
      setWatchFailed(await watchDay(result, n));
    } finally {
      setLoading(null);
    }
  };
  return (
    <section className="results" aria-label="Match result" data-ranked="" data-fund={fund || undefined}>
      <div className="res-score">
        <div className="res-title">
          <span className="res-level">
            Ranked match in {lv.title}: day {day} of {days.length}
          </span>
          <h2>{outcomeWords(result)}</h2>
          {result.them.house && (
            <Tip info={GLOSSARY.houseBot}>
              <button type="button" className="tip-btn chip-tag match-house">
                {result.them.name} is a house bot
              </button>
            </Tip>
          )}
        </div>
        <div className="res-hero">
          <span className="res-label">
            Your <Term k="rating">rating</Term> in this arena
          </span>
          <span className="res-big num">{whole(result.you.after)}</span>
          <span className="match-moved">
            <span className={`num${moved > 0 ? ' up' : moved < 0 ? ' down' : ''}`}>{change(moved)}</span>{' '}
            {moved === 0 ? 'no change' : `from ${whole(result.you.before)}`}
          </span>
        </div>
        <table className="fund-table match-scores">
          <caption className="sr-only">Scores</caption>
          <thead>
            <tr>
              <th scope="col">
                <Term k="score">Score</Term>
              </th>
              <th scope="col" className="n">
                You
              </th>
              <th scope="col" className="n">
                {result.them.name}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row" className="match-label">
                This day, as you watched it
              </th>
              <td className={`n num${score < 0 ? ' down' : ''}`}>{dollars(score)}</td>
              <td className={`n num${theirs !== null && theirs < 0 ? ' down' : ''}`}>
                {theirs === null ? '' : dollars(theirs)}
              </td>
            </tr>
            <tr>
              <th scope="row" className="match-label">
                The whole match, all {result.legs.length} runs
              </th>
              <td className={`n num${result.you.scoreUsd < 0 ? ' down' : ''}`}>
                {dollars(result.you.scoreUsd)}
              </td>
              <td className={`n num${result.them.scoreUsd < 0 ? ' down' : ''}`}>
                {dollars(result.them.scoreUsd)}
              </td>
            </tr>
          </tbody>
        </table>
        <p className="res-lesson">
          A <Term k="rankedMatch">ranked match</Term> is three <Term k="practiceDay">practice days</Term>,
          each run twice, once with either bot seated first. The higher score over all the runs wins. It earns
          no stars.
        </p>
        <div className="res-actions">
          <button type="button" className="btn btn-primary btn-big" onClick={() => go('ladder')}>
            Back to Competitive
          </button>
          {days
            .filter((d) => d.n !== day)
            .map((d) => (
              <button
                key={d.n}
                type="button"
                className="btn"
                disabled={loading !== null}
                onClick={() => void watch(d.n)}
              >
                {loading === d.n ? 'Setting up the pit…' : `Watch day ${d.n}`}
              </button>
            ))}
          <button
            type="button"
            className="btn"
            onClick={() => {
              onClose();
              setTick(0);
              setPlaying(true);
            }}
          >
            Watch again
          </button>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Close
          </button>
        </div>
        {watchFailed && (
          <p className="stars-down" role="alert">
            {watchFailed}
          </p>
        )}
      </div>

      <section className="res-bridge" aria-labelledby="res-bridge-title">
        <div className="res-head">
          <h3 id="res-bridge-title">Where your P&amp;L came from</h3>
          <span className="meta">The day you watched</span>
        </div>
        <Bridge
          steps={steps.map(
            (s): SplitRow => ({
              key: s.key,
              value: s.value,
              label: (
                <MarketTerm k={s.term} coin={coin}>
                  {s.label}
                </MarketTerm>
              ),
            }),
          )}
          total={{ label: <Term k="score">Score</Term>, value: score }}
        />
        <p className="res-insight">
          {bridgeInsight(steps, run.desk !== null, coin, 'The other days of the match show')}
        </p>
        <CoinPractice run={run} steps={steps} />
      </section>

      <section className="res-runs" aria-labelledby="res-runs-title">
        <div className="res-head">
          <h3 id="res-runs-title">The match, run by run</h3>
          <span className="meta">Each day is run twice</span>
        </div>
        <table className="fund-table match-runs">
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Seated first</th>
              <th scope="col" className="n">
                You
              </th>
              <th scope="col" className="n">
                {result.them.name}
              </th>
            </tr>
          </thead>
          <tbody>
            {result.legs.map((leg, k) => {
              const n = days.find((d) => d.variant === leg.variant)?.n ?? 0;
              const shown = n === day && leg.home;
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: a match's runs are in a fixed order
                <tr key={k} data-shown={shown || undefined}>
                  <th scope="row">
                    {n}
                    {shown && <span className="match-shown">watched</span>}
                  </th>
                  <td>{leg.home ? 'You' : result.them.name}</td>
                  <td className={`n${leg.youUsd < 0 ? ' down' : ''}`}>{dollars(leg.youUsd)}</td>
                  <td className={`n${leg.themUsd < 0 ? ' down' : ''}`}>{dollars(leg.themUsd)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {run.desk !== null && (
          <p className="res-insight">
            These are <Term k="practiceDay">practice days</Term>: a story starts to move the price a few ticks
            after it is published, by the way the days are made.
          </p>
        )}
      </section>

      {fund && <FundReport run={run} />}
    </section>
  );
}

/* ── The pit ───────────────────────────────────────────────── */

export function Arena() {
  // Whether the results were put away is kept in the store, where a lesson's step can reach it; `hold`
  // is what such a step wants of them (store.ts, resultsHold).
  const {
    run,
    tick,
    playing,
    ranked,
    resultsShut: closed,
    setResultsShut: setClosed,
    resultsHold: hold,
  } = useStore();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new run must reopen the results
  useEffect(() => setClosed(false), [run]);
  // Playing again brings the results back at the end.
  useEffect(() => {
    if (playing) setClosed(false);
  }, [playing, setClosed]);
  if (!run) {
    return (
      <main className="empty">
        <h1 className="sr-only">Pit</h1>
        <p>Nothing has run yet. Open a level, build a playbook and press Run.</p>
      </main>
    );
  }
  const atEnd = !playing && tick >= run.ticks - 1;
  return (
    <ArenaBody
      run={run}
      tick={tick}
      ranked={ranked}
      showResults={hold === 'open' || (hold === 'auto' && atEnd && !closed)}
      canReopen={hold === 'auto' && atEnd && closed && LEVEL_BY_ID.has(run.levelId)}
      onClose={() => setClosed(true)}
      onOpen={() => setClosed(false)}
    />
  );
}

function ArenaBody({
  run,
  tick,
  ranked,
  showResults,
  canReopen,
  onClose,
  onOpen,
}: {
  run: RunView;
  tick: number;
  /** Set while the run is a day of a ranked match. */
  ranked: RankedDay | null;
  showResults: boolean;
  canReopen: boolean;
  onClose: () => void;
  onOpen: () => void;
}) {
  // In a fund of several bots the panels follow one of them: its tree, its trades, its position.
  const [focus, setFocus] = useState<{ run: RunView; unit: number } | null>(null);
  const unit = focus && focus.run === run ? focus.unit : run.player;
  const view = useMemo(() => {
    const b = run.bots.find((x) => x.unit === unit);
    if (!b || b.unit === run.player) return run;
    return { ...run, player: b.unit, traces: b.traces, playbook: b.playbook };
  }, [run, unit]);
  usePlayback(view);
  const open = showResults && LEVEL_BY_ID.has(run.levelId);
  return (
    <main className="pit">
      {/* The screen's name, for a screen reader: the pit has no room for one. */}
      <h1 className="sr-only">Pit</h1>
      {/* While the results cover the board, keep focus and clicks out of what is underneath. */}
      <div className="pit-stage board" inert={open}>
        <Floor run={view} tick={tick} note={ranked ? rankedLine(ranked) : undefined} />
        <Chart run={view} tick={tick} />
        <Ladder run={view} tick={tick} />
        <InfoFeed run={view} tick={tick} />
        <TracePane run={view} tick={tick} onFocus={(u) => setFocus({ run, unit: u })} />
        <Standings run={view} tick={tick} />
      </div>
      {open &&
        (ranked ? (
          <MatchDebrief run={view} ranked={ranked} onClose={onClose} />
        ) : (
          <Results run={view} onClose={onClose} />
        ))}
      <Timeline
        run={view}
        extra={
          canReopen ? (
            <button type="button" className="btn show-results" onClick={onOpen}>
              Show results
            </button>
          ) : null
        }
      />
    </main>
  );
}
