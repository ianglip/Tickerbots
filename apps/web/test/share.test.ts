import { LEVELS } from '@tb/content';
import { describe, expect, it } from 'vitest';
import { fromShareCode, toShareCode } from '../src/editor/share.ts';

describe('share codes', () => {
  it('round-trip every starter playbook', async () => {
    for (const lv of LEVELS) {
      const code = await toShareCode(lv.starter);
      expect(code.startsWith('TB1.')).toBe(true);
      expect(await fromShareCode(code)).toEqual(lv.starter);
    }
  });

  it('reject foreign and damaged codes with a clear message', async () => {
    await expect(fromShareCode('hello')).rejects.toThrow(/not a Tickerbots share code/);
    await expect(fromShareCode('TB1.!!!!')).rejects.toThrow(/damaged/);
  });
});
