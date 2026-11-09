/**
 * The pit: an octagonal, stepped trading pit drawn with PixiJS on the black board.
 * Each tier is a price distance from the real price (buy orders on the left, sell
 * orders on the right); units stand around the rim in their fund's jacket colour
 * and wear a floor badge. Fills flash between traders; stale quotes that get hit
 * say so. Every colour comes from the CSS tokens in base.css, so the floor always
 * matches the rest of the board.
 */
import { Application, Container, Graphics, Text, TextStyle } from 'pixi.js';
import type { RunView } from '../sim/types.ts';

/** The board's colour tokens, read once from :root. */
interface Palette {
  black: string;
  deck: string;
  deck2: string;
  deck3: string;
  rule: string;
  rule2: string;
  ink: string;
  muted: string;
  faint: string;
  you: string;
  youInk: string;
  up: string;
  down: string;
  ticketInk: string;
}

function readPalette(): Palette {
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  return {
    black: v('--black', '#000'),
    deck: v('--deck', '#0d0f13'),
    deck2: v('--deck-2', '#161a20'),
    deck3: v('--deck-3', '#1f242c'),
    rule: v('--rule', '#1c2027'),
    rule2: v('--rule-2', '#313843'),
    ink: v('--ink', '#f2f1ec'),
    muted: v('--muted', '#a0a6b1'),
    faint: v('--faint', '#636a77'),
    you: v('--you', '#f5b82e'),
    youInk: v('--you-ink', '#1b1505'),
    up: v('--up', '#4ea8ff'),
    down: v('--down', '#ff5b3a'),
    ticketInk: v('--ticket-ink', '#12161d'),
  };
}

const DISPLAY = 'Big Shoulders Display Variable';
const TEXT = 'Atkinson Hyperlegible Next Variable';
const TIERS = 6;
const RETAIL = -1;
const ARB = -2;
/** FillKind.FLATTEN: the automatic end-of-session close, not a decision. */
const FLATTEN = 3;

function octagonPoints(cx: number, cy: number, r: number): number[] {
  const pts: number[] = [];
  for (let k = 0; k < 8; k++) {
    const a = Math.PI / 8 + (k * Math.PI) / 4;
    pts.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return pts;
}

function octagon(g: Graphics, cx: number, cy: number, r: number): Graphics {
  return g.poly(octagonPoints(cx, cy, r));
}

/** The left (buy) or right (sell) half of an octagon, split on its vertical axis. */
function halfOctagon(g: Graphics, cx: number, cy: number, r: number, side: 1 | -1): Graphics {
  const cos = Math.cos(Math.PI / 8);
  const sin = Math.sin(Math.PI / 8);
  const sx = side === 1 ? -1 : 1;
  return g.poly([
    cx,
    cy - r * cos,
    cx + sx * r * sin,
    cy - r * cos,
    cx + sx * r * cos,
    cy - r * sin,
    cx + sx * r * cos,
    cy + r * sin,
    cx + sx * r * sin,
    cy + r * cos,
    cx,
    cy + r * cos,
  ]);
}

interface Effect {
  g: Container;
  born: number;
  life: number;
  vy: number;
}

export class FloorScene {
  private app = new Application();
  private ready = false;
  private c: Palette;
  private base = new Graphics();
  private depth = new Graphics();
  private chips = new Graphics();
  private pulse = new Graphics();
  private labels = new Container();
  private tokens = new Container();
  private fx = new Container();
  private effects: Effect[] = [];
  private tokenPos = new Map<number, { x: number; y: number }>();
  private pnlTexts = new Map<number, Text>();
  private run: RunView | null = null;
  private lastTick = -1;
  private pulseAt = 0;
  private cx = 0;
  private cy = 0;
  private radius = 100;
  private reduced = false;
  private insetTop = 0;
  private motion: MediaQueryList;
  private destroyed = false;
  private host: HTMLElement;

  constructor(host: HTMLElement) {
    this.host = host;
    this.c = readPalette();
    this.motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.reduced = this.motion.matches;
    this.motion.addEventListener('change', this.onMotion);
  }

  private onMotion = (e: MediaQueryListEvent): void => {
    this.reduced = e.matches;
    if (e.matches) this.clearEffects();
  };

  async init(): Promise<void> {
    await this.app.init({
      background: this.c.black,
      resizeTo: this.host,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(2, window.devicePixelRatio || 1),
    });
    if (this.destroyed) {
      this.app.destroy(true);
      return;
    }
    this.host.appendChild(this.app.canvas);
    this.app.canvas.setAttribute('aria-hidden', 'true');
    this.app.stage.addChild(this.base, this.depth, this.pulse, this.labels, this.chips, this.tokens, this.fx);
    this.app.renderer.on('resize', () => this.layout());
    this.app.ticker.add(() => this.animate());
    this.ready = true;
    this.layout();
  }

  destroy(): void {
    this.destroyed = true;
    this.motion.removeEventListener('change', this.onMotion);
    if (this.ready) this.app.destroy(true, { children: true });
  }

  setRun(run: RunView): void {
    this.run = run;
    this.lastTick = -1;
    this.layout();
  }

  /** Height of the HUD band across the top of the floor: the pit stays below it. */
  setInset(top: number): void {
    if (Math.abs(top - this.insetTop) < 1) return;
    this.insetTop = top;
    this.layout();
  }

  private layout(): void {
    if (!this.ready) return;
    const w = this.app.screen.width;
    const h = this.app.screen.height;
    // Tokens ring the pit: the top one sits just under the HUD band, the player's at the
    // bottom keeps room for its P&L line.
    const top = this.insetTop > 0 ? this.insetTop + 4 : 8;
    const ring = Math.max(44, Math.min(w * 0.4, (h - top - 78) / 2));
    this.radius = ring / 1.17;
    this.cx = w * 0.5;
    this.cy = top + 26 + ring;
    this.drawBase();
    this.buildTokens();
    if (this.run) this.drawTick(Math.max(0, this.lastTick), false);
  }

  private tierRadius(k: number): number {
    return this.radius * (0.2 + (0.8 * (k + 1)) / TIERS);
  }

  private drawBase(): void {
    const { c, cx, cy, radius } = this;
    const g = this.base.clear();
    // Stepped tiers: the rim is the top step, the real price sits in the well.
    for (let k = TIERS - 1; k >= 0; k--) {
      octagon(g, cx, cy, this.tierRadius(k)).fill({ color: k % 2 ? c.deck : c.black });
      octagon(g, cx, cy, this.tierRadius(k)).stroke({
        width: 1,
        color: c.rule2,
        alpha: k === TIERS - 1 ? 1 : 0.55,
      });
    }
    // A faint wash says which half is which: buy orders left, sell orders right.
    halfOctagon(g, cx, cy, radius, 1).fill({ color: c.up, alpha: 0.045 });
    halfOctagon(g, cx, cy, radius, -1).fill({ color: c.down, alpha: 0.045 });
    // The real price lives at the centre.
    octagon(g, cx, cy, radius * 0.13)
      .fill({ color: c.black })
      .stroke({ width: 1.5, color: c.ink, alpha: 0.7 });
    const edge = radius * Math.cos(Math.PI / 8);
    g.moveTo(cx, cy - edge)
      .lineTo(cx, cy - radius * 0.15)
      .moveTo(cx, cy + radius * 0.15)
      .lineTo(cx, cy + edge)
      .stroke({ width: 1, color: c.rule2, alpha: 0.8 });

    for (const t of this.labels.removeChildren()) t.destroy();
    const style = new TextStyle({ fontFamily: TEXT, fontSize: 11, fill: c.faint });
    const r0 = radius + 16;
    const make = (text: string, a: number, anchorX: number) => {
      const t = new Text({ text, style });
      t.anchor.set(anchorX, 0.5);
      t.position.set(cx + r0 * Math.cos(a), cy + r0 * Math.sin(a));
      this.labels.addChild(t);
    };
    make('Buy orders', Math.PI * 0.8, 1);
    make('Sell orders', Math.PI * 0.2, 0);
  }

  private buildTokens(): void {
    for (const t of this.tokens.removeChildren()) t.destroy();
    this.tokenPos.clear();
    this.pnlTexts.clear();
    const run = this.run;
    if (!run) return;
    const { c } = this;
    const others = run.units.filter((u) => u.id !== run.player);
    const ring = this.radius * 1.17;
    const place = (id: number, angle: number) => {
      const u = run.units[id]!;
      const you = id === run.player;
      const x = this.cx + ring * Math.cos(angle);
      const y = this.cy + ring * Math.sin(angle);
      this.tokenPos.set(id, { x, y });
      const t = new Container();
      const disc = new Graphics();
      if (you) disc.circle(0, 0, 24).fill({ color: c.you });
      disc.circle(0, 0, 21).fill({ color: c.black });
      disc.circle(0, 0, 19).fill({ color: u.jacket });
      const label = new Text({
        text: u.badge,
        style: new TextStyle({ fontFamily: DISPLAY, fontWeight: '800', fontSize: 15, fill: c.ticketInk }),
      });
      label.anchor.set(0.5);
      const pnl = new Text({
        text: '',
        style: new TextStyle({
          fontFamily: TEXT,
          fontSize: 12,
          fontWeight: you ? '700' : '400',
          fill: c.muted,
          // A black halo keeps the figure legible over tier lines and order chips.
          stroke: { color: c.black, width: 4, join: 'round' },
        }),
      });
      pnl.anchor.set(0.5, 0);
      pnl.y = 28;
      this.pnlTexts.set(id, pnl);
      t.addChild(disc, label, pnl);
      t.position.set(x, y);
      this.tokens.addChild(t);
    };
    place(run.player, Math.PI / 2);
    others.forEach((u, k) => {
      // Rivals spread over the upper half, facing the player at the bottom and clear of the HUD's lower corners.
      const from = Math.PI * (170 / 180);
      const span = Math.PI * (200 / 180);
      place(u.id, from + (span * (k + 0.5)) / Math.max(1, others.length));
    });
  }

  /** Where an order at price px sits on the pit (bids left, asks right). */
  private spot(px: number, side: 1 | -1, r: number, half: number, slot: number): { x: number; y: number } {
    const step = Math.max(1, half / 2);
    const k = Math.min(TIERS - 1, Math.max(0, Math.round(Math.abs(px - r) / step)));
    const rr = (this.tierRadius(k) + (k > 0 ? this.tierRadius(k - 1) : this.radius * 0.13)) / 2;
    const spread = 0.22 * ((slot % 5) - 2);
    const a = side === 1 ? Math.PI + spread : spread;
    return { x: this.cx + rr * Math.cos(a), y: this.cy + rr * Math.sin(a) };
  }

  /** Render the state after tick `i`; when `animate`, spawn effects for that tick's fills. */
  drawTick(i: number, animate = true): void {
    const run = this.run;
    if (!this.ready || !run || i < 0 || i >= run.ticks) return;
    const { c } = this;
    const r = run.r[i]!;
    const half = run.half[i]!;
    // Street depth: how much the house still offers on each side, as rim arcs.
    const d = this.depth.clear();
    const fullBid = Math.max(1, ...run.streetBidDepth[0]!);
    const bidAvail = run.streetBidDepth[i]!.reduce((a, b) => a + b, 0);
    const askAvail = run.streetAskDepth[i]!.reduce((a, b) => a + b, 0);
    const full = fullBid * 6;
    const rOut = this.tierRadius(TIERS - 1) + 6;
    d.arc(this.cx, this.cy, rOut, Math.PI * 0.62, Math.PI * 1.38).stroke({
      width: 3,
      color: c.up,
      alpha: 0.2 + 0.7 * Math.min(1, bidAvail / full),
      cap: 'round',
    });
    d.moveTo(this.cx + rOut * Math.cos(-Math.PI * 0.38), this.cy + rOut * Math.sin(-Math.PI * 0.38));
    d.arc(this.cx, this.cy, rOut, -Math.PI * 0.38, Math.PI * 0.38).stroke({
      width: 3,
      color: c.down,
      alpha: 0.2 + 0.7 * Math.min(1, askAvail / full),
      cap: 'round',
    });
    // Resting orders as ticket chips in their owner's jacket colour; yours ringed in gold.
    const g = this.chips.clear();
    run.books[i]!.forEach((o, n) => {
      const p = this.spot(o.px, o.side, r, half, n + o.unit);
      const u = run.units[o.unit]!;
      if (o.unit === run.player) g.roundRect(p.x - 12, p.y - 8, 24, 16, 4).fill({ color: c.you });
      g.roundRect(p.x - 10, p.y - 6, 20, 12, 3).fill({ color: c.black });
      g.roundRect(p.x - 9, p.y - 5, 18, 10, 2).fill({ color: u.jacket });
      // A quote left on the wrong side of the real price is stale: anyone can pick it off.
      if (o.side === 1 ? o.px > r : o.px < r) g.circle(p.x + 11, p.y - 7, 3.5).fill({ color: c.down });
    });
    for (const u of run.units) {
      const t = this.pnlTexts.get(u.id);
      if (!t) continue;
      const pnl = (run.equity[u.id]![i]! - run.capital[u.id]!) / 10_000;
      const whole = Math.round(pnl);
      t.text = `${whole > 0 ? '+' : whole < 0 ? '−' : ''}$${Math.abs(whole).toLocaleString('en-US')}`;
      t.style.fill = whole < 0 ? c.down : u.id === run.player ? c.ink : c.muted;
    }
    if (animate && i !== this.lastTick && !this.reduced) this.spawnEffects(i, r, half);
    this.lastTick = i;
    this.pulseAt = performance.now();
  }

  private spawnEffects(i: number, r: number, half: number): void {
    const run = this.run!;
    const { c } = this;
    const f0 = run.fillStart[i]!;
    const f1 = run.fillStart[i + 1]!;
    let retailShown = 0;
    for (let k = f0; k < f1; k++) {
      const f = run.fills[k]!;
      if (f.kind === FLATTEN) continue;
      const makerSide = -f.side as 1 | -1;
      const to =
        f.maker >= 0 ? this.spot(f.px, makerSide, r, half, k) : this.spot(f.px, makerSide, r, half, 2);
      const colour = f.side === 1 ? c.up : c.down;
      if (f.taker === RETAIL) {
        // The crowd: a short flicker at the rim on the side it hit, not a line across the pit.
        if (retailShown++ > 3) continue;
        const a = (makerSide === 1 ? Math.PI : 0) + (((k * 2.399) % 1.4) - 0.7);
        const r0 = this.tierRadius(TIERS - 1) + 12;
        const tick = new Graphics()
          .moveTo(this.cx + r0 * Math.cos(a), this.cy + r0 * Math.sin(a))
          .lineTo(this.cx + (r0 + 9) * Math.cos(a), this.cy + (r0 + 9) * Math.sin(a))
          .stroke({ width: 2, color: colour, alpha: 0.9, cap: 'round' });
        this.fx.addChild(tick);
        this.effects.push({ g: tick, born: performance.now(), life: 300, vy: 0 });
        continue;
      }
      const from = f.taker === ARB ? { x: this.cx, y: this.cy } : this.tokenPos.get(f.taker);
      if (!from) continue;
      const mine = f.taker === run.player || f.maker === run.player;
      const line = new Graphics()
        .moveTo(from.x, from.y)
        .lineTo(to.x, to.y)
        .stroke({ width: mine ? 3 : 2, color: colour, alpha: 0.9, cap: 'round' });
      this.fx.addChild(line);
      this.effects.push({ g: line, born: performance.now(), life: 450, vy: 0 });
      const stale = f.maker >= 0 && makerSide * (f.r - f.px) < 0;
      if (stale && f.maker === run.player) this.stamp(f.taker === ARB ? 'Swept' : 'Sniped!', to, 'bad');
      else if (stale && f.taker === run.player) this.stamp('Got one!', to, 'good');
    }
  }

  private stamp(word: string, at: { x: number; y: number }, tone: 'good' | 'bad'): void {
    const { c } = this;
    const box = tone === 'good' ? c.you : c.down;
    const t = new Text({
      text: word,
      style: new TextStyle({
        fontFamily: DISPLAY,
        fontWeight: '800',
        fontSize: 20,
        fill: tone === 'good' ? c.youInk : c.ticketInk,
      }),
    });
    t.anchor.set(0.5);
    const g = new Container();
    const bg = new Graphics()
      .roundRect(-t.width / 2 - 8, -14, t.width + 16, 28, 4)
      .fill({ color: box })
      .stroke({ width: 2, color: c.black });
    g.addChild(bg, t);
    g.position.set(at.x, at.y - 20);
    g.rotation = -0.1;
    this.fx.addChild(g);
    this.effects.push({ g, born: performance.now(), life: 1100, vy: -0.025 });
  }

  private clearEffects(): void {
    for (const e of this.effects) e.g.destroy();
    this.effects = [];
    this.pulse.clear();
  }

  private animate(): void {
    const now = performance.now();
    for (let k = this.effects.length - 1; k >= 0; k--) {
      const e = this.effects[k]!;
      const age = now - e.born;
      if (age >= e.life) {
        e.g.destroy();
        this.effects.splice(k, 1);
        continue;
      }
      e.g.alpha = 1 - age / e.life;
      e.g.y += e.vy * 16;
    }
    // Heartbeat: every batch resolves in one reveal from the centre.
    const p = this.pulse.clear();
    const age = now - this.pulseAt;
    if (!this.reduced && age < 380) {
      const t = age / 380;
      octagon(p, this.cx, this.cy, this.radius * (0.13 + 0.25 * t)).stroke({
        width: 1.5,
        color: this.c.you,
        alpha: 0.45 * (1 - t),
      });
    }
  }
}
