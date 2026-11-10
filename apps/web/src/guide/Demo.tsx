/**
 * A looping miniature of the battle lanes for the opening of a lesson: four bots
 * racing on one clock, strikes flashing between their lanes. Made-up numbers,
 * drawn live; with reduced motion it holds one finished frame.
 */
import { useEffect, useRef } from 'react';

const BOTS = [
  { badge: 'YOU', color: '#f5b82e' },
  { badge: 'QQ', color: '#d9468f' },
  { badge: 'LL', color: '#2fb9a6' },
  { badge: 'MY', color: '#9bc53d' },
];
const POINTS = 220;
const LOOP_MS = 9_000;
const FRESH = 6;

interface Race {
  pnl: number[][];
  strikes: { i: number; a: number; b: number; pick: boolean }[];
}

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4_294_967_296;
  };
}

/** Random walks with a story: the snipers feed on Larry, you finish ahead most loops. */
function makeRace(seed: number): Race {
  const r = rng(seed * 2_654_435_761);
  const drift = [0.08, 0.05, -0.07, 0.01];
  const pnl = BOTS.map(() => [0]);
  const strikes: Race['strikes'] = [];
  for (let i = 1; i < POINTS; i++) {
    BOTS.forEach((_, k) => {
      const prev = pnl[k]![i - 1]!;
      pnl[k]!.push(prev + drift[k]! + (r() - 0.5) * 1.6);
    });
    if (r() < 0.09) {
      const a = r() < 0.5 ? 1 : 0;
      const b = r() < 0.6 ? 2 : 3;
      const pick = r() < 0.55;
      strikes.push({ i, a, b, pick });
      if (pick) {
        const pa = pnl[a]!;
        const pb = pnl[b]!;
        pa[i] = pa[i]! + 1.4;
        pb[i] = pb[i]! - 1.4;
      }
    }
  }
  return { pnl, strikes };
}

function draw(cv: HTMLCanvasElement, race: Race, p: number): void {
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth;
  const h = cv.clientHeight;
  if (!w || !h) return;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
  }
  const g = cv.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const n = BOTS.length;
  const top = h * 0.16;
  const laneH = (h * 0.68) / n;
  // Wide screens keep the lanes clear of the scene's text on the left.
  const x0 = w > 900 ? w * 0.54 : w * 0.18;
  const x1 = w - 48;
  const upTo = Math.max(1, Math.floor(p * (POINTS - 1)));
  const x = (i: number) => x0 + ((x1 - x0) * i) / (POINTS - 1);
  const mid = (k: number) => top + laneH * k + laneH / 2;
  let scale = 1;
  for (const s of race.pnl) for (let i = 0; i <= upTo; i++) scale = Math.max(scale, Math.abs(s[i]!));
  const reach = laneH / 2 - 8;
  const y = (k: number, v: number) => mid(k) - Math.sign(v) * Math.sqrt(Math.abs(v) / scale) * reach;

  g.lineWidth = 1;
  for (let k = 0; k < n; k++) {
    g.strokeStyle = '#17383a';
    if (k > 0) {
      g.beginPath();
      g.moveTo(x0 - 70, top + laneH * k + 0.5);
      g.lineTo(x1, top + laneH * k + 0.5);
      g.stroke();
    }
    g.setLineDash([2, 5]);
    g.beginPath();
    g.moveTo(x0, mid(k) + 0.5);
    g.lineTo(x1, mid(k) + 0.5);
    g.stroke();
    g.setLineDash([]);
  }

  BOTS.forEach((bot, k) => {
    const s = race.pnl[k]!;
    g.beginPath();
    g.moveTo(x(0), mid(k));
    for (let i = 0; i <= upTo; i++) g.lineTo(x(i), y(k, s[i]!));
    g.lineTo(x(upTo), mid(k));
    g.closePath();
    g.globalAlpha = k === 0 ? 0.22 : 0.13;
    g.fillStyle = bot.color;
    g.fill();
    g.globalAlpha = 1;
    g.beginPath();
    g.moveTo(x(0), y(k, s[0]!));
    for (let i = 1; i <= upTo; i++) g.lineTo(x(i), y(k, s[i]!));
    g.strokeStyle = bot.color;
    g.lineWidth = k === 0 ? 2.4 : 1.6;
    g.stroke();
    // The badge rides at the start of the lane.
    g.fillStyle = bot.color;
    g.fillRect(x0 - 64, mid(k) - 11, 46, 22);
    g.fillStyle = k === 0 ? '#1b1505' : '#071a1b';
    g.font = '800 13px "Big Shoulders Display Variable", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(bot.badge, x0 - 41, mid(k) + 1);
    g.beginPath();
    g.fillStyle = bot.color;
    g.arc(x(upTo), y(k, s[upTo]!), k === 0 ? 4.5 : 3.5, 0, Math.PI * 2);
    g.fill();
  });

  for (const s of race.strikes) {
    if (s.i > upTo) break;
    const age = (upTo - s.i) / FRESH;
    const px = x(s.i);
    if (age > 1) {
      if (!s.pick) continue;
      g.globalAlpha = 0.5;
      g.strokeStyle = '#ff5b3a';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(px, top + laneH * (s.b + 1) - 3);
      g.lineTo(px, top + laneH * (s.b + 1) - 9);
      g.stroke();
      continue;
    }
    const color = s.pick ? '#ff5b3a' : '#eef6f2';
    g.save();
    g.globalAlpha = 1 - age * 0.75;
    g.shadowColor = color;
    g.shadowBlur = 14;
    g.strokeStyle = color;
    g.lineWidth = 2.2;
    g.beginPath();
    g.moveTo(px, mid(s.a));
    g.lineTo(px, mid(s.b));
    g.stroke();
    if (s.pick) {
      g.font = '700 12px "Atkinson Hyperlegible Next Variable", sans-serif';
      g.textAlign = 'left';
      g.fillStyle = color;
      g.fillText('SNIPED', px + 10, mid(s.b) - reach * 0.6);
    }
    g.restore();
  }
  g.globalAlpha = 1;

  const cx = x(upTo);
  g.strokeStyle = 'rgba(242, 241, 236, 0.3)';
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(cx + 0.5, top - 12);
  g.lineTo(cx + 0.5, top + laneH * n + 12);
  g.stroke();
}

export function Demo() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t0 = performance.now();
    let loop = 0;
    let race = makeRace(1);
    let raf = 0;
    const frame = (now: number) => {
      const lap = Math.floor((now - t0) / LOOP_MS);
      if (lap !== loop) {
        loop = lap;
        race = makeRace(lap + 1);
      }
      draw(cv, race, reduce ? 1 : ((now - t0) % LOOP_MS) / LOOP_MS);
      if (!reduce) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    const ro = new ResizeObserver(() =>
      draw(cv, race, reduce ? 1 : ((performance.now() - t0) % LOOP_MS) / LOOP_MS),
    );
    ro.observe(cv);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);
  return (
    <div className="scene-demo" aria-hidden="true">
      <canvas ref={ref} />
    </div>
  );
}
