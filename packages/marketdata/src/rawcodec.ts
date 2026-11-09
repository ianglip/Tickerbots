/**
 * Compact encoding for raw vendor prints ("TB1T" trades, "TB1Q" quotes), used by
 * the resumable backfill part files `part-NNNN.tb1.gz`. Lossless for every field
 * we keep (timestamps to the nanosecond). Isomorphic (no node: imports).
 *
 *   magic (4 bytes) | header JSON (varint length + UTF-8) | delta/zigzag columns
 *
 * Exchange codes, condition lists, tapes and update flags are dictionary coded;
 * time is nanoseconds since `baseUs` (the first print's microsecond).
 */
import { ByteReader, ByteWriter } from '@tb/engine';
import { gunzipSync, gzipSync } from 'fflate';
import type { Quote, Trade } from './frames.ts';

export const TRADES_MAGIC = 'TB1T';
export const QUOTES_MAGIC = 'TB1Q';
const VERSION = 1;

export interface RawMeta {
  symbol: string;
  feed: string;
}

interface RawHeader extends RawMeta {
  v: number;
  kind: 'trades' | 'quotes';
  n: number;
  baseUs: number;
  /** Exchange codes. */
  x: string[];
  /** Condition lists. */
  c: string[][];
  /** Tapes. */
  z: string[];
  /** Trade update flags ('' = none). */
  u?: string[];
}

const EMPTY: readonly string[] = Object.freeze([]);
const interned = new Map<string, readonly string[]>();

/** One shared frozen array per distinct condition list (cheap memoized classification). */
export function internConditions(c: readonly string[] | null | undefined): readonly string[] {
  if (!c || c.length === 0) return EMPTY;
  const key = c.join('\u0001');
  let hit = interned.get(key);
  if (!hit) {
    hit = Object.freeze([...c]);
    if (interned.size < 4_096) interned.set(key, hit);
  }
  return hit;
}

class Dict<T> {
  readonly values: T[] = [];
  private readonly index = new Map<string, number>();
  private readonly key: (v: T) => string;

  constructor(key: (v: T) => string) {
    this.key = key;
  }

  id(v: T): number {
    const k = this.key(v);
    let i = this.index.get(k);
    if (i === undefined) {
      i = this.values.length;
      this.values.push(v);
      this.index.set(k, i);
    }
    return i;
  }
}

const strKey = (s: string) => s;
const listKey = (c: readonly string[]) => c.join('\u0001');

function magic(w: ByteWriter, m: string): void {
  for (let i = 0; i < 4; i++) w.byte(m.charCodeAt(i));
}

function relNs(t: number, ns: number | undefined, baseUs: number): number {
  return (t - baseUs) * 1_000 + (ns ?? 0);
}

export function encodeTrades(meta: RawMeta, trades: readonly Trade[]): Uint8Array {
  const n = trades.length;
  const baseUs = n > 0 ? trades[0]!.t : 0;
  const xs = new Dict<string>(strKey);
  const cs = new Dict<readonly string[]>(listKey);
  const zs = new Dict<string>(strKey);
  const us = new Dict<string>(strKey);
  const t = new Array<number>(n);
  const x = new Array<number>(n);
  const p = new Array<number>(n);
  const s = new Array<number>(n);
  const c = new Array<number>(n);
  const id = new Array<number>(n);
  const z = new Array<number>(n);
  const u = new Array<number>(n);
  for (let k = 0; k < n; k++) {
    const tr = trades[k]!;
    t[k] = relNs(tr.t, tr.ns, baseUs);
    x[k] = xs.id(tr.x);
    p[k] = tr.p;
    s[k] = tr.s;
    c[k] = cs.id(tr.c);
    id[k] = tr.i;
    z[k] = zs.id(tr.z);
    u[k] = us.id(tr.u ?? '');
  }
  const header: RawHeader = {
    v: VERSION,
    kind: 'trades',
    symbol: meta.symbol,
    feed: meta.feed,
    n,
    baseUs,
    x: xs.values,
    c: cs.values.map((v) => [...v]),
    z: zs.values,
    u: us.values,
  };
  const w = new ByteWriter(64 + n * 16);
  magic(w, TRADES_MAGIC);
  w.str(JSON.stringify(header));
  for (const col of [t, x, p, s, c, id, z, u]) w.column(col);
  return gzipSync(w.finish(), { level: 6, mtime: 0 });
}

export function encodeQuotes(meta: RawMeta, quotes: readonly Quote[]): Uint8Array {
  const n = quotes.length;
  const baseUs = n > 0 ? quotes[0]!.t : 0;
  const xs = new Dict<string>(strKey);
  const cs = new Dict<readonly string[]>(listKey);
  const zs = new Dict<string>(strKey);
  const cols = Array.from({ length: 9 }, () => new Array<number>(n));
  for (let k = 0; k < n; k++) {
    const q = quotes[k]!;
    cols[0]![k] = relNs(q.t, q.ns, baseUs);
    cols[1]![k] = xs.id(q.bx);
    cols[2]![k] = q.bp;
    cols[3]![k] = q.bs;
    cols[4]![k] = xs.id(q.ax);
    cols[5]![k] = q.ap;
    cols[6]![k] = q.as;
    cols[7]![k] = cs.id(q.c);
    cols[8]![k] = zs.id(q.z);
  }
  const header: RawHeader = {
    v: VERSION,
    kind: 'quotes',
    symbol: meta.symbol,
    feed: meta.feed,
    n,
    baseUs,
    x: xs.values,
    c: cs.values.map((v) => [...v]),
    z: zs.values,
  };
  const w = new ByteWriter(64 + n * 20);
  magic(w, QUOTES_MAGIC);
  w.str(JSON.stringify(header));
  for (const col of cols) w.column(col);
  return gzipSync(w.finish(), { level: 6, mtime: 0 });
}

function open(bytes: Uint8Array, want: string): { r: ByteReader; h: RawHeader } {
  const raw = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes;
  const r = new ByteReader(raw);
  const got = String.fromCharCode(...r.bytes(4));
  if (got !== want) throw new Error(`not a ${want} part (magic "${got}")`);
  const h = JSON.parse(r.str()) as RawHeader;
  if (h.v !== VERSION) throw new Error(`unsupported ${want} version ${h.v}`);
  return { r, h };
}

function columns(r: ByteReader, count: number, n: number): number[][] {
  const out: number[][] = [];
  for (let k = 0; k < count; k++) {
    const col = r.column();
    if (col.length !== n) throw new Error(`raw column ${k}: ${col.length} values, want ${n}`);
    out.push(col);
  }
  if (!r.done) throw new Error('trailing bytes in raw part');
  return out;
}

function splitNs(rel: number, baseUs: number): { t: number; ns: number } {
  const us = Math.floor(rel / 1_000);
  return { t: baseUs + us, ns: rel - us * 1_000 };
}

export function decodeTrades(bytes: Uint8Array): { meta: RawMeta; trades: Trade[] } {
  const { r, h } = open(bytes, TRADES_MAGIC);
  const [t, x, p, s, c, id, z, u] = columns(r, 8, h.n) as [
    number[],
    number[],
    number[],
    number[],
    number[],
    number[],
    number[],
    number[],
  ];
  const conds = h.c.map(internConditions);
  const updates = h.u ?? [''];
  const trades = new Array<Trade>(h.n);
  for (let k = 0; k < h.n; k++) {
    const { t: us, ns } = splitNs(t[k]!, h.baseUs);
    const tr: Trade = {
      t: us,
      ns,
      x: h.x[x[k]!]!,
      p: p[k]!,
      s: s[k]!,
      c: conds[c[k]!]!,
      i: id[k]!,
      z: h.z[z[k]!]!,
    };
    const upd = updates[u[k]!];
    if (upd) tr.u = upd;
    trades[k] = tr;
  }
  return { meta: { symbol: h.symbol, feed: h.feed }, trades };
}

export function decodeQuotes(bytes: Uint8Array): { meta: RawMeta; quotes: Quote[] } {
  const { r, h } = open(bytes, QUOTES_MAGIC);
  const [t, bx, bp, bs, ax, ap, as, c, z] = columns(r, 9, h.n) as number[][] as [
    number[],
    number[],
    number[],
    number[],
    number[],
    number[],
    number[],
    number[],
    number[],
  ];
  const conds = h.c.map(internConditions);
  const quotes = new Array<Quote>(h.n);
  for (let k = 0; k < h.n; k++) {
    const { t: us, ns } = splitNs(t[k]!, h.baseUs);
    quotes[k] = {
      t: us,
      ns,
      bx: h.x[bx[k]!]!,
      bp: bp[k]!,
      bs: bs[k]!,
      ax: h.x[ax[k]!]!,
      ap: ap[k]!,
      as: as[k]!,
      c: conds[c[k]!]!,
      z: h.z[z[k]!]!,
    };
  }
  return { meta: { symbol: h.symbol, feed: h.feed }, quotes };
}

/** Identity of a trade for de-duplication: same nanosecond, venue and trade id. */
export function tradeKey(tr: Trade): string {
  return `${tr.t}.${tr.ns ?? 0}:${tr.x}:${tr.i}`;
}

/** Identity of a quote for de-duplication (quotes have no id). */
export function quoteKey(q: Quote): string {
  return `${q.t}.${q.ns ?? 0}:${q.bx}${q.bp}x${q.bs}:${q.ax}${q.ap}x${q.as}`;
}
