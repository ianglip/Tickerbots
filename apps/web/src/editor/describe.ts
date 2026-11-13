/** Plain-language sentences for tickets: what each node says, in the player's words. */
import { ACTION_BY_ID, type Node, SENSOR_BY_ID, type SensorRef, UNIT_LABEL } from '@tb/playbook';

const OPS: Record<string, string> = { '>': '>', '>=': '≥', '<': '<', '<=': '≤', '==': '=', '!=': '≠' };

/** The news desk's four signals go by letter, so nobody mixes them up with the radio's channels. */
export function signalName(ch: number): string {
  return 'ABCD'.charAt(ch) || String(ch);
}

/** The fund's four radio channels go by number, counted from 1. */
export function radioName(ch: number): string {
  return String(ch + 1);
}

export function sensorText(ref: SensorRef): string {
  const def = SENSOR_BY_ID.get(ref.id);
  if (!def) return ref.id;
  const parts: string[] = [];
  for (const spec of def.args) {
    const v = ref.a?.[spec.name] ?? spec.def;
    if (spec.kind === 'side') parts.push(v === 1 ? 'bids' : v === -1 ? 'asks' : 'both');
    else if (spec.kind === 'scope') parts.push(v === 1 ? 'fund' : 'unit');
    else if (spec.kind === 'signal') parts.push(signalName(v));
    else if (spec.kind === 'radio') parts.push(`channel ${radioName(v)}`);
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
    case 'say':
      return 'Say';
    case 'act':
      return 'Do';
  }
}

/** Which of the three kinds of ticket a node is, by its colour: a check, an action, or logic. */
export function colourOf(node: Node): 'check' | 'action' | 'logic' {
  if (node.kind === 'act') return 'action';
  if (node.kind === 'if') return 'check';
  return 'logic';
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
      const label = unitLabel(node.s);
      // Units that are words stand apart from the number and agree with it: "1 tick", "2 ticks",
      // but "20bp" and "50%".
      const gap = label === 'ticks' || label === 'sh' ? ' ' : '';
      const one = 'c' in node.rhs && Math.abs(Number(node.rhs.c)) === 1;
      const unit = label === 'ticks' && one ? 'tick' : label;
      const rhs =
        'c' in node.rhs ? `${node.rhs.c}${gap}${unit}` : `${sensorText(node.rhs.s)} × ${node.rhs.k}`;
      const body = `${lhs} ${OPS[node.op]} ${rhs}`;
      return node.not ? `Not: ${body}` : body;
    }
    case 'chance':
      return `With ${node.p}% chance`;
    case 'mem':
      return node.op === 'set'
        ? `Set ${node.scope} memory ${node.slot} to ${node.v}`
        : `Add ${node.v} to ${node.scope} memory ${node.slot}`;
    case 'say': {
      const what =
        'c' in node.v
          ? String(node.v.c)
          : `${sensorText(node.v.s)}${node.v.k === '1' ? '' : ` × ${node.v.k}`}`;
      return `Say ${what} on radio channel ${radioName(node.chan)}`;
    }
    case 'act': {
      const def = ACTION_BY_ID.get(node.a);
      if (!def) return node.a;
      const p = (k: string) => node.p?.[k] ?? def.params.find((x) => x.name === k)?.def ?? '';
      // A size is a percentage of the position cap unless the ticket counts it in shares.
      const size = p('unit') === 'shares' ? `${p('size')} sh` : `${p('size')}%`;
      switch (node.a) {
        case 'take':
          return p('vs') === 'real'
            ? `Take: ${p('side')} ${size} only ${-Number(p('limit'))}¢+ better than real`
            : `Take: ${p('side')} ${size} at the Street${Number(p('limit')) ? ` +${p('limit')}¢` : ''}`;
        case 'post':
          return `Post: ${p('side')} ${size}, ${p('off')}¢ behind real`;
        case 'quote':
          return p('vs') === 'rival'
            ? `Quote: ${p('improve')}¢ in front of rivals (≥ ${p('floor')}× Street), size ${size}`
            : `Quote: ${p('width')}× Street width, skew ${p('skew')}%, size ${size}`;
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
