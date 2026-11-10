/**
 * Static checks for a playbook against a format/campaign context: structure,
 * catalog references, parameter ranges, unit compatibility, class kits, unlock
 * tiers and the node budget. Returns human-readable problems (empty = valid).
 */
import { LOGIC_TIER, MAX_TIER, RADIO_TIER, SENSOR_BY_ID, type SensorGroup } from './catalog.ts';
import { preorder } from './compile.ts';
import { actionDef, actionParams } from './params.ts';
import { Playbook, type SensorRef } from './schema.ts';

export interface ValidateOptions {
  /** Highest unlocked tier (default: everything). */
  tier?: number;
  /** Max nodes excluding the root (default: 200). */
  budget?: number;
  /** Sensor groups this bot may not read here, e.g. a bot with no seat at the news desk. */
  denyGroups?: readonly SensorGroup[];
}

export interface Problem {
  node?: string;
  msg: string;
}

export function nodeCount(pb: Playbook): number {
  return Object.keys(pb.nodes).length - 1;
}

export function validate(input: unknown, opts: ValidateOptions = {}): Problem[] {
  const parsed = Playbook.safeParse(input);
  if (!parsed.success) {
    return parsed.error.issues.map((i) => ({ msg: `${i.path.join('.') || 'playbook'}: ${i.message}` }));
  }
  const pb = parsed.data;
  const tier = opts.tier ?? MAX_TIER;
  const budget = opts.budget ?? 200;
  const out: Problem[] = [];

  const root = pb.nodes[pb.root];
  if (root?.kind !== 'root') return [{ msg: 'the root must be a node of kind "root"' }];
  let order: string[];
  try {
    order = preorder(pb);
  } catch (e) {
    return [{ msg: (e as Error).message }];
  }
  const reachable = new Set(order);
  // A loose ticket and its branch are on the board, and checked, but not in the tree.
  for (const l of pb.loose ?? []) {
    if (reachable.has(l.id) || !pb.nodes[l.id] || pb.nodes[l.id]!.kind === 'root') {
      out.push({ node: l.id, msg: 'a loose ticket must be on the board and out of the tree' });
      continue;
    }
    try {
      for (const id of preorder({ ...pb, root: l.id })) {
        if (reachable.has(id)) throw new Error(`node "${id}" appears twice (playbooks are trees)`);
        reachable.add(id);
        order.push(id);
      }
    } catch (e) {
      return [{ msg: (e as Error).message }];
    }
  }
  for (const id of Object.keys(pb.nodes)) {
    if (!reachable.has(id)) out.push({ node: id, msg: 'not connected to the tree' });
  }
  if (nodeCount(pb) > budget)
    out.push({ msg: `${nodeCount(pb)} nodes is over this format's budget of ${budget}` });

  const checkSensor = (id: string, ref: SensorRef): void => {
    const def = SENSOR_BY_ID.get(ref.id);
    if (!def) {
      out.push({ node: id, msg: `unknown sensor "${ref.id}"` });
      return;
    }
    if (def.tier > tier) out.push({ node: id, msg: `sensor "${def.label}" is not unlocked yet` });
    if (opts.denyGroups?.includes(def.group)) {
      out.push({ node: id, msg: `sensor "${def.label}" is not available to this bot here` });
    }
    for (const [k, val] of Object.entries(ref.a ?? {})) {
      const spec = def.args.find((s) => s.name === k);
      if (!spec) out.push({ node: id, msg: `${def.label}: unknown argument "${k}"` });
      else if (val < spec.min || val > spec.max) {
        out.push({ node: id, msg: `${def.label}: ${k} must be between ${spec.min} and ${spec.max}` });
      }
    }
  };

  for (const id of order) {
    const node = pb.nodes[id]!;
    if (node.kind === 'root' && id !== pb.root) out.push({ node: id, msg: 'only one root is allowed' });
    if ((node.kind === 'mem' || node.kind === 'chance') && tier < LOGIC_TIER) {
      out.push({ node: id, msg: `${node.kind === 'mem' ? 'Memory' : 'Chance'} nodes are not unlocked yet` });
    }
    if (node.kind === 'say') {
      if (tier < RADIO_TIER) out.push({ node: id, msg: 'Say nodes are not unlocked yet' });
      if (!('c' in node.v)) checkSensor(id, node.v.s);
    }
    if (node.kind === 'if') {
      for (const ref of 'c' in node.rhs ? [node.s] : [node.s, node.rhs.s]) checkSensor(id, ref);
      if (!('c' in node.rhs)) {
        const a = SENSOR_BY_ID.get(node.s.id);
        const b = SENSOR_BY_ID.get(node.rhs.s.id);
        if (a && b && a.unit !== b.unit)
          out.push({ node: id, msg: `cannot compare ${a.unit} with ${b.unit}` });
      }
    }
    if (node.kind === 'act') {
      try {
        const def = actionDef(node);
        if (def.tier > tier) out.push({ node: id, msg: `action "${def.label}" is not unlocked yet` });
        if (!def.classes.includes(pb.cls)) out.push({ node: id, msg: `${pb.cls} units cannot ${def.label}` });
        actionParams(node);
      } catch (e) {
        out.push({ node: id, msg: (e as Error).message });
      }
    }
  }
  return out;
}
