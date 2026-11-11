/**
 * One symbol's day, opened from its tile on the Live screen's price board: a grid of panels (the
 * day's price, its numbers, the market beside it, its headlines, the last 15 minutes, its biggest
 * moves, its trading volume and its spread). The player arranges the grid: a panel is dragged by its
 * grip, made bigger or smaller, hidden, or brought back from the Panels menu. The layout is kept with
 * the game's settings.
 */
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { etTime, type Pulse } from '../screens/PulseBoard.tsx';
import { useStore } from '../store.ts';
import '../styles/market.css';
import { Explain } from '../ui/Explain.tsx';
import { InfoDot, type TipInfo } from '../ui/Tip.tsx';
import { BarChart, LineChart } from './charts.tsx';
import {
  benchmarkOf,
  count,
  type SymbolDetail as Detail,
  type Headline,
  minuteClock,
  NAMES,
  newsTime,
  pctChange,
  usd,
  usdChange,
  useSymbolDetail,
  weekday,
} from './market.ts';

type Size = 'small' | 'wide' | 'tall' | 'big' | 'full';
/** The order the size button steps through. */
const SIZES: Size[] = ['small', 'wide', 'big', 'full', 'tall'];
const SIZE_WORD: Record<Size, string> = {
  small: 'Small',
  wide: 'Wide',
  tall: 'Tall',
  big: 'Big',
  full: 'Full width',
};

type PanelId = 'price' | 'numbers' | 'market' | 'news' | 'seconds' | 'moves' | 'volume' | 'spread';
interface Slot {
  id: PanelId;
  size: Size;
}

const DEFAULT_LAYOUT: Slot[] = [
  { id: 'price', size: 'big' },
  { id: 'numbers', size: 'wide' },
  { id: 'market', size: 'wide' },
  { id: 'news', size: 'tall' },
  { id: 'seconds', size: 'wide' },
  { id: 'moves', size: 'small' },
  { id: 'volume', size: 'wide' },
  { id: 'spread', size: 'small' },
];

/** What a panel draws from. */
interface Ctx {
  sym: string;
  detail: Detail;
  /** The benchmark's day (SPY, or QQQ for SPY), when the server has it. */
  bench: Detail | null;
  pulses: Pulse[];
}

interface Panel {
  title: string;
  about: TipInfo;
  body(c: Ctx): ReactNode;
}

/** Ticks on the hour, as minutes from 09:30. */
function hourTicks(first: number, last: number): number[] {
  const out: number[] = [];
  for (let m = 30; m <= last; m += 60) if (m >= first) out.push(m);
  return out;
}

const hourLabel = (m: number) => minuteClock(m).replace(/^0/, '');
const shortUsd = (u: number) => `$${(u / 10_000).toFixed(u >= 1_000_000 ? 0 : 2)}`;

function Note({ children }: { children: string }) {
  return (
    <p className="mk-note">
      <Explain>{children}</Explain>
    </p>
  );
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: number }) {
  return (
    <div className="mk-tile">
      <span className="mk-tile-label">
        <Explain>{label}</Explain>
      </span>
      <span className={`mk-tile-value num${tone ? (tone > 0 ? ' up' : ' down') : ''}`}>{value}</span>
      {sub && (
        <span className="mk-tile-sub">
          <Explain>{sub}</Explain>
        </span>
      )}
    </div>
  );
}

/** The last trade of each second for a symbol, its bid and its offer, carried over empty seconds. */
function seconds(pulses: Pulse[], sym: string) {
  const j = pulses.at(-1)?.rows.findIndex((r) => r.sym === sym) ?? -1;
  const xs: number[] = [];
  const px: number[] = [];
  const lo: number[] = [];
  const hi: number[] = [];
  let shares = 0;
  if (j < 0) return { xs, px, lo, hi, shares };
  let last = 0;
  let bid = 0;
  let ask = 0;
  for (const p of pulses) {
    const r = p.rows[j];
    if (!r) continue;
    if (r.last > 0) last = r.last;
    if (r.bid > 0) bid = r.bid;
    if (r.ask > 0) ask = r.ask;
    shares += r.vol;
    const price = last || (bid && ask ? Math.round((bid + ask) / 2) : 0);
    if (!price) continue;
    xs.push(p.sec);
    px.push(price);
    // A side that has walked far from the price (as after the close) would flatten the chart: leave it out.
    const near = (q: number) => q > 0 && Math.abs(q / price - 1) < 0.01;
    lo.push(near(bid) ? bid : price);
    hi.push(near(ask) ? ask : price);
  }
  return { xs, px, lo, hi, shares };
}

/** When a headline came out, in minutes from the session's 09:30 open, or null on another day. */
function etMinute(at: string, date: string): number | null {
  const d = new Date(at);
  if (d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }) !== date) return null;
  const [h, m] = d
    .toLocaleTimeString('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit' })
    .split(':')
    .map(Number);
  return h! * 60 + m! - (9 * 60 + 30);
}

/** The one-minute moves of the day, biggest first, each with the latest headline in the 15 minutes before it. */
function bigMoves(c: Ctx, n: number) {
  const { m, c: close } = c.detail.bars;
  const moves: { i: number; bp: number }[] = [];
  for (let i = 1; i < m.length; i++) {
    if (close[i - 1]) moves.push({ i, bp: (close[i]! / close[i - 1]! - 1) * 10_000 });
  }
  moves.sort((a, b) => Math.abs(b.bp) - Math.abs(a.bp));
  const timed = c.detail.news.map((h) => ({ h, at: etMinute(h.at, c.detail.summary.date) }));
  return moves.slice(0, n).map((mv) => {
    const end = m[mv.i]! + 1;
    // The news is newest first: the first one inside the window is the latest before the move.
    const before = timed.find((t) => t.at !== null && t.at <= end && t.at >= end - 15)?.h;
    return { ...mv, minute: m[mv.i]!, before };
  });
}

const PANELS: Record<PanelId, Panel> = {
  price: {
    title: 'Today’s price',
    about: {
      title: 'Today’s price',
      what: 'The last trade of every minute of the session, with the day’s VWAP and the previous close for scale.',
      try: 'Point along the line to read any minute.',
    },
    body: ({ detail }) => {
      const { bars, summary: s } = detail;
      // The VWAP drawn is the day's so far at each minute, not the minute's own.
      let num = 0;
      let den = 0;
      const vwap = bars.vwap.map((v, i) => {
        num += v * bars.v[i]!;
        den += bars.v[i]!;
        return den > 0 ? num / den : null;
      });
      const levels = s.prevClose
        ? [
            {
              value: s.prevClose,
              cls: 'mk-prev',
              label: `${weekday(s.prevDate!)}’s close ${usd(s.prevClose)}`,
            },
          ]
        : [];
      return (
        <>
          <LineChart
            label={`${s.sym} through the day`}
            xs={bars.m}
            lines={[
              { values: vwap, cls: 'mk-vwap' },
              { values: bars.c, cls: 'mk-px' },
            ]}
            levels={levels}
            fmtY={shortUsd}
            fmtX={hourLabel}
            xTicks={hourTicks(bars.m[0] ?? 0, bars.m.at(-1) ?? 0)}
            readout={(i) =>
              `${minuteClock(bars.m[i]!)}  ${usd(bars.c[i]!)}${s.prevClose ? `  ${pctChange(bars.c[i]! - s.prevClose, s.prevClose)}` : ''}`
            }
          />
          <p className="mk-key">
            <span className="mk-key-px">Price</span>
            <span className="mk-key-vwap">
              <Explain>VWAP</Explain>
            </span>
            {s.prevClose && <span className="mk-key-prev">Previous close</span>}
          </p>
        </>
      );
    },
  },
  numbers: {
    title: 'The day in numbers',
    about: {
      title: 'The day in numbers',
      what: 'The session so far, from the recording on this computer. Shares and trades are counted on IEX alone, a few percent of all US trading.',
    },
    body: ({ detail: { summary: s } }) => {
      const sinceClose = s.prevClose ? s.last - s.prevClose : 0;
      const fromVwap = s.vwap ? s.last - s.vwap : 0;
      return (
        <div className="mk-tiles">
          <Tile
            label="Last trade"
            value={usd(s.last)}
            sub={`in the ${minuteClock(s.lastMinute)} ET minute`}
          />
          {s.prevClose ? (
            <Tile
              label="Since the previous close"
              value={pctChange(sinceClose, s.prevClose)}
              sub={`${usdChange(sinceClose)} from ${usd(s.prevClose)}`}
              tone={Math.sign(sinceClose)}
            />
          ) : null}
          <Tile
            label="Since the open"
            value={pctChange(s.last - s.open, s.open)}
            sub={`opened at ${usd(s.open)}`}
            tone={Math.sign(s.last - s.open)}
          />
          <Tile label="Day’s high" value={usd(s.high)} />
          <Tile label="Day’s low" value={usd(s.low)} />
          <Tile
            label="Low to high"
            value={pctChange(s.high - s.low, s.low).replace('+', '')}
            sub="how far the price ranged"
          />
          <Tile
            label="VWAP"
            value={usd(s.vwap)}
            sub={`the price is ${pctChange(Math.abs(fromVwap), s.vwap).replace('+', '')} ${fromVwap >= 0 ? 'above' : 'below'} it`}
          />
          <Tile label="Shares traded on IEX" value={count(s.volume)} />
          <Tile
            label="Trades on IEX"
            value={count(s.trades)}
            sub={s.trades ? `${Math.round(s.volume / s.trades)} shares each, on average` : undefined}
          />
          <Tile
            label="Typical spread"
            value={`${s.spreadBp.toFixed(1)} bp`}
            sub={`about ${((s.spreadBp / 10_000) * (s.last / 100)).toFixed(1)}¢ a share at today’s price`}
          />
          <Tile
            label="Typical one-minute move"
            value={`${s.moveBp.toFixed(1)} bp`}
            sub="one standard deviation"
          />
        </div>
      );
    },
  },
  market: {
    title: 'Against the market',
    about: {
      title: 'Against the market',
      what: 'How far each has moved since its first trade of the day, in percent: this symbol beside a fund that stands in for the whole market.',
      why: 'A stock that only follows the market tells you about the market. Where the lines part, something about this company moved it.',
    },
    body: ({ sym, detail, bench }) => {
      const other = benchmarkOf(sym);
      if (!bench)
        return <Note>{`The day of ${other} is not recorded, so there is nothing to compare with.`}</Note>;
      const base = detail.bars.c[0]!;
      const theirs = new Map(bench.bars.m.map((m, i) => [m, bench.bars.c[i]!]));
      const theirBase = bench.bars.c[0]!;
      const mine = detail.bars.c.map((v) => (v / base - 1) * 100);
      const them = detail.bars.m.map((m) => {
        const v = theirs.get(m);
        return v ? (v / theirBase - 1) * 100 : null;
      });
      // The chart draws percentages above zero only, so both are lifted by the same amount.
      const lift = 100;
      const a = detail.summary;
      const b = bench.summary;
      const aDay = (a.last / base - 1) * 100;
      const bDay = (b.last / theirBase - 1) * 100;
      const gap = aDay - bDay;
      return (
        <>
          <LineChart
            label={`${sym} against ${other}`}
            xs={detail.bars.m}
            lines={[
              { values: them.map((v) => (v === null ? null : v + lift)), cls: 'mk-bench' },
              { values: mine.map((v) => v + lift), cls: 'mk-px' },
            ]}
            levels={[{ value: lift, cls: 'mk-zero', label: 'the first trade' }]}
            fmtY={(v) => `${v - lift > 0 ? '+' : ''}${(v - lift).toFixed(1)}%`}
            fmtX={hourLabel}
            xTicks={hourTicks(detail.bars.m[0] ?? 0, detail.bars.m.at(-1) ?? 0)}
            readout={(i) =>
              `${minuteClock(detail.bars.m[i]!)}  ${sym} ${mine[i]!.toFixed(2)}%  ${other} ${them[i] === null ? '–' : `${them[i]!.toFixed(2)}%`}`
            }
          />
          <p className="mk-key">
            <span className="mk-key-px">{sym}</span>
            <span className="mk-key-bench">{other}</span>
            <span>
              {Math.abs(gap) < 0.05
                ? 'Moving with the market.'
                : `${Math.abs(gap).toFixed(2)} points ${gap > 0 ? 'better' : 'worse'} than ${other} today.`}
            </span>
          </p>
        </>
      );
    },
  },
  news: {
    title: 'Headlines',
    about: {
      title: 'Headlines',
      what: 'The newest stories tagged with this symbol, newest first, from the news archive on this computer.',
      why: 'News is one reason a price moves. Compare the times here with the moves on the price chart.',
    },
    body: ({ sym, detail }) =>
      detail.news.length === 0 ? (
        <Note>{`No headlines tagged with ${sym} in the last few days of the archive.`}</Note>
      ) : (
        <>
          <ol className="mk-news">
            {detail.news.map((h) => (
              <NewsItem key={h.id} h={h} date={detail.summary.date} />
            ))}
          </ol>
          <p className="mk-src">
            {detail.newsFrom === 'archive'
              ? 'From the news archive on this computer.'
              : 'From the news archive on this computer, and the newest from the market-data vendor.'}
          </p>
        </>
      ),
  },
  seconds: {
    title: 'The last 15 minutes',
    about: {
      title: 'The last 15 minutes',
      what: 'Second by second: the last trade, with the best bid and offer around it as a band.',
      why: 'A wide band means a wide spread: trading straight away costs more.',
    },
    body: ({ sym, pulses }) => {
      const s = seconds(pulses, sym);
      if (s.xs.length < 2) return <Note>The last 15 minutes fill in while the feed is recording.</Note>;
      const step = 300;
      const ticks: number[] = [];
      for (let t = Math.ceil(s.xs[0]! / step) * step; t <= s.xs.at(-1)!; t += step) ticks.push(t);
      return (
        <>
          <LineChart
            label={`${sym} by the second`}
            xs={s.xs}
            band={{ lo: s.lo, hi: s.hi }}
            lines={[{ values: s.px, cls: 'mk-px' }]}
            fmtY={(v) => `$${(v / 10_000).toFixed(2)}`}
            fmtX={(t) => etTime(t).slice(0, 5)}
            xTicks={ticks}
            readout={(i) => `${etTime(s.xs[i]!)}  ${usd(s.px[i]!)}`}
          />
          <Note>{`${count(s.shares)} shares on IEX in these 15 minutes. The band is the best bid and offer.`}</Note>
        </>
      );
    },
  },
  moves: {
    title: 'Biggest moves',
    about: {
      title: 'Biggest moves',
      what: 'The day’s largest one-minute changes in price, each with the latest headline from the 15 minutes before it, if there was one.',
      why: 'A big move just after a headline may have been the news. One with no headline may have been a large order.',
    },
    body: (c) => (
      <ol className="mk-moves">
        {bigMoves(c, 6).map((mv) => (
          <li key={mv.minute}>
            <span className="mk-move-time num">{minuteClock(mv.minute)}</span>
            <span className={`mk-move-size num ${mv.bp > 0 ? 'up' : 'down'}`}>
              {mv.bp > 0 ? '+' : '−'}
              {Math.abs(mv.bp).toFixed(1)} bp
            </span>
            <span className="mk-move-why">
              {mv.before ? mv.before.headline : 'No headline in the 15 minutes before'}
            </span>
          </li>
        ))}
      </ol>
    ),
  },
  volume: {
    title: 'Trading volume by the minute',
    about: {
      title: 'Trading volume by the minute',
      what: 'Shares traded on IEX in each minute of the session. The busiest minute is marked.',
      why: 'Trading is heaviest just after the open and just before the close. A burst in between usually has a reason.',
    },
    body: ({ detail: { bars } }) => {
      let busy = 0;
      bars.v.forEach((v, i) => {
        if (v > bars.v[busy]!) busy = i;
      });
      return (
        <>
          <BarChart
            label="Shares by the minute"
            xs={bars.m}
            values={bars.v}
            mark={busy}
            fmtY={(v) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(Math.round(v)))}
            fmtX={hourLabel}
            xTicks={hourTicks(bars.m[0] ?? 0, bars.m.at(-1) ?? 0)}
            readout={(i) => `${minuteClock(bars.m[i]!)}  ${count(bars.v[i]!)} shares`}
          />
          <Note>
            {`Busiest: ${count(bars.v[busy] ?? 0)} shares at ${minuteClock(bars.m[busy] ?? 0)} ET${bars.m[busy] === 389 ? ', the last minute, when the closing auction trades' : ''}.`}
          </Note>
        </>
      );
    },
  },
  spread: {
    title: 'Spread through the day',
    about: {
      title: 'Spread through the day',
      what: 'The typical gap between the best bid and the best offer in each minute, in basis points of the price.',
      why: 'It is what trading straight away costs. It is widest at the open, while prices settle.',
    },
    body: ({ detail: { bars } }) => {
      const bp = bars.spread.map((g, i) => (g > 0 && bars.c[i]! > 0 ? (g / bars.c[i]!) * 10_000 : null));
      return (
        <LineChart
          label="Spread by the minute"
          xs={bars.m}
          lines={[{ values: bp, cls: 'mk-spread' }]}
          fmtY={(v) => `${v.toFixed(v < 10 ? 1 : 0)} bp`}
          fmtX={hourLabel}
          xTicks={hourTicks(bars.m[0] ?? 0, bars.m.at(-1) ?? 0).filter((_, i) => i % 2 === 0)}
          readout={(i) => `${minuteClock(bars.m[i]!)}  ${bp[i] === null ? '–' : `${bp[i]!.toFixed(1)} bp`}`}
        />
      );
    },
  },
};

function NewsItem({ h, date }: { h: Headline; date: string }) {
  return (
    <li>
      <span className="mk-news-meta">
        <span className="num">{newsTime(h.at, date)}</span>
        {h.source && <span>{h.source}</span>}
        {h.also.length > 0 && <span>also {h.also.slice(0, 4).join(', ')}</span>}
      </span>
      {h.url ? (
        <a className="mk-news-head" href={h.url} target="_blank" rel="noopener noreferrer">
          {h.headline}
        </a>
      ) : (
        <span className="mk-news-head">{h.headline}</span>
      )}
      {h.summary && <span className="mk-news-sum">{h.summary}</span>}
    </li>
  );
}

const isPanel = (id: string): id is PanelId => id in PANELS;
const isSize = (size: string): size is Size => (SIZES as string[]).includes(size);

/** The saved layout, with anything a newer or older game does not know left out. */
function useLayout(): [Slot[], (next: Slot[] | null) => void] {
  const saved = useStore((s) => s.prefs.market);
  const setPrefs = useStore((s) => s.setPrefs);
  const layout = saved ? saved.filter((s): s is Slot => isPanel(s.id) && isSize(s.size)) : DEFAULT_LAYOUT;
  return [layout, (next) => setPrefs({ market: next ?? undefined })];
}

function PanelBox({ slot, ctx, onSize, onHide }: { slot: Slot; ctx: Ctx; onSize(): void; onHide(): void }) {
  const p = PANELS[slot.id];
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: slot.id });
  return (
    <section
      ref={setNodeRef}
      className="mk-panel"
      data-size={slot.size}
      data-panel={slot.id}
      data-dragging={isDragging || undefined}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      aria-label={p.title}
    >
      <header className="mk-panel-head">
        <button
          type="button"
          className="mk-grip"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Move ${p.title}: drag it, or press Space and use the arrow keys`}
          title="Drag to move"
        >
          <svg viewBox="0 0 10 16" aria-hidden="true">
            {[3, 8, 13].flatMap((y) => [
              <circle key={`a${y}`} cx="3" cy={y} r="1.3" />,
              <circle key={`b${y}`} cx="7" cy={y} r="1.3" />,
            ])}
          </svg>
        </button>
        <h4>{p.title}</h4>
        <InfoDot info={p.about} />
        <button
          type="button"
          className="mk-panel-btn mk-size"
          onClick={onSize}
          title="Change its size"
          aria-label={`Size of ${p.title}: ${SIZE_WORD[slot.size]}. Press for the next size.`}
        >
          {SIZE_WORD[slot.size]}
        </button>
        <button
          type="button"
          className="mk-panel-btn mk-hide"
          onClick={onHide}
          aria-label={`Hide ${p.title}`}
          title="Hide"
        >
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" strokeWidth="1.6" />
          </svg>
        </button>
      </header>
      <div className="mk-panel-body">{p.body(ctx)}</div>
    </section>
  );
}

/** Show or hide each panel, and put the grid back as it began. */
function PanelsMenu({ layout, set }: { layout: Slot[]; set(next: Slot[] | null): void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const press = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', press, true);
    return () => window.removeEventListener('pointerdown', press, true);
  }, [open]);
  const shown = new Set(layout.map((s) => s.id));
  const toggle = (id: PanelId) =>
    set(
      shown.has(id)
        ? layout.filter((s) => s.id !== id)
        : [...layout, DEFAULT_LAYOUT.find((s) => s.id === id) ?? { id, size: 'small' }],
    );
  return (
    <div className="mk-menu-wrap" ref={box}>
      <button
        type="button"
        className="btn mk-panels-btn"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        Panels
      </button>
      {open && (
        <fieldset className="mk-menu">
          <legend className="sr-only">Panels to show</legend>
          {(Object.keys(PANELS) as PanelId[]).map((id) => (
            <label key={id} className="mk-menu-row">
              <input type="checkbox" checked={shown.has(id)} onChange={() => toggle(id)} />
              {PANELS[id].title}
            </label>
          ))}
          <button
            type="button"
            className="btn btn-quiet mk-reset"
            onClick={() => {
              set(null);
              setOpen(false);
            }}
          >
            Reset the layout
          </button>
        </fieldset>
      )}
    </div>
  );
}

export function SymbolDetail({
  sym,
  pulses,
  chosen,
  canChoose,
  sessionOn,
  onChoose,
  onClose,
}: {
  sym: string;
  pulses: Pulse[];
  /** The symbol a locked-in bot would trade. */
  chosen: string;
  /** This symbol can be chosen for the lock-in. */
  canChoose: boolean;
  /** A session is playing in the pit behind this view. */
  sessionOn: boolean;
  onChoose(): void;
  onClose(): void;
}) {
  const state = useSymbolDetail(sym);
  const [layout, setLayout] = useLayout();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = layout.findIndex((s) => s.id === active.id);
    const to = layout.findIndex((s) => s.id === over.id);
    if (from >= 0 && to >= 0) setLayout(arrayMove(layout, from, to));
  };
  const s = state.kind === 'ready' ? state.detail.summary : null;
  const change = s?.prevClose ? s.last - s.prevClose : null;

  return (
    <section id="market-detail" className="mk" aria-label={`${sym} in detail`}>
      <header className="mk-head">
        <h3>{sym}</h3>
        <span className="mk-name">{NAMES[sym] ?? 'a US stock'}</span>
        {s && <span className="mk-last num">{usd(s.last)}</span>}
        {s && change !== null && (
          <span className={`mk-change num ${change > 0 ? 'up' : change < 0 ? 'down' : ''}`}>
            {usdChange(change)} ({pctChange(change, s.prevClose!)}) since {weekday(s.prevDate!)}’s close
          </span>
        )}
        {s && (
          <span className="mk-day">
            Recorded {weekday(s.date)} {s.date}
            {sessionOn ? '. The session carries on behind this view.' : ''}
          </span>
        )}
        <div className="mk-tools">
          {canChoose &&
            (chosen === sym ? (
              <span className="mk-chosen">The bot you lock in trades {sym}</span>
            ) : (
              <button type="button" className="btn" onClick={onChoose}>
                Trade {sym} when locked in
              </button>
            ))}
          <PanelsMenu layout={layout} set={setLayout} />
          <button type="button" className="btn btn-quiet mk-close" onClick={onClose}>
            Close
          </button>
        </div>
      </header>
      {state.kind === 'loading' && <p className="mk-empty">Reading the day of {sym}…</p>}
      {state.kind === 'missing' && (
        <p className="mk-empty">
          The game server has no recorded day for {sym} yet. Days are recorded while the feed runs in US
          market hours, and a server started before this view was added needs a restart to answer.
        </p>
      )}
      {state.kind === 'ready' && (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={layout.map((s) => s.id)} strategy={rectSortingStrategy}>
            <div className="mk-grid">
              {layout.map((slot) => (
                <PanelBox
                  key={slot.id}
                  slot={slot}
                  ctx={{ sym, detail: state.detail, bench: state.market, pulses }}
                  onSize={() =>
                    setLayout(
                      layout.map((x) =>
                        x.id === slot.id
                          ? { ...x, size: SIZES[(SIZES.indexOf(x.size) + 1) % SIZES.length]! }
                          : x,
                      ),
                    )
                  }
                  onHide={() => setLayout(layout.filter((x) => x.id !== slot.id))}
                />
              ))}
              {layout.length === 0 && (
                <p className="mk-empty">Every panel is hidden. Bring them back from the Panels menu.</p>
              )}
            </div>
          </SortableContext>
        </DndContext>
      )}
    </section>
  );
}
