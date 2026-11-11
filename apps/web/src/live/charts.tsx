/**
 * Small charts for the Live screen's detail panels: a line chart (with an optional band and level
 * lines) and a bar chart. Both fill the room their panel gives them, and pointing at one reads out the
 * value under the pointer.
 */
import { type PointerEvent, type RefObject, useLayoutEffect, useRef, useState } from 'react';

/** The size of an element, kept up to date as its panel is resized. */
function useSize<T extends HTMLElement>(): [RefObject<T | null>, number, number] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setSize({ w: Math.floor(r.width), h: Math.floor(r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size.w, size.h];
}

const LEFT = 58;
const RIGHT = 10;
const TOP = 10;
const BOTTOM = 20;

export interface Line {
  values: (number | null)[];
  /** A class from market.css: the colour and dash of the line. */
  cls: string;
}

export interface Level {
  value: number;
  cls: string;
  label: string;
}

interface Frame {
  xs: number[];
  fmtY: (v: number) => string;
  fmtX: (x: number) => string;
  xTicks: number[];
  /** What the pointer reads at index i. */
  readout?: (i: number) => string;
  label: string;
}

function niceTicks(lo: number, hi: number, n = 4): number[] {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(v);
  return out;
}

/** The index under the pointer, and the readout at it. */
function usePointer(xs: number[], x: (v: number) => number) {
  const [at, setAt] = useState<number | null>(null);
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    let best = -1;
    let gap = Number.POSITIVE_INFINITY;
    xs.forEach((v, i) => {
      const d = Math.abs(x(v) - px);
      if (d < gap) {
        gap = d;
        best = i;
      }
    });
    setAt(best >= 0 ? best : null);
  };
  return { at, move, leave: () => setAt(null) };
}

export function LineChart({
  lines,
  band,
  levels = [],
  ...f
}: Frame & { lines: Line[]; band?: { lo: number[]; hi: number[] }; levels?: Level[] }) {
  const [box, width, height] = useSize<HTMLDivElement>();
  const w = Math.max(0, width - LEFT - RIGHT);
  const h = Math.max(0, height - TOP - BOTTOM);
  const all = [
    ...lines.flatMap((l) => l.values.filter((v): v is number => v !== null && v > 0)),
    ...(band ? [...band.lo, ...band.hi].filter((v) => v > 0) : []),
    ...levels.map((l) => l.value),
  ];
  let lo = Math.min(...all);
  let hi = Math.max(...all);
  if (!Number.isFinite(lo)) {
    lo = 0;
    hi = 1;
  }
  const pad = (hi - lo) * 0.06 || Math.abs(hi) * 0.001 || 1;
  lo -= pad;
  hi += pad;
  const x0 = f.xs[0] ?? 0;
  const x1 = f.xs.at(-1) ?? 1;
  const x = (v: number) => LEFT + (x1 === x0 ? w / 2 : ((v - x0) / (x1 - x0)) * w);
  const y = (v: number) => TOP + h - ((v - lo) / (hi - lo)) * h;
  const pointer = usePointer(f.xs, x);
  const path = (values: (number | null)[]) => {
    let d = '';
    let pen = false;
    values.forEach((v, i) => {
      if (v === null || v <= 0) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${x(f.xs[i]!).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const bandPath = band
    ? `${band.hi.map((v, i) => `${i ? 'L' : 'M'}${x(f.xs[i]!).toFixed(1)},${y(v).toFixed(1)}`).join('')}${band.lo
        .map((v, i) => [i, v] as const)
        .reverse()
        .map(([i, v]) => `L${x(f.xs[i]!).toFixed(1)},${y(v).toFixed(1)}`)
        .join('')}Z`
    : '';
  return (
    <div className="mk-chart" ref={box}>
      {width > 0 && height > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={f.label}
          onPointerMove={pointer.move}
          onPointerLeave={pointer.leave}
        >
          {niceTicks(lo, hi).map((t) => (
            <g key={t} className="mk-gridline">
              <line x1={LEFT} x2={LEFT + w} y1={y(t)} y2={y(t)} />
              <text x={LEFT - 6} y={y(t) + 4} textAnchor="end">
                {f.fmtY(t)}
              </text>
            </g>
          ))}
          {f.xTicks.map((t) => (
            <text key={t} className="mk-axis" x={x(t)} y={height - 4} textAnchor="middle">
              {f.fmtX(t)}
            </text>
          ))}
          {band && <path className="mk-band" d={bandPath} />}
          {levels.map((l) => (
            <g key={l.label} className={`mk-level ${l.cls}`}>
              <line x1={LEFT} x2={LEFT + w} y1={y(l.value)} y2={y(l.value)} />
              <text x={LEFT + w - 4} y={y(l.value) - 4} textAnchor="end">
                {l.label}
              </text>
            </g>
          ))}
          {lines.map((l) => (
            <path key={l.cls} className={`mk-line ${l.cls}`} d={path(l.values)} />
          ))}
          {pointer.at !== null && f.readout && (
            <g className="mk-pointer">
              <line x1={x(f.xs[pointer.at]!)} x2={x(f.xs[pointer.at]!)} y1={TOP} y2={TOP + h} />
              <text
                x={Math.min(Math.max(x(f.xs[pointer.at]!), LEFT + 70), LEFT + w - 70)}
                y={TOP + 12}
                textAnchor="middle"
              >
                {f.readout(pointer.at)}
              </text>
            </g>
          )}
        </svg>
      )}
    </div>
  );
}

export function BarChart({ values, mark, ...f }: Frame & { values: number[]; mark?: number }) {
  const [box, width, height] = useSize<HTMLDivElement>();
  const w = Math.max(0, width - LEFT - RIGHT);
  const h = Math.max(0, height - TOP - BOTTOM);
  const hi = Math.max(1, ...values);
  const x0 = f.xs[0] ?? 0;
  const x1 = f.xs.at(-1) ?? 1;
  const step = w / Math.max(1, f.xs.length);
  const x = (v: number) => LEFT + (x1 === x0 ? w / 2 : ((v - x0) / (x1 - x0)) * (w - step)) + step / 2;
  const y = (v: number) => TOP + h - (v / hi) * h;
  const pointer = usePointer(f.xs, x);
  return (
    <div className="mk-chart" ref={box}>
      {width > 0 && height > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={f.label}
          onPointerMove={pointer.move}
          onPointerLeave={pointer.leave}
        >
          {niceTicks(0, hi, 3).map((t) => (
            <g key={t} className="mk-gridline">
              <line x1={LEFT} x2={LEFT + w} y1={y(t)} y2={y(t)} />
              <text x={LEFT - 6} y={y(t) + 4} textAnchor="end">
                {f.fmtY(t)}
              </text>
            </g>
          ))}
          {f.xTicks.map((t) => (
            <text key={t} className="mk-axis" x={x(t)} y={height - 4} textAnchor="middle">
              {f.fmtX(t)}
            </text>
          ))}
          {values.map((v, i) => (
            <rect
              // biome-ignore lint/suspicious/noArrayIndexKey: one bar per minute, in order
              key={i}
              className={`mk-bar${i === mark ? ' mk-bar-mark' : ''}${i === pointer.at ? ' mk-bar-at' : ''}`}
              x={x(f.xs[i]!) - Math.max(1, step * 0.8) / 2}
              y={y(v)}
              width={Math.max(1, step * 0.8)}
              height={Math.max(0, TOP + h - y(v))}
            />
          ))}
          {pointer.at !== null && f.readout && (
            <text
              className="mk-pointer"
              x={Math.min(Math.max(x(f.xs[pointer.at]!), LEFT + 70), LEFT + w - 70)}
              y={TOP + 12}
              textAnchor="middle"
            >
              {f.readout(pointer.at)}
            </text>
          )}
        </svg>
      )}
    </div>
  );
}
