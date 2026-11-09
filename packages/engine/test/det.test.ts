import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ByteReader,
  ByteWriter,
  divFloor,
  divRound,
  formatUnits,
  isqrt,
  mulDiv,
  parseUnits,
  threefry4x32,
  utf8Decode,
  utf8Encode,
  xxh32,
} from '../src/index.ts';
import { detDigest, GOLDEN_DET_DIGEST } from './digest.ts';

const big = (n: number) => BigInt(n);
const floorDivBig = (n: bigint, d: bigint) => {
  const q = n / d;
  return n % d !== 0n && n < 0n !== d < 0n ? q - 1n : q;
};

describe('fixed-point arithmetic', () => {
  it('divFloor is exact floor division for safe integers', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -(2 ** 52), max: 2 ** 52 }),
        fc.integer({ min: -(2 ** 30), max: 2 ** 30 }).filter((d) => d !== 0),
        (n, d) => {
          expect(big(divFloor(n, d))).toBe(floorDivBig(big(n), big(d)));
        },
      ),
      { numRuns: 5_000 },
    );
  });

  it('divFloor survives the float-rounding edge cases', () => {
    const n = 2 ** 53 - 1;
    for (const d of [3, 7, 9_999_991, 2 ** 26 + 1]) {
      expect(big(divFloor(n, d))).toBe(floorDivBig(big(n), big(d)));
      expect(big(divFloor(-n, d))).toBe(floorDivBig(-big(n), big(d)));
    }
  });

  it('mulDiv matches BigInt and rejects overflow', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -(2 ** 26), max: 2 ** 26 }),
        fc.integer({ min: -(2 ** 26), max: 2 ** 26 }),
        fc.integer({ min: 1, max: 2 ** 31 }),
        (a, b, c) => {
          expect(big(mulDiv(a, b, c))).toBe(floorDivBig(big(a) * big(b), big(c)));
        },
      ),
      { numRuns: 5_000 },
    );
    expect(() => mulDiv(2 ** 40, 2 ** 20, 3)).toThrow(/overflow/);
  });

  it('divRound rounds half up', () => {
    expect(divRound(5, 2)).toBe(3);
    expect(divRound(-5, 2)).toBe(-2);
    expect(divRound(7, 3)).toBe(2);
    expect(divRound(-7, 3)).toBe(-2);
    expect(divRound(1, -2)).toBe(0);
  });

  it('parses and formats decimal units exactly', () => {
    expect(parseUnits('123.45')).toBe(1_234_500);
    expect(parseUnits('-0.0001')).toBe(-1);
    expect(parseUnits('42')).toBe(420_000);
    expect(formatUnits(1_234_567)).toBe('123.4567');
    expect(formatUnits(-1)).toBe('-0.0001');
    expect(formatUnits(1_234_567, 2)).toBe('123.45');
    expect(() => parseUnits('1.23456')).toThrow();
  });
});

describe('isqrt', () => {
  it('is exact floor sqrt', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }), (n) => {
        const r = isqrt(n);
        expect(big(r) * big(r) <= big(n)).toBe(true);
        expect((big(r) + 1n) * (big(r) + 1n) > big(n)).toBe(true);
      }),
      { numRuns: 5_000 },
    );
    expect(isqrt(Number.MAX_SAFE_INTEGER)).toBe(94_906_265);
  });
});

describe('Threefry-4x32-20 known-answer vectors (Random123 kat_vectors)', () => {
  const out = new Uint32Array(4);
  const hex = (w: Uint32Array) => Array.from(w, (x) => x.toString(16).padStart(8, '0')).join(' ');

  it('zero counter, zero key', () => {
    threefry4x32(0, 0, 0, 0, 0, 0, 0, 0, out, 20);
    expect(hex(out)).toBe('9c6ca96a e17eae66 fc10ecd4 5256a7d8');
  });

  it('all-ones counter and key', () => {
    const f = 0xffffffff;
    threefry4x32(f, f, f, f, f, f, f, f, out, 20);
    expect(hex(out)).toBe('2a881696 57012287 f6c7446e a16a6732');
  });

  it('pi digits', () => {
    threefry4x32(
      0x243f6a88,
      0x85a308d3,
      0x13198a2e,
      0x03707344,
      0xa4093822,
      0x299f31d0,
      0x082efa98,
      0xec4e6c89,
      out,
      20,
    );
    expect(hex(out)).toBe('59cd1dbb b8879579 86b5d00c ac8b6d84');
  });
});

describe('xxh32 test vectors', () => {
  const enc = utf8Encode;
  it('matches the reference implementation', () => {
    expect(xxh32(enc(''))).toBe(0x02cc5d05);
    expect(xxh32(enc('abc'))).toBe(0x32d153ff);
    expect(xxh32(enc('Nobody inspects the spammish repetition'))).toBe(0xe2293b2f);
  });
});

describe('codec', () => {
  it('round-trips varints, zigzag and delta columns', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: -(2 ** 50), max: 2 ** 50 }), { maxLength: 200 }),
        fc.nat({ max: Number.MAX_SAFE_INTEGER }),
        fc.string(),
        (col, u, s) => {
          const w = new ByteWriter(4);
          w.uvar(u);
          w.str(s);
          w.column(col);
          const r = new ByteReader(w.finish());
          expect(r.uvar()).toBe(u);
          expect(r.str()).toBe(s);
          expect(r.column()).toEqual(col);
          expect(r.done).toBe(true);
        },
      ),
      { numRuns: 1_000 },
    );
  });
});

describe('determinism digest', () => {
  it('matches the golden value shared with the browser tests', () => {
    expect(detDigest()).toBe(GOLDEN_DET_DIGEST);
  });

  it('utf8 helpers round-trip all code point ranges', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (s) => {
        expect(utf8Decode(utf8Encode(s))).toBe(s);
      }),
    );
  });
});

describe('codec input checks', () => {
  it('refuses non-integers instead of encoding them silently', () => {
    const w = new ByteWriter();
    expect(() => w.svar(2.5)).toThrow(/out of range/);
    expect(() => w.column([1, 2.5])).toThrow(/out of range/);
    expect(() => w.uvar(-1)).toThrow(/out of range/);
  });
});
