/**
 * What a fund knew and said during a session, beside what it traded: the news as it arrived with the
 * desk's reading of each item, the calls its bots made on the radio, and any position closed by force.
 *
 *   InfoFeed     in the pit, where the tape is: a News tab and a Trades tab
 *   FundReport   in the debrief: every bot's result, the desk's marks, and what each story really did
 */
import { ACCOUNT_BY_ID } from '@tb/content';
import { type DeskRead, type NewsItem, SOURCES } from '@tb/desk';
import { FillKind } from '@tb/engine';
import { useMemo, useState } from 'react';
import { GLOSSARY } from '../analyst/glossary.ts';
import { Verdict } from '../editor/DeskPanel.tsx';
import { radioName } from '../editor/describe.ts';
import type { RunView } from '../sim/types.ts';
import { Explain } from '../ui/Explain.tsx';
import { dollars, plural } from '../ui/format.ts';
import { priceUsd, sizeWithUnit } from '../ui/market.ts';
import { Term } from '../ui/Term.tsx';
import { InfoDot } from '../ui/Tip.tsx';
import {
  clock,
  coinOfRun,
  fundingShown,
  practiceWords,
  px,
  Tape,
  TapeRows,
  type Wave,
  waveName,
  wavesIn,
  wavesOf,
} from './panels.tsx';

const UNITS = 10_000;
const WIRE_ROWS = 6;

type WireEvent =
  | { kind: 'news'; i: number; key: string; item: NewsItem; reads: DeskRead[] }
  | { kind: 'say'; i: number; key: string; unit: number; ch: number; v: number }
  | { kind: 'close'; i: number; key: string; unit: number; qty: number; px: number }
  | { kind: 'funding'; i: number; key: string; unit: number; usd: number }
  | { kind: 'wave'; i: number; key: string; wave: Wave; stops: boolean };

/** Everything worth a line, oldest first. */
function wireEvents(run: RunView): WireEvent[] {
  const out: WireEvent[] = [];
  const reads = new Map<string, DeskRead[]>();
  for (const rd of run.desk?.reads ?? []) {
    const list = reads.get(rd.item);
    if (list) list.push(rd);
    else reads.set(rd.item, [rd]);
  }
  for (const item of run.news)
    out.push({ kind: 'news', i: item.tick, key: `n${item.id}`, item, reads: reads.get(item.id) ?? [] });
  // A bot that says the same thing tick after tick is listed once, when it starts.
  const last = new Map<string, { i: number; v: number }>();
  run.says.forEach((x, k) => {
    const line = `${x.unit}:${x.ch}`;
    const was = last.get(line);
    last.set(line, { i: x.i, v: x.v });
    if (was && was.v === x.v && x.i - was.i <= 1) return;
    out.push({ kind: 'say', i: x.i, key: `s${k}`, unit: x.unit, ch: x.ch, v: x.v });
  });
  const mine = new Set(run.bots.map((b) => b.unit));
  run.fills.forEach((f, k) => {
    if (f.kind === FillKind.LIQUIDATE && mine.has(f.taker))
      out.push({ kind: 'close', i: f.i, key: `c${k}`, unit: f.taker, qty: f.qty, px: f.px });
  });
  // Funding paid to or by the fund's bots, a line a payment. Under a dollar is not worth one.
  run.coin?.payments.forEach((p, k) => {
    if (p.usd !== 0 && mine.has(p.unit))
      out.push({ kind: 'funding', i: p.i, key: `f${k}`, unit: p.unit, usd: p.usd });
  });
  // A wave of forced closes, when it starts and when it stops.
  for (const wave of wavesOf(run)) {
    out.push({ kind: 'wave', i: wave.start, key: `w${wave.start}`, wave, stops: false });
    if (wave.end + 1 < run.ticks)
      out.push({ kind: 'wave', i: wave.end + 1, key: `v${wave.start}`, wave, stops: true });
  }
  // News before the calls it caused, when they share a tick.
  const order = { news: 0, wave: 1, say: 2, close: 3, funding: 4 };
  return out.sort((a, b) => a.i - b.i || order[a.kind] - order[b.kind]);
}

const eventCache = new WeakMap<RunView, WireEvent[]>();
function eventsOf(run: RunView): WireEvent[] {
  let hit = eventCache.get(run);
  if (!hit) {
    hit = wireEvents(run);
    eventCache.set(run, hit);
  }
  return hit;
}

/** The seat a unit of the player's fills: "Scalper". */
function seatOf(run: RunView, unit: number): string {
  return run.bots.find((b) => b.unit === unit)?.name ?? 'Your bot';
}

/** A bot of the fund as a sentence starts with it: "Your scalper", or "Scalper" in somebody else's session. */
function botOf(run: RunView, unit: number): string {
  const seat = seatOf(run, unit);
  return run.owner || seat === 'Your bot' ? seat : `Your ${seat.toLowerCase()}`;
}

const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toLocaleString('en-US')}`;

function WireRows({ run, tick }: { run: RunView; tick: number }) {
  const events = eventsOf(run);
  const coin = coinOfRun(run);
  const rows = useMemo(() => {
    const seen = events.filter((e) => e.i <= tick);
    return seen.slice(-WIRE_ROWS).reverse();
  }, [events, tick]);
  if (rows.length === 0) return <p className="tape-none">{run.coin ? 'Nothing yet.' : 'No news yet.'}</p>;
  return (
    <ol className="tape-rows wire-rows">
      {rows.map((e) => {
        if (e.kind === 'say')
          return (
            <li key={e.key} className="wire-row say">
              <span className="t-time">{clock(e.i)}</span>
              <span className="w-kind">Radio {radioName(e.ch)}</span>
              <span className="w-text">
                {seatOf(run, e.unit)} says <span className="num">{signed(e.v)}</span>
              </span>
              <span />
            </li>
          );
        if (e.kind === 'wave')
          return (
            <li key={e.key} className={`wire-row wave ${e.wave.side < 0 ? 'down' : 'up'}`}>
              <span className="t-time">{clock(e.i)}</span>
              <span className="w-kind">Forced closes</span>
              <span className="w-text">
                {e.stops
                  ? `${waveName(e.wave)} stops after ${plural(e.wave.end + 1 - e.wave.start, 'tick')}`
                  : `${waveName(e.wave)} starts: ${e.wave.side < 0 ? 'longs' : 'shorts'} are being closed by force`}
              </span>
              <span />
            </li>
          );
        if (e.kind === 'funding')
          return (
            <li key={e.key} className={`wire-row funding ${e.usd > 0 ? 'up' : 'down'}`}>
              <span className="t-time">{clock(e.i)}</span>
              <span className="w-kind">Funding</span>
              <span className="w-text">
                {botOf(run, e.unit)} {e.usd > 0 ? 'was paid' : 'paid'} {dollars(Math.abs(e.usd))}
              </span>
              <span />
            </li>
          );
        if (e.kind === 'close')
          return (
            <li key={e.key} className="wire-row close">
              <span className="t-time">{clock(e.i)}</span>
              <span className="w-kind">Forced close</span>
              <span className="w-text">
                {seatOf(run, e.unit)}: {sizeWithUnit(coin, e.qty)} closed at{' '}
                {coin ? priceUsd(coin, e.px) : px(e.px)}
              </span>
              <span />
            </li>
          );
        // A reading shows once it has arrived: until then the model is still at work.
        const landed = e.reads.filter((rd) => rd.status !== 'signal' || rd.at <= tick);
        const waiting = e.reads.length - landed.length;
        const said = landed.filter((rd) => rd.status === 'signal');
        const other = landed.find((rd) => rd.status !== 'signal');
        return (
          <li key={e.key} className="wire-row news">
            <span className="t-time">{clock(e.i)}</span>
            <span className="w-kind">{SOURCES[e.item.source].name}</span>
            <span
              className="w-text"
              title={e.item.body ? `${e.item.headline}\n${e.item.body}` : e.item.headline}
            >
              {e.item.headline}
            </span>
            <span className="w-reads">
              {said.map((rd) => (
                <Verdict key={rd.reader} rd={rd} />
              ))}
              {waiting > 0 && <span className="verdict verdict-wait">reading…</span>}
              {said.length === 0 && waiting === 0 && other && <Verdict rd={other} />}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Where the tape is: the news and the radio in one tab, the trades in the other. */
export function InfoFeed({ run, tick }: { run: RunView; tick: number }) {
  const [tab, setTab] = useState<'news' | 'trades'>('news');
  // A coin market's feed carries its funding payments and waves of forced closes, news or no news.
  if (run.news.length === 0 && run.says.length === 0 && !fundingShown(run) && !wavesIn(run))
    return <Tape run={run} tick={tick} />;
  const feed = run.coin && run.news.length === 0 ? 'Feed' : 'News';
  const practice = practiceWords(run);
  return (
    <section
      className="tape"
      aria-label={
        tab === 'news'
          ? `${run.coin ? 'Funding, forced closes, news' : 'News'} and radio, latest first`
          : 'Tape, latest trades first'
      }
    >
      <div className="tape-head">
        <div className="wire-tabs" role="tablist" aria-label="What to show">
          <button type="button" role="tab" aria-selected={tab === 'news'} onClick={() => setTab('news')}>
            {feed}
          </button>
          <button type="button" role="tab" aria-selected={tab === 'trades'} onClick={() => setTab('trades')}>
            Trades
          </button>
        </div>
        {practice ? (
          <span className="meta" title={practice.long}>
            {practice.short}
          </span>
        ) : (
          <span className="meta">Latest first</span>
        )}
      </div>
      {tab === 'news' ? <WireRows run={run} tick={tick} /> : <TapeRows run={run} tick={tick} />}
    </section>
  );
}

/** What a story did to the price, once the session is over. */
function truthText(item: NewsItem): string {
  const t = item.truth;
  if (!t || t.dir === 0) return 'Moved nothing';
  return `${t.dir > 0 ? 'Up' : 'Down'} ${(t.movePpm / 10_000).toFixed(1)}%`;
}

/** The debrief's account of the fund: each bot, each reader, and the news with the answers showing. */
export function FundReport({ run }: { run: RunView }) {
  const me = run.results.find((f) => !f.npc);
  const desk = run.desk;
  const symbol = run.symbol;
  const stories = useMemo(() => run.news.filter((n) => n.symbol === symbol), [run, symbol]);
  const reads = useMemo(() => {
    const m = new Map<string, DeskRead[]>();
    for (const rd of desk?.reads ?? []) {
      if (rd.status !== 'signal') continue;
      const list = m.get(rd.item);
      if (list) list.push(rd);
      else m.set(rd.item, [rd]);
    }
    return m;
  }, [desk]);
  if (!me) return null;
  return (
    <section className="res-fund" aria-labelledby="res-fund-title">
      <div className="res-head">
        <h3 id="res-fund-title">Your fund</h3>
        <span className="meta">The day you watched</span>
      </div>
      <div className="fund-tables">
        <table className="fund-table">
          <caption>Bots</caption>
          <thead>
            <tr>
              <th scope="col">Bot</th>
              <th scope="col">
                <Term k="tradeType">Trade type</Term>
              </th>
              <th scope="col" className="n">
                P&amp;L
              </th>
              <th scope="col" className="n">
                Fills
              </th>
              <th scope="col" className="n">
                {run.coin ? <Term k="funding">Funding</Term> : <Term k="carry">Borrowing</Term>}
              </th>
              <th scope="col" className="n">
                <Term k="forcedClose">Forced closes</Term>
              </th>
            </tr>
          </thead>
          <tbody>
            {run.bots.map((b) => {
              const u = me.units.find((x) => x.id === b.unit);
              const pnl = Math.round((u?.pnl ?? 0) / UNITS);
              const funding = Math.round((u?.funding ?? 0) / UNITS) || 0;
              const type = ACCOUNT_BY_ID.get(b.account)?.name ?? b.account;
              return (
                <tr key={b.unit}>
                  <th scope="row">{b.name}</th>
                  <td>{b.account === 'perp' && b.leverage ? `${type}, ${b.leverage}× ${b.margin}` : type}</td>
                  <td className={`n num${pnl < 0 ? ' down' : ''}`}>{dollars(pnl)}</td>
                  <td className="n num">{(u?.fills ?? 0).toLocaleString('en-US')}</td>
                  {run.coin ? (
                    <td className={`n num${funding < 0 ? ' down' : ''}`}>{dollars(funding)}</td>
                  ) : (
                    <td className="n num">{dollars(Math.round((u?.carry ?? 0) / UNITS))}</td>
                  )}
                  <td className={`n num${u?.liquidations ? ' down' : ''}`}>{u?.liquidations ?? 0}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {desk && desk.spec.readers.length > 0 && (
          <table className="fund-table">
            <caption>
              News desk <InfoDot info={GLOSSARY.newsDesk} />
            </caption>
            <thead>
              <tr>
                <th scope="col">Reader</th>
                <th scope="col" className="n">
                  Right
                </th>
                <th scope="col" className="n">
                  Wrong
                </th>
                <th scope="col" className="n">
                  <Term k="falseAlarm">False alarms</Term>
                </th>
                <th scope="col" className="n">
                  Missed
                </th>
                <th scope="col" className="n">
                  Ahead by
                </th>
                <th scope="col" className="n">
                  <Term k="deskBill">Bill</Term>
                </th>
              </tr>
            </thead>
            <tbody>
              {desk.spec.readers.map((r) => {
                const g = desk.grades.find((x) => x.reader === r.id);
                return (
                  <tr key={r.id}>
                    <th scope="row">{r.name}</th>
                    <td className="n num">{g?.right ?? 0}</td>
                    <td className={`n num${g?.wrong ? ' down' : ''}`}>{g?.wrong ?? 0}</td>
                    <td className={`n num${g?.falseAlarms ? ' down' : ''}`}>{g?.falseAlarms ?? 0}</td>
                    <td className="n num">{g?.missed ?? 0}</td>
                    <td className="n num">
                      {g?.right ? plural(Math.round(g.leadTicksX10 / 10), 'tick') : 'no calls'}
                    </td>
                    <td className="n num">{dollars(Math.round((g?.bill ?? 0) / UNITS))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {fundingShown(run) && (
        <p className="res-insight res-practice">
          <Explain>{practiceWords(run)!.long}</Explain>
        </p>
      )}
      {desk && desk.unread > 0 && (
        <p className="res-verdict fix">
          <span className="light" data-status="fix" aria-hidden="true">
            !
          </span>
          {plural(desk.unread, 'item')} went unread by a language model.{' '}
          {desk.error ?? 'Its reader sent nothing for them.'}
        </p>
      )}
      {stories.length > 0 && (
        <details className="fund-stories">
          <summary>
            See what each story about {symbol} did to the price ({stories.length})
          </summary>
          <table className="fund-table">
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Story</th>
                <th scope="col">What it did</th>
                <th scope="col" className="n">
                  Your desk said
                </th>
              </tr>
            </thead>
            <tbody>
              {stories.map((item) => {
                const said = reads.get(item.id) ?? [];
                const dir = item.truth?.dir ?? 0;
                const fooled = said.some((rd) => rd.score !== 0 && Math.sign(rd.score) !== dir);
                return (
                  <tr key={item.id} className={fooled ? 'fooled' : undefined}>
                    <td className="num">{clock(item.tick)}</td>
                    <td>
                      <span className="story-source">{SOURCES[item.source].name}</span> {item.headline}
                    </td>
                    <td className={dir > 0 ? 'up' : dir < 0 ? 'down' : 'flat'}>{truthText(item)}</td>
                    <td className="n">
                      {said.length ? (
                        said.map((rd) => <Verdict key={rd.reader} rd={rd} />)
                      ) : (
                        <span className="verdict-none">nothing</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </details>
      )}
    </section>
  );
}
