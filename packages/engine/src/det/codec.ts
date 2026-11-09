/**
 * Compact binary encoding for archives and replays: unsigned LEB128 varints,
 * zigzag for signed values, delta columns for time series. Safe integers only
 * (|v| < 2^53); no 32-bit bitwise ops on values, so large numbers survive.
 */
import { DetError } from './fixed.ts';

/** UTF-8 encode without relying on host globals (the engine has no DOM/Node types). */
export function utf8Encode(s: string): Uint8Array {
  const out: number[] = [];
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

export function utf8Decode(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; ) {
    const x = b[i]!;
    let c: number;
    if (x < 0x80) {
      c = x;
      i += 1;
    } else if (x < 0xe0) {
      c = ((x & 31) << 6) | (b[i + 1]! & 63);
      i += 2;
    } else if (x < 0xf0) {
      c = ((x & 15) << 12) | ((b[i + 1]! & 63) << 6) | (b[i + 2]! & 63);
      i += 3;
    } else {
      c = ((x & 7) << 18) | ((b[i + 1]! & 63) << 12) | ((b[i + 2]! & 63) << 6) | (b[i + 3]! & 63);
      i += 4;
    }
    s += String.fromCodePoint(c);
  }
  return s;
}

export class ByteWriter {
  private buf: Uint8Array;
  private len = 0;

  constructor(initial = 1024) {
    this.buf = new Uint8Array(initial);
  }

  private ensure(extra: number): void {
    if (this.len + extra <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.len + extra) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }

  byte(b: number): void {
    this.ensure(1);
    this.buf[this.len++] = b & 0xff;
  }

  bytes(b: Uint8Array): void {
    this.ensure(b.length);
    this.buf.set(b, this.len);
    this.len += b.length;
  }

  /** Unsigned varint, 0 <= v <= 2^53 - 1. */
  uvar(v: number): void {
    if (v < 0 || !Number.isSafeInteger(v)) throw new DetError(`uvar out of range: ${v}`);
    this.ensure(8);
    while (v >= 128) {
      this.buf[this.len++] = (v % 128) + 128;
      v = Math.floor(v / 128);
    }
    this.buf[this.len++] = v;
  }

  /** Signed varint via zigzag, |v| <= 2^52 - 1. */
  svar(v: number): void {
    // Zigzag would silently turn a half-integer into a valid varint; refuse it.
    if (!Number.isSafeInteger(v)) throw new DetError(`svar out of range: ${v}`);
    this.uvar(v >= 0 ? v * 2 : -v * 2 - 1);
  }

  /** Length-prefixed UTF-8 string. */
  str(s: string): void {
    const b = utf8Encode(s);
    this.uvar(b.length);
    this.bytes(b);
  }

  /** Delta + zigzag column of safe integers. */
  column(values: ArrayLike<number>): void {
    this.uvar(values.length);
    let prev = 0;
    for (let i = 0; i < values.length; i++) {
      const v = values[i]!;
      this.svar(v - prev);
      prev = v;
    }
  }

  finish(): Uint8Array {
    return this.buf.slice(0, this.len);
  }

  get length(): number {
    return this.len;
  }
}

export class ByteReader {
  private pos = 0;
  private readonly buf: Uint8Array;

  constructor(buf: Uint8Array) {
    this.buf = buf;
  }

  get done(): boolean {
    return this.pos >= this.buf.length;
  }

  byte(): number {
    if (this.pos >= this.buf.length) throw new DetError('read past end');
    return this.buf[this.pos++]!;
  }

  bytes(n: number): Uint8Array {
    if (this.pos + n > this.buf.length) throw new DetError('read past end');
    const out = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }

  uvar(): number {
    let v = 0;
    let mul = 1;
    for (;;) {
      const b = this.byte();
      v += (b % 128) * mul;
      if (b < 128) break;
      mul *= 128;
      if (mul > 2 ** 56) throw new DetError('varint too long');
    }
    return v;
  }

  svar(): number {
    const z = this.uvar();
    return z % 2 === 0 ? z / 2 : -(z + 1) / 2;
  }

  str(): string {
    return utf8Decode(this.bytes(this.uvar()));
  }

  column(): number[] {
    const n = this.uvar();
    const out = new Array<number>(n);
    let prev = 0;
    for (let i = 0; i < n; i++) {
      prev += this.svar();
      out[i] = prev;
    }
    return out;
  }
}
