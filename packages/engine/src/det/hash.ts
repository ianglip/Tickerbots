/**
 * xxHash32 (Yann Collet). Used for the per-tick replay hash chain and for
 * cheap content hashes. Pure 32-bit integer ops, so identical in every engine.
 */

const P1 = 0x9e3779b1;
const P2 = 0x85ebca77;
const P3 = 0xc2b2ae3d;
const P4 = 0x27d4eb2f;
const P5 = 0x165667b1;

function rotl(x: number, r: number): number {
  return ((x << r) | (x >>> (32 - r))) >>> 0;
}

function readU32(b: Uint8Array, p: number): number {
  return (b[p]! | (b[p + 1]! << 8) | (b[p + 2]! << 16) | (b[p + 3]! << 24)) >>> 0;
}

function round(acc: number, input: number): number {
  acc = (acc + Math.imul(input, P2)) >>> 0;
  return Math.imul(rotl(acc, 13), P1) >>> 0;
}

export function xxh32(input: Uint8Array, seed = 0): number {
  const len = input.length;
  let p = 0;
  let h: number;
  if (len >= 16) {
    let v1 = (seed + P1 + P2) >>> 0;
    let v2 = (seed + P2) >>> 0;
    let v3 = seed >>> 0;
    let v4 = (seed - P1) >>> 0;
    const limit = len - 16;
    do {
      v1 = round(v1, readU32(input, p));
      v2 = round(v2, readU32(input, p + 4));
      v3 = round(v3, readU32(input, p + 8));
      v4 = round(v4, readU32(input, p + 12));
      p += 16;
    } while (p <= limit);
    h = (rotl(v1, 1) + rotl(v2, 7) + rotl(v3, 12) + rotl(v4, 18)) >>> 0;
  } else {
    h = (seed + P5) >>> 0;
  }
  h = (h + len) >>> 0;
  while (p + 4 <= len) {
    h = (h + Math.imul(readU32(input, p), P3)) >>> 0;
    h = Math.imul(rotl(h, 17), P4) >>> 0;
    p += 4;
  }
  while (p < len) {
    h = (h + Math.imul(input[p]!, P5)) >>> 0;
    h = Math.imul(rotl(h, 11), P1) >>> 0;
    p += 1;
  }
  h ^= h >>> 15;
  h = Math.imul(h, P2) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, P3) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/** Fold a value into a running hash: the replay hash chain uses chain(prev, xxh32(tickEvents)). */
export function chain(prev: number, next: number): number {
  const b = new Uint8Array(8);
  b[0] = prev & 0xff;
  b[1] = (prev >>> 8) & 0xff;
  b[2] = (prev >>> 16) & 0xff;
  b[3] = prev >>> 24;
  b[4] = next & 0xff;
  b[5] = (next >>> 8) & 0xff;
  b[6] = (next >>> 16) & 0xff;
  b[7] = next >>> 24;
  return xxh32(b);
}

export function hex32(h: number): string {
  return (h >>> 0).toString(16).padStart(8, '0');
}
