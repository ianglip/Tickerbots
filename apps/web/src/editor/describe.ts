/**
 * Plain-language sentences for tickets: what each node says, in the player's words. On a coin level
 * (`coin`) a distance is counted in price steps and a size in coins (ui/market.ts); the numbers a ticket
 * stores are the same.
 */
import { lotsToCoins } from '@tb/content';
import {
  ACTION_BY_ID,
  type Node,
  SENSOR_BY_ID,
  type SensorRef,
  UNIT_LABEL,
  type ValueUnit,
} from '@tb/playbook';
import { type Coin, sizeUnit, stepText } from '../ui/market.ts';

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

/** A number of lots as the coins a player reads and types: "2.5" for 250 lots of bitcoin. */
export function coinsOf(coin: NonNullable<Coin>, lots: string | number): string {
  return String(Number(lotsToCoins(coin, Number(lots)).toFixed(8)));
}

/**
 * A number a check compares with, and its unit, on a coin level: a distance in price steps, a size in
 * coins. Null where the stock's own words stand (every other unit, and every stock level).
 */
export function coinValueText(unit: ValueUnit | undefined, c: string, coin: Coin): string | null {
  if (!coin) return null;
  if (unit === 'cents') return stepText(coin, c);
  if (unit === 'shares') return `${coinsOf(coin, c)} ${sizeUnit(coin)}`;
  return null;
}

export function describe(node: Node, coin: Coin = null): string {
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
        'c' in node.rhs
          ? (coinValueText(SENSOR_BY_ID.get(node.s.id)?.unit, node.rhs.c, coin) ??
            `${node.rhs.c}${gap}${unit}`)
          : `${sensorText(node.rhs.s)} × ${node.rhs.k}`;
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
      // A size is a percentage of the position cap unless the ticket counts it in shares (on a coin, coins).
      const size =
        p('unit') !== 'shares'
          ? `${p('size')}%`
          : coin
            ? `${coinsOf(coin, p('size'))} ${sizeUnit(coin)}`
            : `${p('size')} sh`;
      // A distance: cents on a stock, price steps on a coin.
      const far = (n: string | number) => (coin ? stepText(coin, n) : `${n}¢`);
      switch (node.a) {
        case 'take':
          return p('vs') === 'real'
            ? coin
              ? `Take: ${p('side')} ${size} only ${far(-Number(p('limit')))} or more better than real`
              : `Take: ${p('side')} ${size} only ${-Number(p('limit'))}¢+ better than real`
            : `Take: ${p('side')} ${size} at the Street${Number(p('limit')) ? ` +${far(p('limit'))}` : ''}`;
        case 'post':
          return `Post: ${p('side')} ${size}, ${far(p('off'))} behind real${p('only') === 'reduce' ? ', reduce only' : ''}`;
        case 'quote':
          return p('vs') === 'rival'
            ? `Quote: ${far(p('improve'))} in front of rivals (≥ ${p('floor')}× Street), size ${size}`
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
