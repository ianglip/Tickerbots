/**
 * Small, honest charts. Each one answers a single question at a glance and
 * moves when the player's choice moves it (bars ease to their new size).
 * Blue = helps you, vermilion = hurts you, gold = you, grey ticks = the version
 * you are comparing against.
 */
import type { ReactNode } from 'react';
import { dollars, signedDollars } from './format.ts';

const STEP = 10;
const BAR = 7;

/**
 * One bar per day around a zero line. `base` draws a grey tick per day at the
 * comparison version's value, so every day shows its own before/after.
 */
export function DayBars({
  values,
  base,
  threshold,
  height = 64,
  label,
  tone = 'signed',
}: {
  values: readonly number[];
  base?: readonly number[] | null;
  threshold?: number | null;
  height?: number;
  label: string;
  tone?: 'signed' | 'you';
}) {
  const n = Math.max(1, values.length);
  const all = [0, ...values, ...(base ?? []), ...(threshold == null ? [] : [threshold])];
  const hi = Math.max(...all);
  const lo = Math.min(...all);
  const span = hi - lo || 1;
  const pad = 3;
  const y = (v: number) => pad + ((height - 2 * pad) * (hi - v)) / span;
  const y0 = y(0);
  return (
    <svg
      className="chart day-bars"
      viewBox={`0 0 ${n * STEP} ${height}`}
      preserveAspectRatio="none"
      height={height}
      role="img"
      aria-label={label}
    >
      {values.map((v, k) => {
        const top = Math.min(y(v), y0);
        const h = Math.max(1, Math.abs(y(v) - y0));
        const cls = tone === 'you' ? 'you' : v >= 0 ? 'up' : 'down';
        return (
          <rect
            // biome-ignore lint/suspicious/noArrayIndexKey: days are positional and stable
            key={k}
            className={`bar ${cls}`}
            x={k * STEP + (STEP - BAR) / 2}
            width={BAR}
            y={top}
            height={h}
            style={{ y: top, height: h }}
          />
        );
      })}
      <line className="zero" x1={0} x2={n * STEP} y1={y0} y2={y0} vectorEffect="non-scaling-stroke" />
      {base?.map((v, k) => (
        <line
          // biome-ignore lint/suspicious/noArrayIndexKey: days are positional and stable
          key={k}
          className="ghost"
          x1={k * STEP + 0.5}
          x2={k * STEP + STEP - 0.5}
          y1={y(v)}
          y2={y(v)}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {threshold != null && (
        <line
          className="threshold"
          x1={0}
          x2={n * STEP}
          y1={y(threshold)}
          y2={y(threshold)}
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}

export interface SplitRow {
  key: string;
  label: ReactNode;
  value: number;
  /** The comparison version's value: drawn as a grey tick. */
  base?: number | null;
}

/** Diverging bars around zero, one row per source of profit or cost. */
export function SplitBars({
  rows,
  format = dollars,
}: {
  rows: readonly SplitRow[];
  format?: (n: number) => string;
}) {
  const max = Math.max(1, ...rows.flatMap((r) => [Math.abs(r.value), Math.abs(r.base ?? 0)]));
  return (
    <div className="split-bars">
      {rows.map((r) => {
        const w = (50 * Math.abs(r.value)) / max;
        const left = r.value >= 0 ? 50 : 50 - w;
        const ghost = r.base == null ? null : 50 + (50 * r.base) / max;
        return (
          <div className="split-bar" key={r.key}>
            <span className="sb-label">{r.label}</span>
            <span className="sb-track" aria-hidden="true">
              <span className="sb-zero" />
              <span
                className={`sb-fill ${r.value >= 0 ? 'up' : 'down'}`}
                style={{ left: `${left}%`, width: `${w}%` }}
              />
              {ghost !== null && <span className="sb-ghost" style={{ left: `${ghost}%` }} />}
            </span>
            <span className="sb-val">{format(r.value)}</span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * A bridge (waterfall) from $0 to the final score: each row starts where the
 * previous one ended, so you can see what built the result and what ate it.
 */
export function Bridge({
  steps,
  total,
  format = signedDollars,
}: {
  steps: readonly SplitRow[];
  total: { label: ReactNode; value: number };
  format?: (n: number) => string;
}) {
  const ends: number[] = [];
  let run = 0;
  for (const s of steps) {
    run += s.value;
    ends.push(run);
  }
  const lo = Math.min(0, ...ends, total.value);
  const hi = Math.max(0, ...ends, total.value);
  const span = hi - lo || 1;
  const x = (v: number) => (100 * (v - lo)) / span;
  let from = 0;
  return (
    <div className="bridge">
      {steps.map((s) => {
        const to = from + s.value;
        const left = x(Math.min(from, to));
        const width = Math.max(0.4, Math.abs(x(to) - x(from)));
        from = to;
        return (
          <div className="bridge-row" key={s.key}>
            <span className="sb-label">{s.label}</span>
            <span className="sb-track" aria-hidden="true">
              <span className="sb-zero" style={{ left: `${x(0)}%` }} />
              <span
                className={`sb-fill ${s.value >= 0 ? 'up' : 'down'}`}
                style={{ left: `${left}%`, width: `${width}%` }}
              />
            </span>
            <span className="sb-val">{format(s.value)}</span>
          </div>
        );
      })}
      <div className="bridge-row total">
        <span className="sb-label">{total.label}</span>
        <span className="sb-track" aria-hidden="true">
          <span className="sb-zero" style={{ left: `${x(0)}%` }} />
          <span
            className="sb-fill you"
            style={{
              left: `${x(Math.min(0, total.value))}%`,
              width: `${Math.max(0.4, Math.abs(x(total.value) - x(0)))}%`,
            }}
          />
        </span>
        <span className="sb-val">{dollars(total.value)}</span>
      </div>
    </div>
  );
}

/** A horizontal gauge with an optional limit mark (a star's threshold, a cap). */
export function Meter({
  value,
  max,
  mark,
  tone = 'you',
  label,
}: {
  value: number;
  max: number;
  mark?: number | null;
  tone?: 'you' | 'up' | 'down';
  label: string;
}) {
  const pct = (v: number) => `${Math.max(0, Math.min(100, (100 * v) / Math.max(1e-9, max)))}%`;
  return (
    <div className="meter" role="img" aria-label={label}>
      <span className={`meter-fill ${tone === 'you' ? '' : tone}`} style={{ width: pct(value) }} />
      {mark != null && <span className="meter-mark" style={{ left: pct(mark) }} />}
    </div>
  );
}

/** Node slots: filled squares for tickets used, out of the level's budget. */
export function Slots({ used, budget }: { used: number; budget: number }) {
  const n = Math.max(used, budget);
  return (
    <span className="slots" aria-hidden="true">
      {Array.from({ length: n }, (_, k) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: slots are positional
        <span key={k} className={`slot${k < used ? (k >= budget ? ' over' : ' on') : ''}`} />
      ))}
    </span>
  );
}

/** A tiny line chart, e.g. an equity curve. */
export function Spark({
  values,
  height = 28,
  label,
  tone = 'you',
}: {
  values: readonly number[];
  height?: number;
  label: string;
  tone?: 'you' | 'up' | 'down' | 'muted';
}) {
  const n = values.length;
  if (n < 2) return <svg className="chart spark" height={height} role="img" aria-label={label} />;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const pts = values.map((v, k) => `${(100 * k) / (n - 1)},${height - 2 - ((height - 4) * (v - lo)) / span}`);
  return (
    <svg
      className={`chart spark ${tone}`}
      viewBox={`0 0 100 ${height}`}
      preserveAspectRatio="none"
      height={height}
      role="img"
      aria-label={label}
    >
      <polyline points={pts.join(' ')} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** ▲ +$410 in blue when the change helps, ▼ in vermilion when it hurts. */
export function Delta({
  value,
  format = signedDollars,
  better = 'up',
  flat = 'no change',
  epsilon = 0,
}: {
  value: number;
  format?: (n: number) => string;
  better?: 'up' | 'down';
  flat?: string;
  epsilon?: number;
}) {
  if (Math.abs(value) <= epsilon) return <span className="delta flat">{flat}</span>;
  const good = better === 'up' ? value > 0 : value < 0;
  return (
    <span className={`delta ${good ? 'good' : 'bad'}`}>
      <span aria-hidden="true">{value > 0 ? '▲' : '▼'}</span> {format(value)}
    </span>
  );
}
