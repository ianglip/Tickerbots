/** Parse node constants and action parameters from their display strings. */
import {
  ACTION_BY_ID,
  type ActionDef,
  type Args,
  type Params,
  SENSOR_BY_ID,
  type SensorDef,
} from './catalog.ts';
import type { ActNode, SensorRef } from './schema.ts';
import { parseFactor, parseValue } from './units.ts';

export function sensorDef(ref: SensorRef): SensorDef {
  const def = SENSOR_BY_ID.get(ref.id);
  if (!def) throw new Error(`unknown sensor "${ref.id}"`);
  return def;
}

/** Resolve a sensor's arguments with defaults and clamp them to their ranges. */
export function sensorArgs(ref: SensorRef): Args {
  const def = sensorDef(ref);
  const out: Args = {};
  for (const spec of def.args) {
    const raw = ref.a?.[spec.name];
    const v = raw === undefined ? spec.def : raw;
    out[spec.name] = Math.min(spec.max, Math.max(spec.min, v));
  }
  return out;
}

export function actionDef(node: ActNode): ActionDef {
  const def = ACTION_BY_ID.get(node.a);
  if (!def) throw new Error(`unknown action "${node.a}"`);
  return def;
}

const SIDES: Record<string, number> = { buy: 1, sell: -1 };
const SIDES_OR_BOTH: Record<string, number> = { both: 0, buy: 1, sell: -1 };

/** Parse an action's parameters (defaults filled in) into integers. Throws on bad input. */
export function actionParams(node: ActNode): Params {
  const def = actionDef(node);
  const out: Params = {};
  for (const spec of def.params) {
    const raw = node.p?.[spec.name] ?? spec.def;
    let v: number | undefined;
    // A size counted in shares is a whole number of them, not a percentage.
    if (spec.sharesMax !== undefined && node.p?.unit === 'shares') {
      v = parseValue(raw, 'shares');
      if (v < 0 || v > spec.sharesMax) {
        throw new Error(`${node.a}.${spec.name}: ${raw} outside [0, ${spec.sharesMax}] shares`);
      }
      out[spec.name] = v;
      continue;
    }
    if (spec.kind === 'side') v = SIDES[raw];
    else if (spec.kind === 'sideOrBoth') v = SIDES_OR_BOTH[raw];
    else if (spec.kind === 'mode') {
      const k = spec.options?.indexOf(raw) ?? -1;
      v = k >= 0 ? k : undefined;
    } else if (spec.unit === 'factor') v = parseFactor(raw);
    else v = parseValue(raw, spec.unit ?? 'count');
    if (v === undefined) throw new Error(`${node.a}.${spec.name}: bad value "${raw}"`);
    if (spec.kind === 'decimal' && spec.unit && spec.unit !== 'factor') {
      const lo = spec.min === undefined ? undefined : parseValue(String(spec.min), spec.unit);
      const hi = spec.max === undefined ? undefined : parseValue(String(spec.max), spec.unit);
      if ((lo !== undefined && v < lo) || (hi !== undefined && v > hi)) {
        throw new Error(`${node.a}.${spec.name}: ${raw} outside [${spec.min}, ${spec.max}]`);
      }
    }
    out[spec.name] = v;
  }
  return out;
}
