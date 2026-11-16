/**
 * The Test arena: lock in a playbook, then watch it trade a session tick by tick
 * as frames arrive from the local server. Until the market-data keys are set,
 * sessions replay a practice market through the exact live path.
 */
import { LEVEL_BY_ID, LEVELS } from '@tb/content';
import type { Playbook } from '@tb/playbook';
import { useEffect, useRef, useState } from 'react';
import { TracePane } from '../arena/Arena.tsx';
import { Chart, clock, Floor, Ladder, Scrubber, Standings, Tape } from '../arena/panels.tsx';
import { lessonAbout, openWalk } from '../guide/start.ts';
import { useDaySummaries } from '../live/market.ts';
import { SymbolDetail } from '../live/SymbolDetail.tsx';
import type { FillView, RunView, UnitInfo } from '../sim/types.ts';
import { useStore } from '../store.ts';
import { InfoDot, Tip } from '../ui/Tip.tsx';
import { type FeedInfo, type Pulse, PulseBoard } from './PulseBoard.tsx';

interface LiveMeta {
  id: string;
  kind: 'replay' | 'iex' | 'fake';
  date: string;
  symbol: string;
  sessionTicks: number;
  units: (UnitInfo & { capital: number })[];
  player: number;
  playbook: Playbook;
  status: 'waiting' | 'live' | 'closed';
}

interface TickDelta {
  i: number;
  r: number;
  half: number;
  streetBid: number;
  streetAsk: number;
  streetBidDepth: number[];
  streetAskDepth: number[];
  book: RunView['books'][number];
  fills: FillView[];
  pos: number[];
  equity: number[];
  trace: number[] | null;
}

type Conn = 'connecting' | 'offline' | 'open';

interface ServerStatus {
  keys: boolean;
  entry: { playbook: Playbook; symbol: string } | null;
  universe: string[];
  feed: FeedInfo | null;
}

/** Seconds of pulses kept in the page (the server keeps 15 minutes too). */
const PULSE_KEEP = 900;

function emptyRun(meta: LiveMeta): RunView {
  // One list, shared by the run and its only bot, so appending a tick fills both.
  const traces: RunView['traces'] = [];
  return {
    levelId: 'live',
    symbol: meta.symbol,
    modelledOn:
      meta.kind === 'iex' ? 'the live IEX feed' : 'a practice market, replayed through the live path',
    ticks: 0,
    capacity: meta.sessionTicks,
    units: meta.units,
    player: meta.player,
    bots: [
      {
        unit: meta.player,
        name: meta.playbook.name,
        cls: meta.playbook.cls,
        account: 'classic',
        playbook: meta.playbook,
        traces,
      },
    ],
    news: [],
    desk: null,
    says: [],
    r: [],
    half: [],
    streetBid: [],
    streetAsk: [],
    streetBidDepth: [],
    streetAskDepth: [],
    books: [],
    fills: [],
    fillStart: [0],
    pos: meta.units.map(() => []),
    equity: meta.units.map(() => []),
    capital: meta.units.map((u) => u.capital),
    traces,
    results: [],
    metrics: {
      pnlUsd: 0,
      botPnlUsd: [0],
      scoreUsd: 0,
      nodes: 0,
      passivePct: 0,
      maxAbsPos: 0,
      sniped: 0,
      losingSnipes: 0,
      fills: 0,
      carryUsd: 0,
      fundingUsd: 0,
      deskUsd: 0,
      liquidations: 0,
      signals: 0,
      rightCalls: 0,
      wrongCalls: 0,
      falseAlarms: 0,
      unread: 0,
    },
    playbook: meta.playbook,
  };
}

function append(run: RunView, d: TickDelta): void {
  run.r.push(d.r);
  run.half.push(d.half);
  run.streetBid.push(d.streetBid);
  run.streetAsk.push(d.streetAsk);
  run.streetBidDepth.push(d.streetBidDepth);
  run.streetAskDepth.push(d.streetAskDepth);
  run.books.push(d.book);
  run.fills.push(...d.fills);
  run.fillStart[d.i + 1] = run.fills.length;
  d.pos.forEach((p, u) => {
    run.pos[u]!.push(p);
  });
  d.equity.forEach((e, u) => {
    run.equity[u]!.push(e);
  });
  run.traces.push(d.trace);
  run.ticks = d.i + 1;
}

const ABOUT = {
  title: 'Test arena',
  what: 'Your locked-in bot trades the real US session, 22:30–05:00 your time, against the house cast.',
  why: 'Until your Alpaca keys are in .env, a practice session replays a modelled day through the exact live path, at 12× speed.',
};

const KEYS_TIP = {
  title: 'Real prices are locked',
  what: 'Test stream and Go live need Alpaca paper-trading keys. Put them in .env, then restart the server.',
  why: 'Practice sessions work without keys: they replay a modelled day through the same live path.',
};

const CONN_WORD: Record<Conn, string> = {
  open: 'Server connected',
  connecting: 'Connecting…',
  offline: 'Server offline',
};

export function Live() {
  const { drafts, walk, walks } = useStore();
  // The lesson on this screen, offered until it has been played.
  const lesson = walk ? null : lessonAbout('live', walks);
  const [conn, setConn] = useState<Conn>('connecting');
  const [meta, setMeta] = useState<LiveMeta | null>(null);
  const [, setVersion] = useState(0);
  const [follow, setFollow] = useState(true);
  const [tick, setTick] = useState(0);
  const [levelId, setLevelId] = useState('L3');
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [symbol, setSymbol] = useState('SPY');
  const runRef = useRef<RunView | null>(null);
  const pulsesRef = useRef<Pulse[]>([]);
  const [feed, setFeed] = useState<FeedInfo | null>(null);
  /** The symbol whose day is open below the price board, or null. */
  const [open, setOpen] = useState<string | null>(null);
  const days = useDaySummaries();

  const refreshStatus = async () => {
    try {
      const res = await fetch('/api/status');
      if (res.ok) {
        const s = (await res.json()) as ServerStatus;
        setStatus(s);
        setFeed(s.feed);
      }
    } catch {
      setStatus(null);
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: load the server status once on open
  useEffect(() => {
    void refreshStatus();
  }, []);

  useEffect(() => {
    let opened = false;
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws.onopen = () => {
      opened = true;
      setConn('open');
    };
    ws.onclose = () => setConn(opened ? 'offline' : 'offline');
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data)) as
        | { type: 'snapshot' | 'meta'; meta: LiveMeta; deltas?: TickDelta[] }
        | { type: 'tick'; d: TickDelta }
        | { type: 'closed' }
        | { type: 'pulses'; feed: FeedInfo; pulses: Pulse[] }
        | { type: 'pulse'; pulse: Pulse }
        | { type: 'feed'; feed: FeedInfo };
      if (msg.type === 'pulses') {
        pulsesRef.current = msg.pulses.slice(-PULSE_KEEP);
        setFeed(msg.feed);
      } else if (msg.type === 'pulse') {
        const list = pulsesRef.current;
        list.push(msg.pulse);
        if (list.length > PULSE_KEEP) list.splice(0, list.length - PULSE_KEEP);
      } else if (msg.type === 'feed') {
        setFeed(msg.feed);
      } else if (msg.type === 'snapshot' || msg.type === 'meta') {
        const run = emptyRun(msg.meta);
        for (const d of msg.deltas ?? []) append(run, d);
        runRef.current = run;
        setMeta(msg.meta);
      } else if (msg.type === 'tick' && runRef.current) {
        append(runRef.current, msg.d);
      } else if (msg.type === 'closed') {
        setMeta((m) => (m ? { ...m, status: 'closed' } : m));
      }
      setVersion((v) => v + 1);
    };
    return () => ws.close();
  }, []);

  const chosen = () => drafts[levelId] ?? LEVEL_BY_ID.get(levelId)!.starter;

  const post = async (path: string, body: unknown): Promise<boolean> => {
    setError(null);
    let res: Response;
    try {
      res = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      setError('Could not reach the local server.');
      return false;
    }
    if (!res.ok) {
      // An older server can answer with plain text: still say what happened.
      const reason = await res
        .json()
        .then((j: { error?: string }) => j.error)
        .catch(() => undefined);
      setError(reason ?? `The server refused (${res.status}).`);
      return false;
    }
    return true;
  };

  const start = async (mode: 'replay' | 'fake' | 'iex') => {
    if (await post('/api/live/start', { mode, levelId, playbook: chosen(), speed: 12 })) setFollow(true);
  };

  const watchPrices = async () => {
    await post('/api/feed/start', { mode: 'iex' });
  };

  const lockIn = async () => {
    if (await post('/api/live/entry', { playbook: chosen(), symbol })) await refreshStatus();
  };

  const run = runRef.current;
  const latest = run ? run.ticks - 1 : 0;
  const shown = follow ? latest : Math.min(tick, latest);
  const seek = (t: number) => {
    setFollow(false);
    setTick(t);
  };
  const offline = conn !== 'open';

  return (
    <main className="live">
      <header className="live-bar">
        <div className="live-id">
          <h1>Test arena</h1>
          <InfoDot info={ABOUT} />
          <span className={`conn ${conn}`} role="status">
            {CONN_WORD[conn]}
          </span>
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
        <div className="live-group">
          <label className="live-field">
            <span>Bot</span>
            <select value={levelId} onChange={(e) => setLevelId(e.target.value)}>
              {LEVELS.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.title} ({l.cls}){drafts[l.id] ? '' : ', starter'}
                </option>
              ))}
            </select>
          </label>
          <label className="live-field">
            <span>Symbol</span>
            <select value={symbol} onChange={(e) => setSymbol(e.target.value)}>
              {(status?.universe ?? ['SPY']).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <Tip
            info={{
              title: 'Lock in',
              what: 'Enter this bot for the next live session. It trades the real open on its own; you can watch or sleep.',
            }}
          >
            <button type="button" className="btn" onClick={lockIn} disabled={offline}>
              Lock in for the next session
            </button>
          </Tip>
          {status?.entry && (
            <span className="chip-tag locked">
              <span className="dot" aria-hidden="true" />
              Locked in: <strong>{status.entry.playbook.name}</strong> on {status.entry.symbol}
            </span>
          )}
        </div>
        <div className="live-group live-start">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => start('replay')}
            disabled={offline}
          >
            Start practice session
          </button>
          <Tip
            info={{
              title: 'Test stream',
              what: 'Alpaca’s 24/7 test stream: it checks the live pipeline any time of day.',
            }}
          >
            <button
              type="button"
              className="btn"
              onClick={() => start('fake')}
              disabled={offline || !status?.keys}
            >
              Test stream
            </button>
          </Tip>
          <button
            type="button"
            className="btn"
            onClick={() => start('iex')}
            disabled={offline || !status?.keys}
          >
            Go live
          </button>
          {status?.keys && feed?.status !== 'running' && (
            <Tip
              info={{
                title: 'Watch live prices',
                what: 'Records the market and shows every symbol second by second, without entering a bot.',
                why: 'Only during US market hours, 22:30–05:00 your time.',
              }}
            >
              <button type="button" className="btn" onClick={watchPrices} disabled={offline}>
                Watch live prices
              </button>
            </Tip>
          )}
          {status && !status.keys && (
            <Tip info={KEYS_TIP}>
              <button type="button" className="chip-tag keys">
                Real prices need keys
              </button>
            </Tip>
          )}
        </div>
      </header>
      {(feed || pulsesRef.current.length > 0) && (
        <PulseBoard
          pulses={pulsesRef.current}
          feed={feed}
          focus={meta && meta.status !== 'closed' ? meta.symbol : symbol}
          days={days}
          open={open}
          onOpen={setOpen}
        />
      )}
      {(error || conn === 'offline') && (
        <p className="live-alert" role="alert">
          {error ?? (
            <>
              The local server is not running. Start it with <code>npm run server</code>, then reload.
            </>
          )}
        </p>
      )}
      {open ? (
        <SymbolDetail
          key={open}
          sym={open}
          pulses={pulsesRef.current}
          chosen={symbol}
          canChoose={(status?.universe ?? []).includes(open)}
          sessionOn={!!run && run.ticks > 0 && meta?.status !== 'closed'}
          onChoose={() => setSymbol(open)}
          onClose={() => setOpen(null)}
        />
      ) : run && run.ticks > 0 && meta ? (
        <>
          <div className="pit-stage board">
            <Floor run={run} tick={shown} />
            <Chart run={run} tick={shown} onSeek={seek} />
            <Ladder run={run} tick={shown} />
            <Tape run={run} tick={shown} />
            <TracePane run={run} tick={shown} />
            <Standings run={run} tick={shown} />
          </div>
          <div className="transport">
            <button
              type="button"
              className={`btn${follow ? '' : ' btn-primary'}`}
              onClick={() => setFollow(true)}
              disabled={follow}
            >
              Follow live
            </button>
            <span className="clock num">
              {clock(shown)}
              <span className="clock-of"> / {clock(meta.sessionTicks - 1)}</span>
            </span>
            <Scrubber run={run} tick={shown} max={latest} onSeek={seek} />
            <span className="live-state" data-status={meta.status}>
              <span className="dot" aria-hidden="true" />
              {meta.status === 'closed'
                ? 'Session closed'
                : `${follow ? 'Following live' : 'Behind live'} · ${clock(latest)} of ${clock(meta.sessionTicks - 1)}`}
            </span>
          </div>
        </>
      ) : (
        <div className="live-empty">
          <div className="live-card">
            <h3>
              {conn === 'open' ? 'No session yet' : conn === 'connecting' ? 'Connecting…' : 'No server'}
            </h3>
            <p>
              {conn === 'open'
                ? 'Lock in a bot for the next live session, or start a practice session now: it replays a modelled day through the exact live path at 12× speed.'
                : conn === 'connecting'
                  ? 'Connecting to the local server…'
                  : 'Live sessions run on the local server. Start it, then reload this page.'}
            </p>
            {conn === 'open' && (
              <button type="button" className="btn btn-primary btn-big" onClick={() => start('replay')}>
                Start practice session
              </button>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
