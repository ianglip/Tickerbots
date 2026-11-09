/**
 * Frame archive format "TBF1" (FrameSeries <-> bytes). Isomorphic: no node:
 * imports, so the web client reads the same files the server writes.
 *
 * Layout, gzip-compressed as a whole (fflate, mtime 0 so output is byte-stable):
 *   "TBF1"                          4 ASCII bytes
 *   header                          varint length + UTF-8 JSON
 *                                   {date, source, tick0, ticks, sessionTicks, symbols, columns, enc}
 *   per symbol, per column          ByteWriter.column: count + delta/zigzag varints
 *
 * Columns o/h/l/c/vwap/bid/ask are stored relative to r of the same tick before
 * delta coding (they hug R, so the deltas stay tiny). Every value must be a safe
 * integer; the encoder throws otherwise.
 */
import {
  ByteReader,
  ByteWriter,
  type FrameSeries,
  type FrameSource,
  type SymbolColumns,
  xxh32,
} from '@tb/engine';
import { gunzipSync, gzipSync } from 'fflate';
import { COLUMN_KEYS } from './frames.ts';

export const FRAME_MAGIC = 'TBF1';
export const FRAME_ENCODING = 1;
const RELATIVE = new Set<string>(['o', 'h', 'l', 'c', 'vwap', 'bid', 'ask']);
const SOURCES = new Set<string>(['sip', 'iexsim', 'live', 'synth', 'fake']);

export interface FrameHeader {
  date: string;
  source: FrameSource;
  tick0: number;
  ticks: number;
  sessionTicks: number;
  symbols: string[];
  columns: string[];
  enc: number;
}

function writeMagic(w: ByteWriter, magic: string): void {
  for (let i = 0; i < magic.length; i++) w.byte(magic.charCodeAt(i));
}

function readMagic(r: ByteReader, magic: string): void {
  const got = String.fromCharCode(...r.bytes(magic.length));
  if (got !== magic) throw new Error(`not a ${magic} archive (magic "${got}")`);
}

/** Uncompressed TBF1 bytes. */
export function encodeSeriesRaw(s: FrameSeries): Uint8Array {
  if (s.cols.length !== s.symbols.length) throw new Error('cols/symbols length mismatch');
  const header: FrameHeader = {
    date: s.date,
    source: s.source,
    tick0: s.tick0,
    ticks: s.ticks,
    sessionTicks: s.sessionTicks,
    symbols: s.symbols,
    columns: [...COLUMN_KEYS],
    enc: FRAME_ENCODING,
  };
  const w = new ByteWriter(64 + s.ticks * s.symbols.length * 16);
  writeMagic(w, FRAME_MAGIC);
  w.str(JSON.stringify(header));
  const rel = new Float64Array(s.ticks);
  for (const [j, cols] of s.cols.entries()) {
    for (const key of COLUMN_KEYS) {
      const col = cols[key];
      if (col.length !== s.ticks)
        throw new Error(`${s.symbols[j]}.${key}: ${col.length} values, want ${s.ticks}`);
      // Zigzag would silently accept half-integers, so check integrality up front.
      for (let i = 0; i < s.ticks; i++) {
        if (!Number.isSafeInteger(col[i]!))
          throw new Error(`${s.symbols[j]}.${key}[${i}] = ${col[i]} is not an integer`);
      }
      if (RELATIVE.has(key)) {
        for (let i = 0; i < s.ticks; i++) rel[i] = col[i]! - cols.r[i]!;
        w.column(rel);
      } else {
        w.column(col);
      }
    }
  }
  return w.finish();
}

/** Gzipped TBF1 bytes (what goes into `*.tf1.gz`). */
export function encodeSeries(s: FrameSeries, level: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 = 6): Uint8Array {
  return gzipSync(encodeSeriesRaw(s), { level, mtime: 0 });
}

export function isGzip(b: Uint8Array): boolean {
  return b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b;
}

/** Decode TBF1 bytes, gzipped or not. */
export function decodeSeries(bytes: Uint8Array): FrameSeries {
  const raw = isGzip(bytes) ? gunzipSync(bytes) : bytes;
  const r = new ByteReader(raw);
  readMagic(r, FRAME_MAGIC);
  const header = parseHeader(r.str());
  const { ticks } = header;
  const cols: SymbolColumns[] = [];
  for (const sym of header.symbols) {
    const out: Partial<Record<(typeof COLUMN_KEYS)[number], Float64Array | Uint8Array>> = {};
    for (const key of header.columns) {
      const values = r.column();
      if (values.length !== ticks) throw new Error(`${sym}.${key}: ${values.length} values, want ${ticks}`);
      if (key === 'flags') {
        const f = new Uint8Array(ticks);
        for (let i = 0; i < ticks; i++) {
          const v = values[i]!;
          if (v < 0 || v > 255) throw new Error(`${sym}.flags[${i}] = ${v}`);
          f[i] = v;
        }
        out.flags = f;
      } else {
        out[key as Exclude<(typeof COLUMN_KEYS)[number], 'flags'>] = Float64Array.from(values);
      }
    }
    const rcol = out.r as Float64Array;
    for (const key of RELATIVE) {
      const col = out[key as 'o'] as Float64Array;
      for (let i = 0; i < ticks; i++) col[i] = col[i]! + rcol[i]!;
    }
    cols.push(out as SymbolColumns);
  }
  if (!r.done) throw new Error('trailing bytes after TBF1 columns');
  return {
    date: header.date,
    source: header.source,
    tick0: header.tick0,
    ticks: header.ticks,
    sessionTicks: header.sessionTicks,
    symbols: header.symbols,
    cols,
  };
}

function parseHeader(json: string): FrameHeader {
  const h = JSON.parse(json) as Partial<FrameHeader>;
  const int = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
  if (
    typeof h.date !== 'string' ||
    typeof h.source !== 'string' ||
    !SOURCES.has(h.source) ||
    !int(h.tick0) ||
    !int(h.ticks) ||
    !int(h.sessionTicks) ||
    !Array.isArray(h.symbols) ||
    !Array.isArray(h.columns)
  ) {
    throw new Error('bad TBF1 header');
  }
  if (h.enc !== FRAME_ENCODING) throw new Error(`unsupported TBF1 encoding ${h.enc}`);
  const want = COLUMN_KEYS.join(',');
  if (h.columns.join(',') !== want) throw new Error(`TBF1 columns ${h.columns.join(',')} != ${want}`);
  return h as FrameHeader;
}

/** xxh32 of the uncompressed encoding: equal digests mean byte-identical frames. */
export function seriesDigest(s: FrameSeries): number {
  return xxh32(encodeSeriesRaw(s));
}
