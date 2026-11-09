import { expect, it } from 'vitest';
import { detDigest, GOLDEN_DET_DIGEST } from './digest.ts';

it('det/ primitives produce the golden digest in this browser engine', () => {
  expect(detDigest()).toBe(GOLDEN_DET_DIGEST);
});
