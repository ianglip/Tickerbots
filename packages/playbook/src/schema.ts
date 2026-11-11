/**
 * Playbook JSON schema (v1). A playbook is a tree stored as a flat node map:
 * evaluation order is exactly each node's `ch` list order (no positional or
 * angle-based ambiguity). Constants are decimal strings in display units
 * ("1.5" cents, "2" bps, "50" %), converted to integers at compile time.
 *
 * Any node but the root may be muted (`off`). A muted node, with everything under
 * it, is left out when the playbook is compiled: the bot reads as if it were not
 * there. It stays on the board, still counts toward the budget, and is still
 * checked like any other node.
 */
import { z } from 'zod';

// Zod builds faster parsers with eval where a page allows it, and asks first. The hosted game forbids
// eval (its Content-Security-Policy, apps/web/public/_headers), where even the question is logged as an
// error. Playbooks are small: the plain parsers are quick enough everywhere.
z.config({ jitless: true });

const Decimal = z.string().regex(/^-?\d+(\.\d{1,4})?$/, 'decimal with at most 4 places');
const Id = z.string().min(1).max(40);
/** What every node but the root may carry: a note for the player, and the mute switch. */
const Extras = { note: z.string().max(200).optional(), off: z.boolean().optional() };

export const SensorRef = z.object({
  id: z.string().min(1),
  /** Integer arguments (lookback ticks, side 1/-1, slot...). */
  a: z.record(z.string(), z.number().int()).optional(),
});
export type SensorRef = z.infer<typeof SensorRef>;

export const Op = z.enum(['>', '>=', '<', '<=', '==', '!=']);
export type Op = z.infer<typeof Op>;

const Rhs = z.union([
  z.object({ c: Decimal }),
  /** Compare against another sensor's value times k. */
  z.object({ s: SensorRef, k: Decimal }),
]);

export const RootNode = z.object({ kind: z.literal('root'), ch: z.array(Id) });
export const IfNode = z.object({
  kind: z.literal('if'),
  s: SensorRef,
  op: Op,
  rhs: Rhs,
  not: z.boolean().optional(),
  ch: z.array(Id),
  ...Extras,
});
export const ChanceNode = z.object({
  kind: z.literal('chance'),
  /** Probability in percent, e.g. "25". */
  p: Decimal,
  ch: z.array(Id),
  ...Extras,
});
export const MemNode = z.object({
  kind: z.literal('mem'),
  scope: z.enum(['unit', 'fund']),
  slot: z.number().int().min(0).max(7),
  op: z.enum(['set', 'add']),
  v: z.number().int().min(-1_000_000).max(1_000_000),
  ...Extras,
});
export const SayNode = z.object({
  kind: z.literal('say'),
  /** Radio channel, 0–3. Not named `ch`: on the nodes that have one, `ch` is the list of children. */
  chan: z.number().int().min(0).max(3),
  /** What to say: a whole number, or a sensor's reading in its display unit times k. */
  v: z.union([
    z.object({ c: z.number().int().min(-1_000_000).max(1_000_000) }),
    z.object({ s: SensorRef, k: Decimal }),
  ]),
  ...Extras,
});
export const ActNode = z.object({
  kind: z.literal('act'),
  a: z.string().min(1),
  /** Action parameters: decimals as strings, enums as strings. */
  p: z.record(z.string(), z.string()).optional(),
  ...Extras,
});

export const Node = z.discriminatedUnion('kind', [RootNode, IfNode, ChanceNode, MemNode, SayNode, ActNode]);
export type Node = z.infer<typeof Node>;
export type IfNode = z.infer<typeof IfNode>;
export type ActNode = z.infer<typeof ActNode>;
export type SayNode = z.infer<typeof SayNode>;

export const UnitClassSchema = z.enum(['scalper', 'maker', 'executor', 'strategist']);

/**
 * A ticket left loose on the board, with everything under it: kept with the playbook, drawn where the
 * player put it (board pixels), and never read by the bot until it is placed in the tree.
 */
export const Loose = z.object({ id: Id, x: z.number().int(), y: z.number().int() });
export type Loose = z.infer<typeof Loose>;

export const Playbook = z.object({
  v: z.literal(1),
  id: Id,
  name: z.string().min(1).max(60),
  cls: UnitClassSchema,
  root: Id,
  nodes: z.record(Id, Node),
  loose: z.array(Loose).optional(),
});
export type Playbook = z.infer<typeof Playbook>;

export function parsePlaybook(json: unknown): Playbook {
  return Playbook.parse(json);
}
