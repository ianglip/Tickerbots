/**
 * Compile a playbook into a fast controller. The tree is flattened in preorder:
 * a passing Condition steps into its subtree (i + 1); a failing one jumps past it
 * (end[i]). The first applicable Action ends the decision; Memory and Say nodes run
 * and continue. Constants are pre-scaled to integers so evaluation is integer-only.
 */
import {
  type ActionSink,
  type Controller,
  clamp,
  mulDiv,
  mulDivRound,
  Stream,
  type UnitView,
} from '@tb/engine';
import type { Args, Params } from './catalog.ts';
import { actionDef, actionParams, sensorArgs, sensorDef } from './params.ts';
import type { IfNode, Node, Playbook, SayNode, SensorRef } from './schema.ts';
import {
  BitLog,
  encodeTrace,
  K_ACT,
  K_CHANCE,
  K_IF,
  K_MEM,
  K_ROOT,
  K_SAY,
  type TraceShape,
} from './trace.ts';
import { parseFactor, parseValue, UNIT_SCALE } from './units.ts';

export interface EvalCtx {
  /** This unit's memory, live within the current decision. */
  mem: number[];
  sink: ActionSink;
}

type Reader = (v: UnitView, ctx: EvalCtx) => number;

export interface CompiledPlaybook extends TraceShape {
  pb: Playbook;
  /** Node ids in preorder (index 0 is the root). */
  ids: string[];
  /** Map node id → preorder index. */
  index: Map<string, number>;
  cond: (((v: UnitView, ctx: EvalCtx) => boolean) | null)[];
  act: (((v: UnitView, sink: ActionSink) => boolean) | null)[];
  mem: ({ scope: 'unit' | 'fund'; slot: number; op: 'set' | 'add'; v: number } | null)[];
  say: ({ chan: number; read: Reader } | null)[];
  chanceBps: Int32Array;
}

/** A node the bot reads past: it is muted. Nothing under it is read either. */
export function isMuted(node: Node | undefined): boolean {
  return !!node && node.kind !== 'root' && node.off === true;
}

/**
 * The tree's node ids in reading order. With `live`, muted nodes and everything under
 * them are left out: that is the order the bot evaluates, and the one traces index.
 */
export function preorder(pb: Playbook, live = false): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) throw new Error(`node "${id}" appears twice (playbooks are trees)`);
    seen.add(id);
    const node = pb.nodes[id];
    if (!node) throw new Error(`missing node "${id}"`);
    if (live && isMuted(node)) return;
    ids.push(id);
    if ('ch' in node) for (const c of node.ch) visit(c);
  };
  visit(pb.root);
  return ids;
}

export function sensorReader(ref: SensorRef): Reader {
  const def = sensorDef(ref);
  const args: Args = sensorArgs(ref);
  if (def.id === 'mem' && args.scope !== 1) {
    const slot = args.slot!;
    return (_v, ctx) => ctx.mem[slot] ?? 0;
  }
  return (v) => def.read(v, args);
}

function condition(node: IfNode): (v: UnitView, ctx: EvalCtx) => boolean {
  const lhs = sensorReader(node.s);
  const unit = sensorDef(node.s).unit;
  let rhs: Reader;
  if ('c' in node.rhs) {
    const c = parseValue(node.rhs.c, unit);
    rhs = () => c;
  } else {
    const other = sensorReader(node.rhs.s);
    const k = parseFactor(node.rhs.k);
    rhs = (v, ctx) => mulDiv(other(v, ctx), k, 10_000);
  }
  const not = node.not === true;
  const cmp = compare(node.op);
  return (v, ctx) => cmp(lhs(v, ctx), rhs(v, ctx)) !== not;
}

/** The largest number a radio channel carries, either way. */
export const SAY_MAX = 1_000_000;
/** Bounds on a reading and on its multiplier before they are multiplied, so the product stays exact. */
const SAY_MAX_IN = 100_000_000;
const SAY_MAX_K = 10_000_000;

/**
 * What a Say node sends: a whole number, or a sensor's reading in its display unit
 * times k ("position × 1" says 50 when the position is 50%), rounded and clamped.
 */
export function sayReader(node: SayNode): Reader {
  if ('c' in node.v) {
    const c = node.v.c;
    return () => c;
  }
  const read = sensorReader(node.v.s);
  const den = 10_000 * UNIT_SCALE[sensorDef(node.v.s).unit];
  const k = clamp(parseFactor(node.v.k), -SAY_MAX_K, SAY_MAX_K);
  return (v, ctx) =>
    clamp(mulDivRound(clamp(read(v, ctx), -SAY_MAX_IN, SAY_MAX_IN), k, den), -SAY_MAX, SAY_MAX);
}

function compare(op: IfNode['op']): (a: number, b: number) => boolean {
  switch (op) {
    case '>':
      return (a, b) => a > b;
    case '>=':
      return (a, b) => a >= b;
    case '<':
      return (a, b) => a < b;
    case '<=':
      return (a, b) => a <= b;
    case '==':
      return (a, b) => a === b;
    case '!=':
      return (a, b) => a !== b;
  }
}

export function compile(pb: Playbook): CompiledPlaybook {
  const ids = preorder(pb, true);
  const n = ids.length;
  if (n > 65_535) throw new Error('playbook too large');
  const index = new Map(ids.map((id, i) => [id, i]));
  const kind = new Uint8Array(n);
  const end = new Uint16Array(n);
  const cond: CompiledPlaybook['cond'] = new Array(n).fill(null);
  const act: CompiledPlaybook['act'] = new Array(n).fill(null);
  const mem: CompiledPlaybook['mem'] = new Array(n).fill(null);
  const say: CompiledPlaybook['say'] = new Array(n).fill(null);
  const chanceBps = new Int32Array(n);

  const subtreeEnd = (i: number): number => {
    const node = pb.nodes[ids[i]!]!;
    let e = i + 1;
    // A muted child is not in the compiled order.
    if ('ch' in node) for (const c of node.ch) if (index.has(c)) e = subtreeEnd(index.get(c)!);
    end[i] = e;
    return e;
  };
  subtreeEnd(0);

  ids.forEach((id, i) => {
    const node: Node = pb.nodes[id]!;
    switch (node.kind) {
      case 'root':
        kind[i] = K_ROOT;
        if (i !== 0) throw new Error('root must be the tree root');
        break;
      case 'if':
        kind[i] = K_IF;
        cond[i] = condition(node);
        break;
      case 'chance':
        kind[i] = K_CHANCE;
        chanceBps[i] = parseValue(node.p, 'pct');
        break;
      case 'mem':
        kind[i] = K_MEM;
        mem[i] = { scope: node.scope, slot: node.slot, op: node.op, v: node.v };
        break;
      case 'say':
        kind[i] = K_SAY;
        say[i] = { chan: node.chan, read: sayReader(node) };
        break;
      case 'act': {
        kind[i] = K_ACT;
        const def = actionDef(node);
        if (!def.classes.includes(pb.cls)) throw new Error(`${pb.cls} units cannot use "${node.a}"`);
        const params: Params = actionParams(node);
        act[i] = (v, sink) => def.run(v, sink, params);
        break;
      }
    }
  });
  return { pb, ids, index, kind, end, cond, act, mem, say, chanceBps };
}

/** Run one decision. Returns the executed action's preorder index, or -1. */
export function evaluate(c: CompiledPlaybook, v: UnitView, sink: ActionSink, log: BitLog | null): number {
  const ctx: EvalCtx = { mem: v.u.mem.slice(), sink };
  const n = c.kind.length;
  let i = 1;
  while (i < n) {
    switch (c.kind[i]) {
      case K_IF: {
        const ok = c.cond[i]!(v, ctx);
        log?.push(ok);
        i = ok ? i + 1 : c.end[i]!;
        break;
      }
      case K_CHANCE: {
        const ok = v.rand(Stream.CHANCE, i) % 10_000 < c.chanceBps[i]!;
        log?.push(ok);
        i = ok ? i + 1 : c.end[i]!;
        break;
      }
      case K_MEM: {
        const m = c.mem[i]!;
        if (m.scope === 'unit') {
          ctx.mem[m.slot] = m.op === 'set' ? m.v : (ctx.mem[m.slot] ?? 0) + m.v;
          sink.memory('unit', m.slot, 'set', ctx.mem[m.slot]!);
        } else sink.memory('fund', m.slot, m.op, m.v);
        i += 1;
        break;
      }
      case K_SAY: {
        const s = c.say[i]!;
        sink.say(s.chan, s.read(v, ctx));
        i += 1;
        break;
      }
      case K_ACT: {
        const ok = c.act[i]!(v, sink);
        log?.push(ok);
        if (ok) return i;
        i += 1;
        break;
      }
      default:
        i += 1;
    }
  }
  return -1;
}

/** A controller that runs the compiled playbook and records a trace for the debugger. */
export function controllerFor(c: CompiledPlaybook, trace = true): Controller {
  return {
    decide(v, sink) {
      const log = trace ? new BitLog() : null;
      const terminal = evaluate(c, v, sink, log);
      if (log) sink.trace = encodeTrace(terminal, log.bits);
    },
  };
}

export { K_ACT, K_CHANCE, K_IF, K_MEM, K_ROOT, K_SAY };
