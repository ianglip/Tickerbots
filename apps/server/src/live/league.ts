/**
 * A live session: your locked-in fund against the NPC cast in one pit, stepped
 * as each real 5-second frame seals. Every tick produces a compact delta for
 * spectators; the inputs are recorded so the session replays exactly offline.
 */
import { jitter, RIVAL_BY_ID } from '@tb/content';
import {
  emptyColumns,
  type FrameSeries,
  hex32,
  Match,
  type MatchConfig,
  results,
  UNITS_PER_DOLLAR,
  type UnitClass,
} from '@tb/engine';
import { compile, controllerFor, type Playbook } from '@tb/playbook';
import type { FrameSource, SealedFrame } from './source.ts';

export interface TickDelta {
  i: number;
  r: number;
  half: number;
  streetBid: number;
  streetAsk: number;
  streetBidDepth: number[];
  streetAskDepth: number[];
  book: { unit: number; side: 1 | -1; px: number; qty: number; born: number }[];
  fills: {
    i: number;
    taker: number;
    maker: number;
    side: 1 | -1;
    px: number;
    qty: number;
    kind: number;
    r: number;
  }[];
  pos: number[];
  equity: number[];
  trace: number[] | null;
}

export interface LiveUnit {
  id: number;
  fund: number;
  name: string;
  cls: string;
  npc: boolean;
  badge: string;
  jacket: string;
  capital: number;
}

export interface LiveMeta {
  id: string;
  kind: FrameSource['kind'];
  date: string;
  symbol: string;
  sessionTicks: number;
  units: LiveUnit[];
  player: number;
  playbook: Playbook;
  status: 'waiting' | 'live' | 'closed';
}

export const LIVE_RIVALS = ['larry', 'quinn', 'maya', 'ned'];
const JACKETS = ['#F2B134', '#2FB9A6', '#D9468F', '#9BC53D', '#5BC0EB', '#FF7F51', '#8E6FD8', '#ECE7DA'];
const STREET_LEVELS = 6;

function dateSeed(date: string): number {
  let h = 2_166_136_261;
  for (const ch of date) h = Math.imul(h ^ ch.charCodeAt(0), 16_777_619) >>> 0;
  return h;
}

/** The match configuration for a live session (shared by the live runner and offline re-simulation). */
export function liveConfig(
  date: string,
  symbol: string,
  playbook: Playbook,
  cls: UnitClass,
): Omit<MatchConfig, 'series'> {
  const capital = 1_000_000 * UNITS_PER_DOLLAR;
  const seed = dateSeed(date);
  const rivals = LIVE_RIVALS.map((id, k) => {
    const rv = RIVAL_BY_ID.get(id)!;
    return {
      name: rv.name,
      npc: true,
      units: [
        {
          name: rv.name,
          cls: rv.cls,
          pit: 0,
          capital,
          controller: controllerFor(compile(jitter(rv.playbook, seed + k))),
        },
      ],
    };
  });
  return {
    seed,
    pits: [{ symbol }],
    funds: [
      {
        name: 'You',
        units: [{ name: playbook.name, cls, pit: 0, capital, controller: controllerFor(compile(playbook)) }],
      },
      ...rivals,
    ],
    record: true,
  };
}

export class LiveLeague {
  readonly meta: LiveMeta;
  readonly deltas: TickDelta[] = [];
  private readonly source: FrameSource;
  private readonly series: FrameSeries;
  private readonly symIndex: number;
  private match: Match | null = null;
  private filled = 0;
  private readonly listeners = new Set<(msg: unknown) => void>();
  private readonly cfgBase: Omit<MatchConfig, 'series'>;

  constructor(source: FrameSource, symbol: string, playbook: Playbook, cls: UnitClass) {
    this.source = source;
    this.symIndex = source.symbols.indexOf(symbol);
    if (this.symIndex < 0) throw new Error(`${symbol} is not in the feed`);
    const n = source.sessionTicks;
    this.series = {
      date: source.date,
      source: source.kind === 'iex' ? 'live' : 'synth',
      tick0: 0,
      ticks: n,
      sessionTicks: n,
      symbols: source.symbols,
      cols: source.symbols.map(() => emptyColumns(n)),
    };
    const capital = 1_000_000 * UNITS_PER_DOLLAR;
    this.cfgBase = liveConfig(source.date, symbol, playbook, cls);
    const units: LiveUnit[] = [
      { id: 0, fund: 0, name: playbook.name, cls, npc: false, badge: 'YOU', jacket: JACKETS[0]!, capital },
      ...LIVE_RIVALS.map((id, k) => {
        const rv = RIVAL_BY_ID.get(id)!;
        return {
          id: k + 1,
          fund: k + 1,
          name: rv.name,
          cls: rv.cls,
          npc: true,
          badge: rv.name
            .replace(/[^A-Za-z]/g, '')
            .toUpperCase()
            .slice(0, 3),
          jacket: JACKETS[(k + 1) % JACKETS.length]!,
          capital,
        };
      }),
    ];
    this.meta = {
      id: `${source.date}-${Date.now().toString(36)}`,
      kind: source.kind,
      date: source.date,
      symbol,
      sessionTicks: n,
      units,
      player: 0,
      playbook,
      status: 'waiting',
    };
  }

  subscribe(fn: (msg: unknown) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(msg: unknown): void {
    for (const fn of this.listeners) fn(msg);
  }

  start(onClose?: (league: LiveLeague) => void): void {
    this.meta.status = 'live';
    this.emit({ type: 'meta', meta: this.meta });
    this.source.start(
      (f) => this.onFrame(f),
      () => {
        this.meta.status = 'closed';
        this.emit({ type: 'closed', results: this.match ? results(this.match) : [], hash: this.hash() });
        onClose?.(this);
      },
    );
  }

  stop(): void {
    this.source.stop();
    this.meta.status = 'closed';
  }

  hash(): string {
    return this.match ? hex32(this.match.hash) : '';
  }

  /** Inputs needed to re-simulate this session exactly (frames + config). */
  record(): { meta: LiveMeta; frames: SealedFrame[]; hash: string } {
    const frames: SealedFrame[] = [];
    for (let k = 0; k < this.filled; k++) {
      frames.push({
        k,
        bars: this.series.cols.map((c) => ({
          r: c.r[k]!,
          o: c.o[k]!,
          h: c.h[k]!,
          l: c.l[k]!,
          c: c.c[k]!,
          vwap: c.vwap[k]!,
          v: c.v[k]!,
          n: c.n[k]!,
          vs: c.vs[k]!,
          bid: c.bid[k]!,
          ask: c.ask[k]!,
          flags: c.flags[k]!,
        })),
      });
    }
    return { meta: this.meta, frames, hash: this.hash() };
  }

  private onFrame(f: SealedFrame): void {
    if (f.k !== this.filled) throw new Error(`frame ${f.k} arrived out of order (expected ${this.filled})`);
    f.bars.forEach((b, s) => {
      const c = this.series.cols[s]!;
      c.r[f.k] = b.r;
      c.o[f.k] = b.o;
      c.h[f.k] = b.h;
      c.l[f.k] = b.l;
      c.c[f.k] = b.c;
      c.vwap[f.k] = b.vwap;
      c.v[f.k] = b.v;
      c.n[f.k] = b.n;
      c.vs[f.k] = b.vs;
      c.bid[f.k] = b.bid;
      c.ask[f.k] = b.ask;
      c.flags[f.k] = b.flags;
    });
    this.filled += 1;
    // The match needs frame 0 to exist before it can be built.
    this.match ??= new Match({ ...this.cfgBase, series: this.series });
    const m = this.match;
    while (m.i < this.filled) {
      m.step();
      const pit = m.pits[0]!;
      const k = m.i - 1;
      const d: TickDelta = {
        i: k,
        r: pit.r,
        half: pit.half,
        streetBid: pit.bidStreet.best,
        streetAsk: pit.askStreet.best,
        streetBidDepth: pit.bidStreet.avail.slice(0, STREET_LEVELS),
        streetAskDepth: pit.askStreet.avail.slice(0, STREET_LEVELS),
        book: [...pit.bids, ...pit.asks].map((o) => ({
          unit: o.unit,
          side: o.side,
          px: o.px,
          qty: o.qty,
          born: o.born,
        })),
        fills: m.tickFills.map((x) => ({
          i: k,
          taker: x.taker,
          maker: x.maker,
          side: x.side,
          px: x.px,
          qty: x.qty,
          kind: x.kind,
          r: x.r,
        })),
        pos: m.units.map((u) => u.pos),
        equity: m.units.map((u) => m.equity(u)),
        trace: m.rec?.traces[0]?.[k] ? Array.from(m.rec.traces[0][k]!) : null,
      };
      this.deltas.push(d);
      this.emit({ type: 'tick', d });
    }
  }
}
