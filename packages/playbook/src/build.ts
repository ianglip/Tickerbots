/**
 * A compact builder for writing playbooks in code (NPCs, campaign starters,
 * tests). Produces ordinary Playbook JSON with ids assigned in preorder.
 *
 *   playbook('larry', 'Lazy Larry', 'maker', [
 *     when(s('phase', { n: 4 }), '==', '0', [act('quote', { width: '0.8' })]),
 *     act('hold'),
 *   ]);
 */
import type { Node, Op, Playbook, SensorRef, UnitClassSchema } from './schema.ts';

type NodeBody = Node extends infer N ? (N extends { ch: string[] } ? Omit<N, 'ch'> : N) : never;

export interface Built {
  body: NodeBody;
  children: Built[];
}

export function s(id: string, a?: Record<string, number>): SensorRef {
  return a ? { id, a } : { id };
}

type Rhs = string | { s: SensorRef; k: string };

export function when(
  sensor: SensorRef | string,
  op: Op,
  rhs: Rhs,
  children: Built[],
  opts: { not?: boolean; note?: string } = {},
): Built {
  const ref = typeof sensor === 'string' ? s(sensor) : sensor;
  const body = {
    kind: 'if' as const,
    s: ref,
    op,
    rhs: typeof rhs === 'string' ? { c: rhs } : rhs,
    ...(opts.not ? { not: true } : {}),
    ...(opts.note ? { note: opts.note } : {}),
  };
  return { body, children };
}

export function chance(pct: string, children: Built[], note?: string): Built {
  return { body: { kind: 'chance', p: pct, ...(note ? { note } : {}) }, children };
}

export function mem(
  scope: 'unit' | 'fund',
  slot: number,
  op: 'set' | 'add',
  v: number,
  note?: string,
): Built {
  return { body: { kind: 'mem', scope, slot, op, v, ...(note ? { note } : {}) }, children: [] };
}

/** Say a whole number, or a sensor's reading (in its display unit) times k, on a radio channel. */
export function say(chan: number, v: number | { s: SensorRef | string; k?: string }, note?: string): Built {
  const what =
    typeof v === 'number' ? { c: v } : { s: typeof v.s === 'string' ? s(v.s) : v.s, k: v.k ?? '1' };
  return { body: { kind: 'say', chan, v: what, ...(note ? { note } : {}) }, children: [] };
}

export function act(a: string, p?: Record<string, string>, note?: string): Built {
  return { body: { kind: 'act', a, ...(p ? { p } : {}), ...(note ? { note } : {}) }, children: [] };
}

export function playbook(
  id: string,
  name: string,
  cls: (typeof UnitClassSchema)['options'][number],
  children: Built[],
): Playbook {
  const nodes: Record<string, Node> = {};
  let next = 1;
  const emit = (b: Built): string => {
    const nid = `n${next++}`;
    const ch: string[] = [];
    const leaf = b.body.kind === 'act' || b.body.kind === 'mem' || b.body.kind === 'say';
    nodes[nid] = (leaf ? b.body : { ...b.body, ch }) as Node;
    for (const c of b.children) ch.push(emit(c));
    return nid;
  };
  const ch: string[] = [];
  nodes.root = { kind: 'root', ch };
  for (const c of children) ch.push(emit(c));
  return { v: 1, id, name, cls, root: 'root', nodes };
}
