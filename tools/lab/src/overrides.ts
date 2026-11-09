/**
 * Parameter overrides for sweeps: `--set street.kSigmaQ16=49152` (repeatable or
 * comma-separated). Paths address DEFAULT_PARAMS fields; values are the
 * engine's integers (Q16: 65536 = 1.0). Overrides travel to workers as a
 * plain record and are applied to a fresh copy of the defaults.
 */
import { DEFAULT_PARAMS, type Params } from '@tb/engine';

export type Overrides = Record<string, number>;

function lookup(root: unknown, path: string): { parent: Record<string, unknown>; key: string } {
  const parts = path.split('.');
  let node = root as Record<string, unknown>;
  for (let i = 0; i < parts.length - 1; i++) {
    const next = node[parts[i]!];
    if (next === null || typeof next !== 'object') throw new Error(`unknown param "${path}"`);
    node = next as Record<string, unknown>;
  }
  const key = parts[parts.length - 1]!;
  if (typeof node[key] !== 'number') throw new Error(`unknown param "${path}"`);
  return { parent: node, key };
}

/** Parse `a.b=1,c.d=2` style assignments (several strings allowed). */
export function parseOverrides(items: readonly string[]): Overrides {
  const out: Overrides = {};
  for (const item of items) {
    for (const part of item.split(',')) {
      const s = part.trim();
      if (!s) continue;
      const eq = s.indexOf('=');
      if (eq < 0) throw new Error(`--set wants path=value, got "${s}"`);
      const path = s.slice(0, eq).trim();
      const v = Number(
        s
          .slice(eq + 1)
          .trim()
          .replaceAll('_', ''),
      );
      if (!Number.isSafeInteger(v)) throw new Error(`--set ${path}: engine params are integers, got "${s}"`);
      lookup(DEFAULT_PARAMS, path);
      out[path] = v;
    }
  }
  return out;
}

/** DEFAULT_PARAMS with overrides applied (a deep copy; the defaults are never mutated). */
export function applyOverrides(over: Overrides | null | undefined): Params {
  const p = JSON.parse(JSON.stringify(DEFAULT_PARAMS)) as Params;
  if (!over) return p;
  for (const [path, v] of Object.entries(over)) {
    const { parent, key } = lookup(p, path);
    parent[key] = v;
  }
  if (p.fees.rebatePerShare >= p.fees.takerPerShare) {
    throw new Error('fees.rebatePerShare must stay below fees.takerPerShare (no rebate loops)');
  }
  return p;
}

export function describeOverrides(over: Overrides | null | undefined): string {
  const e = Object.entries(over ?? {});
  return e.length ? e.map(([k, v]) => `${k}=${v}`).join(', ') : 'defaults';
}
