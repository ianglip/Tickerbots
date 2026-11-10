/**
 * Reference interpreter: a direct recursive walk of the JSON tree. It is slow
 * and obviously correct, and serves as the oracle for the compiled evaluator
 * (same intents, same memory writes, same traces).
 */
import { type ActionSink, type Controller, mulDiv, mulDivRound, Stream, type UnitView } from '@tb/engine';
import { type EvalCtx, isMuted, preorder, sensorReader } from './compile.ts';
import { actionDef, actionParams, sensorDef } from './params.ts';
import type { Node, Playbook } from './schema.ts';
import { BitLog, encodeTrace } from './trace.ts';
import { parseFactor, parseValue, UNIT_SCALE } from './units.ts';

const ops: Record<string, (a: number, b: number) => boolean> = {
  '>': (a, b) => a > b,
  '>=': (a, b) => a >= b,
  '<': (a, b) => a < b,
  '<=': (a, b) => a <= b,
  '==': (a, b) => a === b,
  '!=': (a, b) => a !== b,
};

export function refController(pb: Playbook): Controller {
  const order = preorder(pb, true);
  const index = new Map(order.map((id, i) => [id, i]));
  return {
    decide(v: UnitView, sink: ActionSink) {
      const ctx: EvalCtx = { mem: v.u.mem.slice(), sink };
      const log = new BitLog();
      let terminal = -1;
      const children = (node: Node): boolean => {
        if (!('ch' in node)) return false;
        for (const c of node.ch) if (visit(c)) return true;
        return false;
      };
      const visit = (id: string): boolean => {
        const node = pb.nodes[id]!;
        if (isMuted(node)) return false;
        switch (node.kind) {
          case 'root':
            return children(node);
          case 'if': {
            const lhs = sensorReader(node.s)(v, ctx);
            const unit = sensorDef(node.s).unit;
            const rhs =
              'c' in node.rhs
                ? parseValue(node.rhs.c, unit)
                : mulDiv(sensorReader(node.rhs.s)(v, ctx), parseFactor(node.rhs.k), 10_000);
            const ok = ops[node.op]!(lhs, rhs) !== (node.not === true);
            log.push(ok);
            return ok ? children(node) : false;
          }
          case 'chance': {
            const ok = v.rand(Stream.CHANCE, index.get(id)!) % 10_000 < parseValue(node.p, 'pct');
            log.push(ok);
            return ok ? children(node) : false;
          }
          case 'mem':
            if (node.scope === 'unit') {
              ctx.mem[node.slot] = node.op === 'set' ? node.v : (ctx.mem[node.slot] ?? 0) + node.v;
              sink.memory('unit', node.slot, 'set', ctx.mem[node.slot]!);
            } else sink.memory('fund', node.slot, node.op, node.v);
            return false;
          case 'say': {
            let x: number;
            if ('c' in node.v) x = node.v.c;
            else {
              const bound = (n: number, lim: number) => Math.max(-lim, Math.min(lim, n));
              const reading = bound(sensorReader(node.v.s)(v, ctx), 100_000_000);
              const k = bound(parseFactor(node.v.k), 10_000_000);
              const den = 10_000 * UNIT_SCALE[sensorDef(node.v.s).unit];
              x = bound(mulDivRound(reading, k, den), 1_000_000);
            }
            sink.say(node.chan, x);
            return false;
          }
          case 'act': {
            const ok = actionDef(node).run(v, sink, actionParams(node));
            log.push(ok);
            if (ok) terminal = index.get(id)!;
            return ok;
          }
        }
      };
      visit(pb.root);
      sink.trace = encodeTrace(terminal, log.bits);
    },
  };
}
