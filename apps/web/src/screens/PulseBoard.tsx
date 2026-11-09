/**
 * Prices by the second: one cell per symbol on the live feed, updated every
 * second from the server's pulse. The game itself trades on 5-second frames;
 * this board is for watching the real market move underneath it.
 */
import { useMemo } from 'react';

export interface PulseRow {
  sym: string;
  last: number;
  bid: number;
  ask: number;
  vol: number;
  trades: number;
  quotes: number;
}

export interface Pulse {
  sec: number;
  rows: PulseRow[];
}

export interface FeedInfo {
  kind: 'iex' | 'fake';
  date: string;
  symbols: string[];
  open: string;
  close: string;
  status: 'running' | 'stopped';
  sealed: number;
  sessionTicks: number;
}

/** Seconds of history drawn in each cell. */
const SPAN = 120;

const usd = (u: number) => (u / 10_000).toFixed(2);

export const etTime = (sec: number) =>
  new Date(sec * 1_000).toLocaleTimeString('en-US', {
    timeZone: 'America/New_York',
    hour12: false,
  });

function priceOf(r: PulseRow): number {
  if (r.last > 0) return r.last;
  return r.bid > 0 && r.ask > 0 ? Math.round((r.bid + r.ask) / 2) : 0;
}

function Spark({ values }: { values: number[] }) {
  const pts = values.filter((v) => v > 0);
  if (pts.length < 2) return <svg className="pulse-spark" viewBox={`0 0 ${SPAN} 28`} aria-hidden="true" />;
  const lo = Math.min(...pts);
  const hi = Math.max(...pts);
  const x0 = SPAN - values.length;
  const d = values
    .map((v, i) => {
      if (v <= 0) return null;
      const y = hi === lo ? 14 : 26 - ((v - lo) / (hi - lo)) * 24;
      return `${x0 + i},${y.toFixed(1)}`;
    })
    .filter(Boolean)
    .join(' ');
  return (
    <svg className="pulse-spark" viewBox={`0 0 ${SPAN} 28`} preserveAspectRatio="none" aria-hidden="true">
      <polyline className="pulse-line" points={d} />
    </svg>
  );
}

interface Props {
  pulses: Pulse[];
  feed: FeedInfo | null;
  /** The symbol your bot trades (drawn in gold). */
  focus: string;
  onFocus: (sym: string) => void;
}

export function PulseBoard({ pulses, feed, focus, onFocus }: Props) {
  const latest = pulses.at(-1) ?? null;
  const cells = useMemo(() => {
    if (!latest) return [];
    const recent = pulses.slice(-SPAN);
    return latest.rows.map((r, j) => {
      const series = recent.map((p) => priceOf(p.rows[j]!));
      const first = pulses.find((p) => priceOf(p.rows[j]!) > 0);
      const prev = recent.length > 1 ? priceOf(recent[recent.length - 2]!.rows[j]!) : 0;
      const px = priceOf(r);
      return {
        row: r,
        px,
        series,
        change: first && px ? px - priceOf(first.rows[j]!) : 0,
        tick: prev && px ? Math.sign(px - prev) : 0,
      };
    });
  }, [pulses, latest]);

  if (!latest) {
    return (
      <section className="pulse-board pulse-waiting" aria-label="Prices by the second">
        <p>
          {feed?.status === 'running'
            ? 'Connected to the feed. The first prices arrive within a few seconds…'
            : 'No live prices yet.'}
        </p>
      </section>
    );
  }

  const since = etTime(pulses.find((p) => p.rows.some((r) => priceOf(r) > 0))?.sec ?? latest.sec).slice(0, 5);
  return (
    <section className="pulse-board" aria-label="Prices by the second">
      <header className="pulse-head">
        <h3>Prices by the second</h3>
        <span className="pulse-meta">{feed?.kind === 'fake' ? 'Alpaca test stream' : 'Live IEX feed'}</span>
        <span className="pulse-meta">Change since {since} ET</span>
        <span className="pulse-clock num" aria-live="off">
          {etTime(latest.sec)} ET
        </span>
      </header>
      <ul className="pulse-cells">
        {cells.map(({ row, px, series, change, tick }) => (
          <li key={row.sym}>
            <button
              type="button"
              className={`pulse-cell${row.sym === focus ? ' focus' : ''}`}
              data-tick={tick > 0 ? 'up' : tick < 0 ? 'down' : 'flat'}
              onClick={() => onFocus(row.sym)}
              aria-pressed={row.sym === focus}
              aria-label={`${row.sym} ${px ? `$${usd(px)}` : 'no price yet'}, ${change >= 0 ? 'up' : 'down'} ${usd(Math.abs(change))} dollars`}
            >
              <span className="pulse-sym">{row.sym}</span>
              <span className="pulse-px num">{px ? usd(px) : '—'}</span>
              <span className={`pulse-chg num ${change > 0 ? 'up' : change < 0 ? 'down' : ''}`}>
                {change > 0 ? '+' : change < 0 ? '−' : ''}
                {usd(Math.abs(change))}
              </span>
              <Spark values={series} />
              <span className="pulse-quote num">
                {row.bid > 0 ? usd(row.bid) : '—'} × {row.ask > 0 ? usd(row.ask) : '—'}
              </span>
              <span className="pulse-act num" title="Shares traded on IEX in the last second">
                {row.vol > 0 ? `${row.vol.toLocaleString('en-US')} sh/s` : 'quiet'}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
