/** Plain-language sentences for tickets: what each node says, in the player's words. */
import { ACTION_BY_ID, type Node, SENSOR_BY_ID, type SensorRef, UNIT_LABEL } from '@tb/playbook';

const OPS: Record<string, string> = { '>': '>', '>=': '≥', '<': '<', '<=': '≤', '==': '=', '!=': '≠' };

export function sensorText(ref: SensorRef): string {
  const def = SENSOR_BY_ID.get(ref.id);
  if (!def) return ref.id;
  const parts: string[] = [];
  for (const spec of def.args) {
    const v = ref.a?.[spec.name] ?? spec.def;
    if (spec.kind === 'side') parts.push(v === 1 ? 'bids' : v === -1 ? 'asks' : 'both');
    else if (spec.kind === 'scope') parts.push(v === 1 ? 'fund' : 'unit');
    else if (spec.name === 'n') parts.push(v === 0 ? 'window' : `${v}t`);
    else parts.push(`${spec.name} ${v}`);
  }
  return parts.length ? `${def.label} (${parts.join(', ')})` : def.label;
}

export function nodeKindLabel(node: Node): string {
  switch (node.kind) {
    case 'root':
      return 'Start';
    case 'if':
      return 'If';
    case 'chance':
      return 'Chance';
    case 'mem':
      return 'Memory';
    case 'act':
      return 'Do';
  }
}

export function ticketClass(node: Node): string {
  if (node.kind === 'act') return 'ticket-action';
  if (node.kind === 'if') return 'ticket-condition';
  return 'ticket-logic';
}

function unitLabel(ref: SensorRef): string {
  const def = SENSOR_BY_ID.get(ref.id);
  return def ? UNIT_LABEL[def.unit] : '';
}

export function describe(node: Node): string {
  switch (node.kind) {
    case 'root':
      return 'Every decision starts here';
    case 'if': {
      const lhs = sensorText(node.s);
      const rhs =
        'c' in node.rhs ? `${node.rhs.c}${unitLabel(node.s)}` : `${sensorText(node.rhs.s)} × ${node.rhs.k}`;
      const body = `${lhs} ${OPS[node.op]} ${rhs}`;
      return node.not ? `Not: ${body}` : body;
    }
    case 'chance':
      return `With ${node.p}% chance`;
    case 'mem':
      return node.op === 'set'
        ? `Set ${node.scope} memory ${node.slot} to ${node.v}`
        : `Add ${node.v} to ${node.scope} memory ${node.slot}`;
    case 'act': {
      const def = ACTION_BY_ID.get(node.a);
      if (!def) return node.a;
      const p = (k: string) => node.p?.[k] ?? def.params.find((x) => x.name === k)?.def ?? '';
      switch (node.a) {
        case 'take':
          return p('vs') === 'real'
            ? `Take: ${p('side')} ${p('size')}% only ${-Number(p('limit'))}¢+ better than real`
            : `Take: ${p('side')} ${p('size')}% at the Street${Number(p('limit')) ? ` +${p('limit')}¢` : ''}`;
        case 'post':
          return `Post: ${p('side')} ${p('size')}%, ${p('off')}¢ behind real`;
        case 'quote':
          return p('vs') === 'rival'
            ? `Quote: ${p('improve')}¢ in front of rivals (≥ ${p('floor')}× Street), size ${p('size')}%`
            : `Quote: ${p('width')}× Street width, skew ${p('skew')}%, size ${p('size')}%`;
        case 'cancel':
          return `Cancel ${p('side') === 'both' ? 'all orders' : `${p('side')} orders`}`;
        case 'close':
          return `Close ${p('pct')}% by ${
            p('mode') === 'post'
              ? 'posting at real price'
              : p('mode') === 'street'
                ? 'posting at the Street'
                : 'taking'
          }`;
        case 'hold':
          return 'Hold';
        default:
          return def.label;
      }
    }
  }
}
