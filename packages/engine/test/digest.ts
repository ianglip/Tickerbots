/**
 * A determinism digest over the det/ primitives. The Node unit test and the
 * browser test (Chromium, Firefox, WebKit) must all produce GOLDEN_DET_DIGEST.
 * If an intentional change to det/ alters it, update the constant in one place.
 */
import { ByteReader, ByteWriter, divRound, isqrt, mulDiv, Rng, Stream, xxh32 } from '../src/index.ts';

export const GOLDEN_DET_DIGEST = 'e8127660:48758';

export function detDigest(): string {
  const rng = new Rng(0xc0ffee, 0x5eed, 7);
  const w = new ByteWriter();
  const values: number[] = [];
  for (let tick = 0; tick < 2_000; tick++) {
    const words = rng.words(tick, tick % 13, Stream.TEST, tick % 5);
    const a = words[0]! % 2_000_000_000;
    const b = (words[1]! % 4_000_000) - 2_000_000;
    const c = (words[2]! % 999_983) + 1;
    const big = a * 1_000 + (words[3]! % 1_000);
    values.push(mulDiv(a, b, c), divRound(b, c), isqrt(big), rng.below(1_000_003, tick, 1, Stream.TEST));
    w.svar(values[values.length - 4]!);
    w.uvar(values[values.length - 2]!);
  }
  w.column(values);
  const bytes = w.finish();
  const r = new ByteReader(bytes);
  for (let i = 0; i < 2_000; i++) {
    r.svar();
    r.uvar();
  }
  const back = r.column();
  if (back.length !== values.length || back.some((v, i) => v !== values[i])) {
    throw new Error('codec round-trip mismatch');
  }
  return `${xxh32(bytes, 1).toString(16).padStart(8, '0')}:${bytes.length}`;
}
