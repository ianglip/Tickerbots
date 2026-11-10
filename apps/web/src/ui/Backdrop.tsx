/**
 * The pit behind the main menu: a trading floor seen from above, drawn on one canvas.
 *
 * It runs on the game's own clock. Every five seconds is one tick: bots send a ticket
 * to the middle, the batch clears in one flash, and fills fly back out, blue for
 * bought and vermilion for sold. The price line along the bottom takes one step per
 * tick. The ring of 78 marks is a trading day in five-minute steps, and the gold arc
 * is the session clock.
 *
 * The floor is drawn once per resize; a frame only draws what moves. Frames stop
 * while the tab is hidden. With reduced motion, or the "Still" setting, it holds
 * one frame.
 */
import { useEffect, useRef } from 'react';
import '../styles/backdrop.css';

const TICK_MS = 5000;
const DAY_MS = 156_000;
const FRAME_MS = 1000 / 30;
const TAU = Math.PI * 2;
const EIGHTH = Math.PI / 8;
/** The part of a tick at which the batch clears. */
const CLEAR = 0.3;
/** A moment worth holding still: just after a clear, fills on their way out. */
const STILL_MS = TICK_MS * 7.42;

const YOU = '#f5b82e';
const UP = '#4ea8ff';
const DOWN = '#ff5b3a';
/** Rival jackets, as in the Pit's lanes. */
const JACKETS = ['#2fb9a6', '#d9468f', '#9bc53d', '#5bc0eb', '#ff7f51', '#8e6fd8', '#ece7da'];
/** Check, action and logic tickets. */
const TICKETS = ['#dfe7f2', '#f7e27a', '#f4a3c4'];
const POSTS = ['SPY', 'QQQ', 'AAPL', 'MSFT', 'NVDA', 'AMD', 'TSLA', 'JPM'];
/** The pit's steps, outermost first, as parts of its radius; the last is the well. */
const STEPS = [1, 0.82, 0.64, 0.46, 0.28];
const STEP_FILL = ['#0a2022', '#0c2628', '#0e2c2e', '#103234', '#081c1d'];

/** Where each bot stands (part of the radius, angle) and how fast it paces its step. */
const BOTS: { r: number; a: number; pace: number }[] = [
  { r: 0.55, a: 3.5, pace: 0.011 },
  { r: 0.73, a: 0.45, pace: -0.008 },
  { r: 0.55, a: 1.4, pace: 0.01 },
  { r: 0.73, a: 2.5, pace: 0.006 },
  { r: 0.37, a: 5.3, pace: -0.014 },
  { r: 0.73, a: 4.4, pace: -0.007 },
  { r: 0.55, a: 5.95, pace: 0.009 },
  { r: 0.37, a: 2.1, pace: 0.013 },
  { r: 0.73, a: 5.6, pace: 0.005 },
];

interface Pit {
  x: number;
  y: number;
  r: number;
}

/** A repeatable number from 0 to 1 for a tick and a slot: the same pit on every machine. */
function roll(tick: number, slot: number): number {
  let h = Math.imul(tick + 1, 0x9e3779b1) ^ Math.imul(slot + 1, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const easeIn = (v: number) => v * v * v;
const easeOut = (v: number) => 1 - (1 - v) ** 3;

/** How far an octagon of radius `r` reaches at `angle`: flat sides face up, down, left and right. */
function reach(angle: number, r: number): number {
  const off = ((((angle + EIGHTH) % (2 * EIGHTH)) + 2 * EIGHTH) % (2 * EIGHTH)) - EIGHTH;
  return (r * Math.cos(EIGHTH)) / Math.cos(off);
}

function octagon(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.beginPath();
  for (let k = 0; k < 8; k++) {
    const a = EIGHTH + (k * TAU) / 8;
    if (k === 0) g.moveTo(x + r * Math.cos(a), y + r * Math.sin(a));
    else g.lineTo(x + r * Math.cos(a), y + r * Math.sin(a));
  }
  g.closePath();
}

/** The price, in parts of the line's height, after tick `n`. */
function price(n: number): number {
  return (
    0.5 * Math.sin(n * 0.31) + 0.9 * Math.sin(n * 0.113 + 1.3) + 0.7 * (roll(n, 900) - 0.5) + 0.25 * (n % 2)
  );
}

function place(w: number, h: number): Pit {
  // Wide screens: off to the right, leaving the menu its column. Narrow: up top.
  if (w < 760) return { x: w / 2, y: h * 0.27, r: Math.min(w * 0.42, h * 0.24) };
  return { x: w * 0.69, y: h * 0.5, r: Math.min(h * 0.39, w * 0.28) };
}

/** Everything that never moves. */
function drawFloor(g: CanvasRenderingContext2D, w: number, h: number, pit: Pit): void {
  const { x, y, r } = pit;
  g.clearRect(0, 0, w, h);

  const glow = g.createRadialGradient(x, y, 0, x, y, r * 2.1);
  glow.addColorStop(0, 'rgba(27, 69, 71, 0.55)');
  glow.addColorStop(0.5, 'rgba(18, 51, 53, 0.24)');
  glow.addColorStop(1, 'rgba(7, 26, 27, 0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, w, h);

  // The floor grid, fading away from the pit.
  const gap = 28;
  for (let gy = gap / 2; gy < h; gy += gap) {
    for (let gx = gap / 2; gx < w; gx += gap) {
      const d = Math.hypot(gx - x, gy - y);
      const a = 0.55 * (1 - d / (r * 2.8));
      if (a < 0.03 || d < reach(Math.atan2(gy - y, gx - x), r * 1.2)) continue;
      g.fillStyle = `rgba(60, 110, 112, ${a.toFixed(3)})`;
      g.fillRect(gx - 0.75, gy - 0.75, 1.5, 1.5);
    }
  }

  // The steps down to the well.
  STEPS.forEach((part, k) => {
    octagon(g, x, y, r * part);
    g.fillStyle = STEP_FILL[k]!;
    g.fill();
    g.strokeStyle = k === 0 ? '#2c5759' : '#1c4244';
    g.lineWidth = k === 0 ? 1.5 : 1;
    g.stroke();
  });

  // Aisles down the corners.
  g.strokeStyle = 'rgba(44, 87, 89, 0.5)';
  g.lineWidth = 1;
  g.beginPath();
  for (let k = 0; k < 8; k++) {
    const a = EIGHTH + (k * TAU) / 8;
    g.moveTo(x + r * STEPS[4]! * Math.cos(a), y + r * STEPS[4]! * Math.sin(a));
    g.lineTo(x + r * Math.cos(a), y + r * Math.sin(a));
  }
  g.stroke();

  // The session ring: 78 five-minute marks, a longer one each half hour.
  g.strokeStyle = 'rgba(124, 157, 153, 0.4)';
  g.beginPath();
  for (let k = 0; k < 78; k++) {
    const a = -Math.PI / 2 + (k * TAU) / 78;
    const r1 = r * 1.09;
    const r2 = r * (k % 6 === 0 ? 1.14 : 1.115);
    g.moveTo(x + r1 * Math.cos(a), y + r1 * Math.sin(a));
    g.lineTo(x + r2 * Math.cos(a), y + r2 * Math.sin(a));
  }
  g.stroke();

  // A post on each side of the top step, named for what trades there.
  g.font = `600 ${Math.max(9, r * 0.04).toFixed(1)}px "Oxanium Variable", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = 'rgba(124, 157, 153, 0.6)';
  const mid = r * Math.cos(EIGHTH) * 0.91;
  POSTS.forEach((sym, k) => {
    const a = (k * TAU) / 8;
    g.save();
    g.translate(x + mid * Math.cos(a), y + mid * Math.sin(a));
    // Each name runs along its side and reads from outside the pit.
    const turn = a + Math.PI / 2;
    g.rotate(Math.cos(turn) < -0.01 ? turn + Math.PI : turn);
    g.fillText(sym, 0, 0);
    g.restore();
  });
}

/** Everything that moves, at `t` milliseconds. */
function drawLife(g: CanvasRenderingContext2D, w: number, h: number, pit: Pit, t: number): void {
  const { x, y, r } = pit;
  const tick = Math.floor(t / TICK_MS);
  const ph = (t % TICK_MS) / TICK_MS;
  const since = ph - CLEAR;

  // The price line: history slides left as the new price steps in after the clear.
  const step = since < 0 ? 0 : easeOut(clamp01(since / 0.16));
  const dx = Math.max(18, w / 56);
  const head = w - Math.max(24, w * 0.035);
  const base = h - Math.max(54, h * 0.11);
  const amp = Math.max(14, h * 0.03);
  const line = g.createLinearGradient(w * 0.3, 0, head, 0);
  line.addColorStop(0, 'rgba(124, 157, 153, 0)');
  line.addColorStop(1, 'rgba(163, 189, 185, 0.5)');
  const now = price(tick - 1) + (price(tick) - price(tick - 1)) * step;
  g.strokeStyle = line;
  g.lineWidth = 1.25;
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(head, base - now * amp);
  for (let k = 0; head - (k + step) * dx > w * 0.28; k++) {
    g.lineTo(head - (k + step) * dx, base - price(tick - 1 - k) * amp);
  }
  g.stroke();
  g.fillStyle = step > 0 && step < 1 ? YOU : 'rgba(238, 246, 242, 0.85)';
  g.fillRect(head - 2, base - now * amp - 2, 4, 4);

  // The session clock: the marks already passed, and a head on the current one.
  const day = (t % DAY_MS) / DAY_MS;
  g.strokeStyle = 'rgba(245, 184, 46, 0.5)';
  g.lineWidth = 1;
  g.beginPath();
  for (let k = 0; k <= Math.floor(day * 78); k++) {
    const a = -Math.PI / 2 + (k * TAU) / 78;
    g.moveTo(x + r * 1.09 * Math.cos(a), y + r * 1.09 * Math.sin(a));
    g.lineTo(
      x + r * (k % 6 === 0 ? 1.14 : 1.115) * Math.cos(a),
      y + r * (k % 6 === 0 ? 1.14 : 1.115) * Math.sin(a),
    );
  }
  g.stroke();
  const at = -Math.PI / 2 + day * TAU;
  g.fillStyle = YOU;
  g.beginPath();
  g.arc(x + r * 1.165 * Math.cos(at), y + r * 1.165 * Math.sin(at), Math.max(1.5, r * 0.008), 0, TAU);
  g.fill();

  // The clear: the well lights, and one ring runs out over the steps.
  if (since >= 0) {
    const fade = 1 - clamp01(since / 0.34);
    if (fade > 0) {
      octagon(g, x, y, r * STEPS[4]!);
      g.fillStyle = `rgba(245, 184, 46, ${(0.3 * fade * fade).toFixed(3)})`;
      g.fill();
      const run = easeOut(clamp01(since / 0.34));
      octagon(g, x, y, r * (STEPS[4]! + (1 - STEPS[4]!) * run));
      g.strokeStyle = `rgba(245, 184, 46, ${(0.55 * fade).toFixed(3)})`;
      g.lineWidth = 1.5;
      g.stroke();
    }
  }

  const size = Math.max(4.5, r * 0.03);
  BOTS.forEach((bot, k) => {
    const a = bot.a + (bot.pace * t) / 1000;
    const d = reach(a, r * bot.r);
    const bx = x + d * Math.cos(a);
    const by = y + d * Math.sin(a);
    const sends = roll(tick, k) < 0.78;
    const filled = sends && roll(tick, k + 100) < 0.62;
    const ink = roll(tick, k + 200) < 0.5 ? UP : DOWN;

    // A ticket on its way to the well.
    const off = 0.03 + 0.1 * roll(tick, k + 300);
    if (sends && ph > off && ph < CLEAR) {
      const go = easeIn((ph - off) / (CLEAR - off));
      g.save();
      g.translate(bx + (x - bx) * go, by + (y - by) * go);
      g.rotate(a);
      g.globalAlpha = Math.min(1, (ph - off) * 14);
      g.fillStyle = TICKETS[(k + tick) % 3]!;
      g.fillRect(-size * 0.55, -size * 0.38, size * 1.1, size * 0.76);
      g.restore();
    }

    // Its fill on the way back, with a short tail.
    if (filled && since > 0 && since < 0.2) {
      const go = easeOut(since / 0.2);
      const tail = easeOut(Math.max(0, since - 0.035) / 0.2);
      g.strokeStyle = ink;
      g.lineWidth = Math.max(1.5, size * 0.4);
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(x + (bx - x) * tail, y + (by - y) * tail);
      g.lineTo(x + (bx - x) * go, y + (by - y) * go);
      g.stroke();
    }

    // The bot takes the fill: a ring in the fill's colour.
    if (filled && since >= 0.2 && since < 0.42) {
      const out = (since - 0.2) / 0.22;
      octagon(g, bx, by, size * (1.5 + out * 1.3));
      g.strokeStyle = ink;
      g.globalAlpha = 0.7 * (1 - out);
      g.lineWidth = 1.5;
      g.stroke();
      g.globalAlpha = 1;
    }

    // The bot: a jacket with a dark core. Yours is gold and wears a ring.
    octagon(g, bx + 1.5, by + 2.5, size);
    g.fillStyle = 'rgba(0, 8, 9, 0.45)';
    g.fill();
    octagon(g, bx, by, size);
    g.fillStyle = k === 0 ? YOU : JACKETS[(k - 1) % JACKETS.length]!;
    g.fill();
    octagon(g, bx, by, size * 0.42);
    g.fillStyle = 'rgba(7, 26, 27, 0.7)';
    g.fill();
    if (k === 0) {
      octagon(g, bx, by, size * 1.75);
      g.strokeStyle = 'rgba(245, 184, 46, 0.55)';
      g.lineWidth = 1;
      g.stroke();
    }
  });
}

export function Backdrop({ still }: { still: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const g = canvas?.getContext('2d');
    if (!canvas || !g) return;
    const hold = still || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const floor = document.createElement('canvas');
    let pit: Pit = { x: 0, y: 0, r: 0 };
    let w = 0;
    let h = 0;
    let frame = 0;
    let last = 0;

    const paint = (t: number) => {
      g.clearRect(0, 0, w, h);
      g.drawImage(floor, 0, 0, w, h);
      drawLife(g, w, h, pit, t);
    };

    const size = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      if (w === 0 || h === 0) return;
      for (const c of [canvas, floor]) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
      pit = place(w, h);
      const f = floor.getContext('2d');
      if (!f) return;
      f.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawFloor(f, w, h, pit);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      paint(hold ? STILL_MS : performance.now());
    };

    size();
    const watch = new ResizeObserver(size);
    watch.observe(canvas);
    // The post names are set in the display face: draw them again once it has loaded.
    let live = true;
    void document.fonts?.ready.then(() => {
      if (live) size();
    });

    if (!hold) {
      frame = requestAnimationFrame(function draw(now) {
        frame = requestAnimationFrame(draw);
        if (now - last < FRAME_MS - 2 || w === 0) return;
        last = now;
        paint(now);
      });
    }
    return () => {
      live = false;
      watch.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [still]);

  return <canvas ref={ref} className="backdrop" />;
}
