import { LEVEL_BY_ID, LEVELS, type LevelDef, type StarDef } from '@tb/content';
import type { FundResult } from '@tb/engine';
import { compile, NodeState, replayTrace } from '@tb/playbook';
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ToolGrid } from '../analyst/Cards.tsx';
import { GLOSSARY, type TermKey } from '../analyst/glossary.ts';
import { type Reading, runTools, type Status, type ToolId } from '../analyst/tools.ts';
import { describe } from '../editor/describe.ts';
import { TreeView } from '../editor/TreeView.tsx';
import type { DayStats, RunView, SplitUsd, TicketUse } from '../sim/types.ts';
import { isUnlocked, useStore } from '../store.ts';
import { Bridge, DayBars, type SplitRow } from '../ui/charts.tsx';
import { dollars, mean, signedDollars } from '../ui/format.ts';
import { Term } from '../ui/Term.tsx';
import { InfoDot, Tip } from '../ui/Tip.tsx';
import {
  Chart,
  clock,
  dramaTicks,
  Floor,
  Ladder,
  ordinal,
  runSeries,
  Standings,
  Tape,
  Timeline,
} from './panels.tsx';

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

export function TracePane({ run, tick }: { run: RunView; tick: number }) {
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
      return node ? describe(node) : '';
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
        <TreeView pb={run.playbook} states={states} compact wide zoom={zoom} />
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
  { key: 'risk', label: 'Risk charge', term: 'risk' },
  { key: 'penalty', label: 'Quoting penalty', term: 'score' },
];

const NOTES: ToolId[] = ['worst', 'sources', 'pickoffs', 'inventory', 'style', 'tickets', 'rivals'];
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

/** One plain sentence on what moved the score most. */
function bridgeInsight(steps: { key: keyof SplitUsd; label: string; value: number }[]): string {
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
    weather: 'That is mostly luck: on another day the same holding goes the other way.',
    fees: 'Taking pays a fee each time; waiting orders earn a rebate instead.',
    risk: 'You carried a big position through jumpy prices. Hold less, or close sooner.',
    penalty: 'You missed the quoting obligation: quote both sides close to the price.',
  };
  return `${head} ${why[big.key] ?? ''}`.trim();
}

/** The third star's verdict on the hidden days, in one line. */
function hiddenVerdict(def: StarDef, days: DayStats[], level: LevelDef): { ok: boolean; text: string } {
  const pnls = days.map((d) => d.pnlUsd);
  const wins = pnls.filter((p) => p > 0).length;
  switch (def.kind) {
    case 'hiddenMinPnlUsd': {
      const worst = Math.min(...pnls);
      return {
        ok: worst >= def.value,
        text: `Worst day ${dollars(worst)}. The star allows a loss of up to ${dollars(-def.value)}.`,
      };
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
        text: `A profit on ${wins} of ${days.length} days. The star needs ${def.value} of ${level.hiddenWindows}.`,
      };
    default:
      return { ok: wins * 2 >= days.length, text: `A profit on ${wins} of ${days.length} days.` };
  }
}

const tidy = (detail: string) => detail.replace(/\$-(\d)/g, '−$$$1');

function Results({ run, onClose }: { run: RunView; onClose: () => void }) {
  const { runStars, runDays, go, openLevel, progress, setTick, setPlaying } = useStore();
  const [showAll, setShowAll] = useState(false);
  const lv = LEVEL_BY_ID.get(run.levelId)!;
  const me = run.results.find((f) => !f.npc)!;
  const next = LEVELS[LEVELS.findIndex((l) => l.id === lv.id) + 1];
  const split = run.day?.split ?? splitFromResult(me);
  const score = run.day?.scoreUsd ?? Math.round(me.score / 10_000);
  const pnl = run.day?.pnlUsd ?? Math.round(me.pnl / 10_000);
  const risk = split.risk;
  const steps = STEPS.filter((s) => s.key !== 'penalty' || Math.round(split.penalty) !== 0).map((s) => ({
    ...s,
    value: split[s.key],
  }));
  const usage = useMemo(() => ticketUsage(run), [run]);
  const notes = useMemo(() => {
    const readings = runTools(
      {
        level: lv,
        pb: run.playbook,
        draft: { days: runDays ?? [], shown: run.day ?? null, shownMetrics: run.metrics, usage },
        base: null,
        baseName: '',
      },
      NOTES,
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
    <section className="results" aria-label="Results">
      <div className="res-score">
        <div className="res-title">
          <span className="res-level">{lv.id.replace('L', 'Level ')}: session over</span>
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
              {runStars ? `${earned} of 3 stars` : 'Checking the hidden days…'}
            </span>
          </div>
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
                    {r ? `${r.earned ? 'Star earned' : 'Not yet earned'} · ${tidy(r.detail)}` : 'Checking…'}
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
        <p className="res-lesson">{lv.lesson}</p>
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
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      <section className="res-bridge" aria-labelledby="res-bridge-title">
        <div className="res-head">
          <h3 id="res-bridge-title">Where your P&amp;L came from</h3>
          <span className="meta">The day you watched{rival ? '' : ', no rivals'}</span>
        </div>
        <Bridge
          steps={steps.map(
            (s): SplitRow => ({ key: s.key, value: s.value, label: <Term k={s.term}>{s.label}</Term> }),
          )}
          total={{ label: <Term k="score">Score</Term>, value: score }}
        />
        <p className="res-insight">{bridgeInsight(steps)}</p>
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
                : `Checking your bot on ${lv.hiddenWindows} hidden days…`}
            </p>
          </div>
        )}
      </section>

      <section className="res-notes" aria-labelledby="res-notes-title">
        <div className="res-head">
          <h3 id="res-notes-title">The analyst’s notes</h3>
          <span className="meta">
            {runDays ? `From this day and ${runDays.length} hidden days` : 'Reading the hidden days…'}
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

/* ── The pit ───────────────────────────────────────────────── */

export function Arena() {
  const { run, tick, playing } = useStore();
  const [closed, setClosed] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new run must reopen the results
  useEffect(() => setClosed(false), [run]);
  // Playing again brings the results back at the end.
  useEffect(() => {
    if (playing) setClosed(false);
  }, [playing]);
  if (!run) {
    return (
      <div className="empty">
        <p>Nothing has run yet. Open a level, build a playbook and press Run.</p>
      </div>
    );
  }
  const atEnd = !playing && tick >= run.ticks - 1;
  return (
    <ArenaBody
      run={run}
      tick={tick}
      showResults={atEnd && !closed}
      canReopen={atEnd && closed && LEVEL_BY_ID.has(run.levelId)}
      onClose={() => setClosed(true)}
      onOpen={() => setClosed(false)}
    />
  );
}

function ArenaBody({
  run,
  tick,
  showResults,
  canReopen,
  onClose,
  onOpen,
}: {
  run: RunView;
  tick: number;
  showResults: boolean;
  canReopen: boolean;
  onClose: () => void;
  onOpen: () => void;
}) {
  usePlayback(run);
  const open = showResults && LEVEL_BY_ID.has(run.levelId);
  return (
    <div className="pit">
      {/* While the results cover the board, keep focus and clicks out of what is underneath. */}
      <div className="pit-stage board" inert={open}>
        <Floor run={run} tick={tick} />
        <Chart run={run} tick={tick} />
        <Ladder run={run} tick={tick} />
        <Tape run={run} tick={tick} />
        <TracePane run={run} tick={tick} />
        <Standings run={run} tick={tick} />
      </div>
      {open && <Results run={run} onClose={onClose} />}
      <Timeline
        run={run}
        extra={
          canReopen ? (
            <button type="button" className="btn show-results" onClick={onOpen}>
              Show results
            </button>
          ) : null
        }
      />
    </div>
  );
}
