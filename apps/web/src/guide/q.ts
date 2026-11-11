/**
 * Questions a lesson's checks ask of a playbook or a fund. They look at what was built, never at how:
 * a ticket added from the parts list, pasted in, or dropped from "My parts" all count the same.
 */
import type { Loadout } from '@tb/content';
import type { ReaderSpec } from '@tb/desk';
import { FillKind } from '@tb/engine';
import { ACTION_BY_ID, isMuted, type Node, type Playbook } from '@tb/playbook';

type If = Extract<Node, { kind: 'if' }>;
type Act = Extract<Node, { kind: 'act' }>;

/** Every ticket (not Start) with its id, in no particular order. */
export function tickets(pb: Playbook): [string, Node][] {
  return Object.entries(pb.nodes).filter(([id]) => id !== pb.root);
}

/** The first check on a reading that satisfies `test`. */
export function findIf(pb: Playbook, sensor: string, test: (n: If) => boolean = () => true): string | null {
  for (const [id, n] of tickets(pb)) if (n.kind === 'if' && n.s.id === sensor && test(n)) return id;
  return null;
}

/** The first action of a kind that satisfies `test`. */
export function findAct(pb: Playbook, action: string, test: (n: Act) => boolean = () => true): string | null {
  for (const [id, n] of tickets(pb)) if (n.kind === 'act' && n.a === action && test(n)) return id;
  return null;
}

export function findKind(
  pb: Playbook,
  kind: Node['kind'],
  test: (n: Node) => boolean = () => true,
): string | null {
  for (const [id, n] of tickets(pb)) if (n.kind === kind && test(n)) return id;
  return null;
}

/** The number a check compares with, or NaN when it compares with another reading. */
export function value(n: If): number {
  return 'c' in n.rhs ? Number(n.rhs.c) : Number.NaN;
}

/** The check with this id, or null when the id is not a check on the board. */
export function ifAt(pb: Playbook, id: string | null): If | null {
  const n = id ? pb.nodes[id] : undefined;
  return n?.kind === 'if' ? n : null;
}

/** The action with this id, or null. */
export function actAt(pb: Playbook, id: string | null): Act | null {
  const n = id ? pb.nodes[id] : undefined;
  return n?.kind === 'act' ? n : null;
}

/** An action's setting as the bot will use it: what the player wrote, or the setting's default. */
export function setting(pb: Playbook, id: string | null, name: string): string {
  const n = actAt(pb, id);
  if (!n) return '';
  return n.p?.[name] ?? ACTION_BY_ID.get(n.a)?.params.find((p) => p.name === name)?.def ?? '';
}

/** The same, as a number (NaN when the setting is a word). */
export function amount(pb: Playbook, id: string | null, name: string): number {
  const text = setting(pb, id, name);
  return text === '' ? Number.NaN : Number(text);
}

/** True when the check with this id compares with a number, using one of these tests. */
export function tests(pb: Playbook, id: string | null, ops: readonly string[], want?: number): boolean {
  const n = ifAt(pb, id);
  if (!n || !ops.includes(n.op)) return false;
  return want === undefined || value(n) === want;
}

export function parentOf(pb: Playbook, id: string): string | null {
  for (const [pid, n] of Object.entries(pb.nodes)) if ('ch' in n && n.ch.includes(id)) return pid;
  return null;
}

/** True when `id` sits directly under `parent`. */
export function isChild(pb: Playbook, parent: string | null, id: string | null): boolean {
  if (!parent || !id) return false;
  const p = pb.nodes[parent];
  return !!p && 'ch' in p && p.ch.includes(id);
}

/** Where a ticket stands among its siblings, counted from 1; 0 when it is not on the board. */
export function priority(pb: Playbook, id: string | null): number {
  const pid = id ? parentOf(pb, id) : null;
  if (!id || !pid) return 0;
  return (pb.nodes[pid] as { ch: string[] }).ch.indexOf(id) + 1;
}

export function muted(pb: Playbook, id: string | null): boolean {
  return !!id && isMuted(pb.nodes[id]);
}

export function noteOf(pb: Playbook, id: string | null): string {
  const n = id ? pb.nodes[id] : undefined;
  return n && n.kind !== 'root' ? (n.note ?? '') : '';
}

export function count(pb: Playbook): number {
  return Object.keys(pb.nodes).length - 1;
}

/** A run, as far as these questions go. */
interface RunLike {
  ticks: number;
  /** The bot the pit's panels follow. */
  player: number;
  fills: readonly { i: number; taker: number; maker: number; kind: number }[];
  bots: readonly { unit: number }[];
  /** The player's waiting orders after each tick. */
  books: readonly (readonly { unit: number; side: 1 | -1 }[])[];
}

/** True when one of the player's bots traded on this tick of the run. */
export function tradedAt(run: RunLike | null, tick: number): boolean {
  if (!run) return false;
  const mine = new Set(run.bots.map((b) => b.unit));
  return run.fills.some((f) => f.i === tick && (mine.has(f.taker) || mine.has(f.maker)));
}

/**
 * The ticks on which the bot in focus traded, in order: where the pit's "Your fill" buttons stop. The
 * closing of what it still holds at the bell is not one of them.
 */
export function fillTicks(run: RunLike | null): number[] {
  const out: number[] = [];
  for (const f of run?.fills ?? []) {
    if (f.kind === FillKind.FLATTEN || (f.taker !== run!.player && f.maker !== run!.player)) continue;
    if (out[out.length - 1] !== f.i) out.push(f.i);
  }
  return out;
}

/** The first tick, from `from` on, that leaves one of the player's bots with an order waiting on each side. */
export function quotedAt(run: RunLike | null, from = 0): number | null {
  if (!run) return null;
  const mine = new Set(run.bots.map((b) => b.unit));
  for (let t = Math.max(0, from); t < run.books.length; t++) {
    const book = run.books[t] ?? [];
    if (
      book.some((o) => mine.has(o.unit) && o.side === 1) &&
      book.some((o) => mine.has(o.unit) && o.side === -1)
    )
      return t;
  }
  return null;
}

/** The fund's first reader that satisfies `test`. */
export function reader(fund: Loadout, test: (r: ReaderSpec) => boolean = () => true): ReaderSpec | null {
  return fund.desk.readers.find(test) ?? null;
}
