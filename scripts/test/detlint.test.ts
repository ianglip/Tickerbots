import { describe, expect, it } from 'vitest';
import { lintSource } from '../detlint.ts';

const lint = (src: string) => lintSource('engine/src/x.ts', src).map((f) => f.msg);

describe('detlint', () => {
  it('rejects a planted Math.exp', () => {
    expect(lint('export const f = (x: number) => Math.exp(x);')).toEqual([
      expect.stringContaining('Math.exp is banned'),
    ]);
  });

  it('rejects float-leaking and host-dependent constructs', () => {
    const msgs = lint(`
      const a = 2 ** 8;
      const b = 7 / 2;
      const c = Date.now();
      const d = [3, 1].sort();
      const e = 'a'.localeCompare('b');
      async function g() { await 1; }
      import('node:fs');
    `);
    expect(msgs.some((m) => m.includes('`**`'))).toBe(true);
    expect(msgs.some((m) => m.includes('raw `/`'))).toBe(true);
    expect(msgs.some((m) => m.includes('`Date`'))).toBe(true);
    expect(msgs.some((m) => m.includes('comparator'))).toBe(true);
    expect(msgs.some((m) => m.includes('locale'))).toBe(true);
    expect(msgs.some((m) => m.includes('async'))).toBe(true);
    expect(msgs.some((m) => m.includes('await'))).toBe(true);
  });

  it('allows integer helpers, comparators and shadowed names', () => {
    expect(
      lint(`
        import { divFloor } from './det/index.ts';
        export function f(xs: number[], Date: number) {
          return Math.floor(divFloor(Math.max(1, Date), 3)) + xs.sort((a, b) => a - b).length;
        }
        const o = { process: 1 }; o.process;
      `),
    ).toEqual([]);
  });

  it('rejects disallowed imports', () => {
    expect(lint(`import { readFileSync } from 'node:fs';`)).toEqual([
      expect.stringContaining('not allowed in engine code'),
    ]);
  });
});
