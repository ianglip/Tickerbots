/**
 * Counter-based RNG: Threefry-4x32-20 (Salmon et al., "Parallel random numbers:
 * as easy as 1, 2, 3", SC'11; the Random123 library).
 *
 * It is stateless: the output is a pure function of (key, counter). The engine
 * keys it with the match seed and uses (tick, entity, stream, draw) as the
 * counter, so an NPC's random draw at a tick never depends on what players did,
 * on evaluation order, or on how many draws happened before. Snapshots therefore
 * carry no RNG state. Only 32-bit add/rotate/xor are used, so every JS engine
 * produces identical bits.
 */

const C240 = 0x1bd11bda;

// Rotation constants R_32x4 from Random123's threefry.h, indexed by round % 8.
const R0 = [10, 11, 13, 23, 6, 17, 25, 18] as const;
const R1 = [26, 21, 27, 5, 20, 11, 10, 20] as const;

function rotl(x: number, r: number): number {
  return ((x << r) | (x >>> (32 - r))) >>> 0;
}

/** Threefry-4x32 with `rounds` rounds (20 for production). Writes 4 words into out. */
export function threefry4x32(
  c0: number,
  c1: number,
  c2: number,
  c3: number,
  k0: number,
  k1: number,
  k2: number,
  k3: number,
  out: Uint32Array,
  rounds = 20,
): Uint32Array {
  const ks = [k0 >>> 0, k1 >>> 0, k2 >>> 0, k3 >>> 0, 0];
  ks[4] = (C240 ^ ks[0]! ^ ks[1]! ^ ks[2]! ^ ks[3]!) >>> 0;

  let x0 = (c0 + ks[0]!) >>> 0;
  let x1 = (c1 + ks[1]!) >>> 0;
  let x2 = (c2 + ks[2]!) >>> 0;
  let x3 = (c3 + ks[3]!) >>> 0;

  for (let r = 0; r < rounds; r++) {
    const i = r & 7;
    if ((r & 1) === 0) {
      x0 = (x0 + x1) >>> 0;
      x1 = rotl(x1, R0[i]!) ^ x0;
      x2 = (x2 + x3) >>> 0;
      x3 = rotl(x3, R1[i]!) ^ x2;
    } else {
      x0 = (x0 + x3) >>> 0;
      x3 = rotl(x3, R0[i]!) ^ x0;
      x2 = (x2 + x1) >>> 0;
      x1 = rotl(x1, R1[i]!) ^ x2;
    }
    x1 >>>= 0;
    x3 >>>= 0;
    if ((r & 3) === 3) {
      // Key injection after every 4 rounds.
      const s = (r >>> 2) + 1;
      x0 = (x0 + ks[s % 5]!) >>> 0;
      x1 = (x1 + ks[(s + 1) % 5]!) >>> 0;
      x2 = (x2 + ks[(s + 2) % 5]!) >>> 0;
      x3 = (x3 + ks[(s + 3) % 5]! + s) >>> 0;
    }
  }
  out[0] = x0;
  out[1] = x1;
  out[2] = x2;
  out[3] = x3;
  return out;
}

const TWO32 = 4_294_967_296;

/**
 * Named random streams. Each stream is a separate counter coordinate, so adding
 * a new stream never shifts the draws of an existing one.
 */
export const Stream = {
  RETAIL: 1,
  STREET: 2,
  NPC: 3,
  CHANCE: 4,
  TIEBREAK: 5,
  JITTER: 6,
  TEST: 99,
} as const;
export type StreamId = (typeof Stream)[keyof typeof Stream];

/** A keyed generator. Cheap to create; holds only the key and a scratch buffer. */
export class Rng {
  private readonly k0: number;
  private readonly k1: number;
  private readonly k2: number;
  private readonly buf = new Uint32Array(4);

  /** seedLo/seedHi form a 64-bit match seed; salt separates independent uses of one seed. */
  constructor(seedLo: number, seedHi = 0, salt = 0) {
    this.k0 = seedLo >>> 0;
    this.k1 = seedHi >>> 0;
    this.k2 = salt >>> 0;
  }

  /** Four 32-bit words for one counter. The returned buffer is reused by the next call. */
  words(tick: number, entity: number, stream: number, draw: number): Uint32Array {
    return threefry4x32(tick, entity, stream, draw, this.k0, this.k1, this.k2, 0, this.buf);
  }

  /** One uniform 32-bit word. */
  u32(tick: number, entity: number, stream: number, draw = 0): number {
    return this.words(tick, entity, stream, draw)[0]!;
  }

  /** Uniform integer in [0, n) for 1 <= n <= 2^21 (multiply-high, bias < n / 2^32). */
  below(n: number, tick: number, entity: number, stream: number, draw = 0): number {
    return Math.floor((this.u32(tick, entity, stream, draw) * n) / TWO32);
  }

  /** True with probability bps / 10_000. */
  chanceBps(bps: number, tick: number, entity: number, stream: number, draw = 0): boolean {
    return this.u32(tick, entity, stream, draw) < Math.floor((bps * TWO32) / 10_000);
  }
}
