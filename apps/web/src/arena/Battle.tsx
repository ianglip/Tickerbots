/**
 * The battle: every fund on its own lane, all on one clock, so you can see who is
 * winning and who is hitting whom. Each lane draws its P&L so far on a scale the
 * lanes share; every trade between two bots is a strike from the taker's lane to
 * the maker's, red when the maker was picked off. The newest strikes flash at the
 * cursor, with a call-out on the lane that just got sniped.
 */
import { FillKind } from '@tb/engine';
import { type CSSProperties, useEffect, useRef } from 'react';
import type { RunView } from '../sim/types.ts';
import { signedDollars } from '../ui/format.ts';

const UNITS = 10_000;

/** One fund's lane: what the battle needs from the run's series. */
export interface Lane {
  fund: number;
  name: string;
  badge: string;
  jacket: string;
  you: boolean;
  /** A comparison run on the same market: it has no trades in this pit. */
  pace?: boolean;
  /** P&L per tick, dollars. */
  pnl: Float64Array;
}

interface Strike {
  i: number;
  /** Taker and maker lanes. */
  a: number;
  b: number;
  /** The maker was hit after the real price had moved past its order. */
  pick: boolean;
  /** Dollars the maker gave up on the fill (picked-off fills only). */
  usd: number;
}

interface Strikes {
  done: number;
  laneKey: string;
  list: Strike[];
}

const strikeCache = new WeakMap<RunView, Strikes>();

/** Bot-against-bot fills as lane-to-lane strikes, extended as a live run grows. */
function strikesOf(run: RunView, lanes: Lane[]): Strike[] {
  const laneKey = lanes.map((l) => l.fund).join(',');
  let c = strikeCache.get(run);
  if (!c || c.laneKey !== laneKey) {
    c = { done: 0, laneKey, list: [] };
    strikeCache.set(run, c);
  }
  const laneOf = new Map(lanes.map((l, k) => [l.fund, k]));
  for (let j = c.done; j < run.fills.length; j++) {
    const f = run.fills[j]!;
    // Negative ids are the market itself (retail, the Street, the arb, the closer).
    if (f.kind === FillKind.FLATTEN || f.taker < 0 || f.maker < 0) continue;
    const a = laneOf.get(run.units[f.taker]?.fund ?? -1);
    const b = laneOf.get(run.units[f.maker]?.fund ?? -1);
    if (a === undefined || b === undefined || a === b) continue;
    const loss = -f.side * (f.r - f.px) < 0 ? (f.qty * Math.abs(f.r - f.px)) / UNITS : 0;
    c.list.push({ i: f.i, a, b, pick: loss > 0, usd: loss });
  }
  c.done = run.fills.length;
  return c.list;
}

interface Ink {
  ink: string;
  faint: string;
  rule: string;
  down: string;
  you: string;
}

function inks(): Ink {
  const cs = getComputedStyle(document.documentElement);
  const v = (n: string, d: string) => cs.getPropertyValue(n).trim() || d;
  return {
    ink: v('--ink', '#eef6f2'),
    faint: v('--faint', '#7c9d99'),
    rule: v('--rule', '#17383a'),
    down: v('--down', '#ff5b3a'),
    you: v('--you', '#f5b82e'),
  };
}

/** Ticks a strike stays bright after it lands. */
const FRESH = 4;
const PAD_X = 6;

function draw(
  cv: HTMLCanvasElement,
  run: RunView,
  lanes: Lane[],
  strikes: Strike[],
  tick: number,
  span: number,
): void {
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth;
  const h = cv.clientHeight;
  if (w === 0 || h === 0) return;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
  }
  const g = cv.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const ink = inks();
  const n = lanes.length;
  const laneH = h / n;
  const t = Math.max(0, Math.min(tick, run.ticks - 1));
  const x = (i: number) => PAD_X + ((w - 2 * PAD_X) * i) / Math.max(1, span - 1);
  const mid = (k: number) => laneH * k + laneH / 2;
  let scale = 1;
  for (const l of lanes) for (let i = 0; i <= t; i++) scale = Math.max(scale, Math.abs(l.pnl[i] ?? 0));
  const reach = Math.max(4, laneH / 2 - 6);
  // A signed square-root scale: who is ahead reads the same, and a quiet fund's
  // swings stay visible next to one big winner or loser.
  const y = (k: number, v: number) => mid(k) - Math.sign(v) * Math.sqrt(Math.abs(v) / scale) * reach;

  // Lane floors: a hairline between lanes, a dashed zero line through each.
  g.lineWidth = 1;
  for (let k = 0; k < n; k++) {
    if (k > 0) {
      g.strokeStyle = ink.rule;
      g.setLineDash([]);
      g.beginPath();
      g.moveTo(0, Math.round(laneH * k) + 0.5);
      g.lineTo(w, Math.round(laneH * k) + 0.5);
      g.stroke();
    }
    g.strokeStyle = ink.rule;
    g.setLineDash([2, 4]);
    g.beginPath();
    g.moveTo(PAD_X, Math.round(mid(k)) + 0.5);
    g.lineTo(w - PAD_X, Math.round(mid(k)) + 0.5);
    g.stroke();
  }
  g.setLineDash([]);

  // P&L so far, one sample per pixel column at most.
  const stride = Math.max(1, Math.floor(t / Math.max(1, w - 2 * PAD_X)));
  lanes.forEach((l, k) => {
    const color = l.you ? ink.you : l.jacket;
    const pts: [number, number][] = [];
    for (let i = 0; i <= t; i += stride) pts.push([x(i), y(k, l.pnl[i] ?? 0)]);
    if (pts.length === 0 || pts[pts.length - 1]![0] !== x(t)) pts.push([x(t), y(k, l.pnl[t] ?? 0)]);
    g.beginPath();
    g.moveTo(pts[0]![0], mid(k));
    for (const [px, py] of pts) g.lineTo(px, py);
    g.lineTo(pts[pts.length - 1]![0], mid(k));
    g.closePath();
    g.globalAlpha = l.you ? 0.22 : l.pace ? 0.07 : 0.14;
    g.fillStyle = color;
    g.fill();
    g.globalAlpha = 1;
    g.beginPath();
    g.moveTo(pts[0]![0], pts[0]![1]);
    for (const [px, py] of pts) g.lineTo(px, py);
    g.strokeStyle = color;
    g.lineWidth = l.you ? 2 : 1.4;
    // The run being raced is drawn dashed: it happened, but not in this pit.
    g.setLineDash(l.pace ? [5, 4] : []);
    g.stroke();
    g.setLineDash([]);
  });

  // Older pick-offs stay as damage marks on the victim's lane, merged per pixel
  // column so a busy pit stays legible; only fresh strikes span between lanes.
  const marks = new Map<string, { px: number; b: number; count: number }>();
  for (const s of strikes) {
    if (s.i > t - FRESH) break;
    if (!s.pick) continue;
    const px = Math.round(x(s.i));
    const key = `${px}|${s.b}`;
    const m = marks.get(key);
    if (m) m.count += 1;
    else marks.set(key, { px, b: s.b, count: 1 });
  }
  g.strokeStyle = ink.down;
  g.lineWidth = 1;
  for (const m of marks.values()) {
    const bottom = laneH * (m.b + 1) - 2;
    g.globalAlpha = Math.min(0.9, 0.35 + 0.15 * m.count);
    g.beginPath();
    g.moveTo(m.px + 0.5, bottom);
    g.lineTo(m.px + 0.5, bottom - Math.min(laneH * 0.35, 4 + 2 * m.count));
    g.stroke();
  }
  g.globalAlpha = 1;
  const youLane = lanes.findIndex((l) => l.you);

  // The newest strikes flash, and a fresh pick-off calls out its victim.
  const callouts = new Map<number, { usd: number; age: number }>();
  for (let j = strikes.length - 1; j >= 0; j--) {
    const s = strikes[j]!;
    if (s.i > t) continue;
    if (s.i <= t - FRESH) break;
    const age = (t - s.i) / FRESH;
    const px = x(s.i);
    const color = s.pick ? ink.down : s.a === youLane ? ink.you : ink.ink;
    g.save();
    g.globalAlpha = 1 - age * 0.7;
    g.shadowColor = color;
    g.shadowBlur = 10;
    g.strokeStyle = color;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(px, mid(s.a));
    g.lineTo(px, mid(s.b));
    g.stroke();
    // An arrowhead on the maker's lane: the taker hit them.
    const dir = Math.sign(mid(s.b) - mid(s.a));
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(px, mid(s.b));
    g.lineTo(px - 4, mid(s.b) - dir * 7);
    g.lineTo(px + 4, mid(s.b) - dir * 7);
    g.closePath();
    g.fill();
    g.restore();
    if (s.pick) {
      const c = callouts.get(s.b);
      callouts.set(s.b, { usd: (c?.usd ?? 0) + s.usd, age: Math.min(c?.age ?? 1, age) });
    }
  }

  // Now: the cursor, and every fund's dot at its current P&L.
  const cx = x(t);
  g.strokeStyle = ink.ink;
  g.globalAlpha = 0.28;
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(Math.round(cx) + 0.5, 0);
  g.lineTo(Math.round(cx) + 0.5, h);
  g.stroke();
  g.globalAlpha = 1;
  lanes.forEach((l, k) => {
    g.fillStyle = l.you ? ink.you : l.jacket;
    g.beginPath();
    g.arc(cx, y(k, l.pnl[t] ?? 0), l.you ? 4 : 3, 0, Math.PI * 2);
    g.fill();
  });

  g.font = '700 11px "Atkinson Hyperlegible Next Variable", system-ui, sans-serif';
  g.textBaseline = 'middle';
  for (const [k, c] of callouts) {
    const text = `SNIPED −$${Math.round(c.usd).toLocaleString('en-US')}`;
    const tw = g.measureText(text).width;
    const left = cx + 10 + tw > w ? cx - 10 - tw : cx + 10;
    g.globalAlpha = 1 - c.age * 0.8;
    g.fillStyle = ink.down;
    g.fillText(text, left, mid(k) - reach * 0.55);
  }
  g.globalAlpha = 1;
}

export function Battle({ run, tick, lanes }: { run: RunView; tick: number; lanes: Lane[] }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const span = Math.max(2, run.capacity ?? run.ticks);
  const t = Math.max(0, Math.min(tick, run.ticks - 1));
  const strikes = strikesOf(run, lanes);
  const latest = useRef({ run, lanes, strikes, tick: t, span });
  latest.current = { run, lanes, strikes, tick: t, span };

  useEffect(() => {
    const el = cv.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const l = latest.current;
      draw(el, l.run, l.lanes, l.strikes, l.tick, l.span);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (cv.current) draw(cv.current, run, lanes, strikes, t, span);
  });

  const ranked = [...lanes].sort((p, q) => (q.pnl[t] ?? 0) - (p.pnl[t] ?? 0));
  const rankOf = new Map(ranked.map((l, k) => [l.fund, k + 1]));
  return (
    <section
      className="battle"
      aria-label="The battle: every fund's P&L over the session, and who traded with whom"
      style={{ '--lanes': lanes.length } as CSSProperties}
    >
      {lanes.map((l, k) => (
        <div
          key={l.fund}
          className={`lane${l.you ? ' you' : ''}${l.pace ? ' pace' : ''}`}
          style={{ gridRow: k + 1, '--jacket': l.jacket } as CSSProperties}
        >
          <span className="lane-badge">{l.badge}</span>
          <span className="lane-name">{l.you ? 'You' : l.name}</span>
        </div>
      ))}
      <div className="battle-plot" aria-hidden="true" style={{ gridRow: `1 / span ${lanes.length}` }}>
        <canvas ref={cv} />
      </div>
      {lanes.map((l, k) => {
        const v = l.pnl[t] ?? 0;
        const r = rankOf.get(l.fund)!;
        return (
          <div key={l.fund} className="lane-val" style={{ gridRow: k + 1 }}>
            {r === 1 && lanes.length > 1 && (
              <svg className="lane-crown" viewBox="0 0 14 10" role="img" aria-label="Leads">
                <path d="M1 9h12L12 2.5 9 5.5 7 1 5 5.5 2 2.5z" />
              </svg>
            )}
            <span className={`lane-pnl num${v < -0.5 ? ' down' : v > 0.5 ? ' up' : ''}`}>
              {signedDollars(v)}
            </span>
          </div>
        );
      })}
    </section>
  );
}
