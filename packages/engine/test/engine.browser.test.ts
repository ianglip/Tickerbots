import { expect, it } from 'vitest';
import { hex32 } from '../src/index.ts';
import { mixedMatch } from './fixtures.ts';
import { GOLDEN_ENGINE_HASH } from './golden.ts';

it('a full reference session hashes identically in this browser engine', () => {
  expect(hex32(mixedMatch(42, 720).run().hash)).toBe(GOLDEN_ENGINE_HASH);
});
