/** Immutable edits on playbook JSON. Every function returns a new playbook. */
import type { Node, Playbook } from '@tb/playbook';

export function clone(pb: Playbook): Playbook {
  return JSON.parse(JSON.stringify(pb)) as Playbook;
}

export function hasChildren(node: Node): node is Extract<Node, { ch: string[] }> {
  return 'ch' in node;
}

export function parentOf(pb: Playbook, id: string): string | null {
  for (const [pid, n] of Object.entries(pb.nodes)) if (hasChildren(n) && n.ch.includes(id)) return pid;
  return null;
}

function freshId(pb: Playbook): string {
  let k = Object.keys(pb.nodes).length + 1;
  while (pb.nodes[`n${k}`]) k += 1;
  return `n${k}`;
}

/** Add a node under `target` (or after it, when `target` is a leaf). Returns [playbook, newId]. */
export function addNode(pb: Playbook, target: string | null, node: Node): [Playbook, string] {
  const out = clone(pb);
  const id = freshId(out);
  out.nodes[id] = node;
  const t = target ? out.nodes[target] : undefined;
  if (t && hasChildren(t)) t.ch.push(id);
  else if (target && t && parentOf(out, target)) {
    const pid = parentOf(out, target)!;
    const parent = out.nodes[pid] as Extract<Node, { ch: string[] }>;
    parent.ch.splice(parent.ch.indexOf(target) + 1, 0, id);
  } else (out.nodes[out.root] as Extract<Node, { ch: string[] }>).ch.push(id);
  return [out, id];
}

/** Is this ticket loose on the board: out of the tree, with its branch? */
export function isLoose(pb: Playbook, id: string): boolean {
  return (pb.loose ?? []).some((l) => l.id === id);
}

/** A playbook without one loose entry (the list is left out when it empties). */
function unloose(pb: Playbook, id: string): Playbook {
  const loose = (pb.loose ?? []).filter((l) => l.id !== id);
  const { loose: _old, ...rest } = pb;
  return loose.length ? { ...rest, loose } : rest;
}

/**
 * Leave a ticket, with everything under it, loose on the board at (x, y): out of the tree, so the bot
 * does not read it. A loose ticket just moves. Refuses Start.
 */
export function loosen(pb: Playbook, id: string, x: number, y: number): Playbook {
  if (id === pb.root || !pb.nodes[id]) return pb;
  const at = { id, x: Math.round(x), y: Math.round(y) };
  if (isLoose(pb, id)) {
    const out = clone(pb);
    out.loose = out.loose!.map((l) => (l.id === id ? at : l));
    return out;
  }
  const from = parentOf(pb, id);
  if (!from) return pb;
  const out = clone(pb);
  const parent = out.nodes[from] as Branch;
  parent.ch = parent.ch.filter((c) => c !== id);
  out.loose = [...(out.loose ?? []), at];
  return out;
}

/** Put a new ticket (or a copied branch) loose on the board. Returns [playbook, newId]. */
export function addLoose(pb: Playbook, x: number, y: number, node: Node | Subtree): [Playbook, string] {
  const out = clone(pb);
  const sub: Subtree = 'kind' in node ? { root: '', nodes: { '': node } } : node;
  const add = (old: string): string => {
    const id = freshId(out);
    const n = JSON.parse(JSON.stringify(sub.nodes[old])) as Node;
    out.nodes[id] = n;
    if (hasChildren(n)) n.ch = 'kind' in node ? [] : n.ch.filter((c) => sub.nodes[c]).map(add);
    return id;
  };
  const id = add(sub.root);
  out.loose = [...(out.loose ?? []), { id, x: Math.round(x), y: Math.round(y) }];
  return [out, id];
}

export function removeNode(pb: Playbook, id: string): Playbook {
  if (id === pb.root) return pb;
  const out = isLoose(pb, id) ? clone(unloose(pb, id)) : clone(pb);
  const drop = (nid: string) => {
    const n = out.nodes[nid];
    if (n && hasChildren(n)) for (const c of n.ch) drop(c);
    delete out.nodes[nid];
  };
  const pid = parentOf(out, id);
  if (pid) {
    const parent = out.nodes[pid] as Extract<Node, { ch: string[] }>;
    parent.ch = parent.ch.filter((c) => c !== id);
  }
  drop(id);
  return out;
}

/** Move a node earlier (-1) or later (+1) among its siblings: this changes its priority. */
export function moveNode(pb: Playbook, id: string, dir: -1 | 1): Playbook {
  const pid = parentOf(pb, id);
  if (!pid) return pb;
  const out = clone(pb);
  const parent = out.nodes[pid] as Extract<Node, { ch: string[] }>;
  const i = parent.ch.indexOf(id);
  const j = i + dir;
  if (j < 0 || j >= parent.ch.length) return pb;
  [parent.ch[i], parent.ch[j]] = [parent.ch[j]!, parent.ch[i]!];
  return out;
}

export function updateNode(pb: Playbook, id: string, node: Node): Playbook {
  const out = clone(pb);
  const prev = out.nodes[id];
  // Keep children when a node changes kind between branch kinds.
  if (prev && hasChildren(prev) && hasChildren(node)) node.ch = prev.ch;
  out.nodes[id] = node;
  return out;
}

export function priorityOf(pb: Playbook, id: string): number {
  const pid = parentOf(pb, id);
  if (!pid) return 0;
  return (pb.nodes[pid] as Extract<Node, { ch: string[] }>).ch.indexOf(id) + 1;
}

type Branch = Extract<Node, { ch: string[] }>;

/** True when `id` is `ancestor` itself or sits anywhere beneath it. */
export function isUnder(pb: Playbook, ancestor: string, id: string): boolean {
  if (ancestor === id) return true;
  const n = pb.nodes[ancestor];
  return !!n && hasChildren(n) && n.ch.some((c) => isUnder(pb, c, id));
}

/**
 * Move a ticket, with everything under it, to slot `index` of `parentId`. The
 * index counts the parent's children as they are now, so "slot 2" means "between
 * the second and third tickets you can see". Refuses Start, leaf parents, and a
 * move into its own subtree (it returns the same playbook).
 */
export function placeNode(pb: Playbook, id: string, parentId: string, index: number): Playbook {
  // A loose ticket joins the tree: it was in no branch, so no slot is freed.
  if (isLoose(pb, id)) {
    const target = pb.nodes[parentId];
    if (!target || !hasChildren(target) || isUnder(pb, id, parentId)) return pb;
    const out = clone(unloose(pb, id));
    const ch = (out.nodes[parentId] as Branch).ch;
    ch.splice(Math.max(0, Math.min(index, ch.length)), 0, id);
    return out;
  }
  const from = parentOf(pb, id);
  const target = pb.nodes[parentId];
  if (id === pb.root || !from || !target || !hasChildren(target) || isUnder(pb, id, parentId)) return pb;
  const at = (pb.nodes[from] as Branch).ch.indexOf(id);
  let to = Math.max(0, Math.min(index, target.ch.length));
  if (from === parentId) {
    if (to > at) to -= 1;
    if (to === at) return pb;
  }
  const out = clone(pb);
  (out.nodes[from] as Branch).ch.splice(at, 1);
  (out.nodes[parentId] as Branch).ch.splice(to, 0, id);
  return out;
}

/** Add a new node at slot `index` of `parentId`. Returns [playbook, newId]; unchanged with '' if it can't. */
export function insertNode(pb: Playbook, parentId: string, index: number, node: Node): [Playbook, string] {
  const target = pb.nodes[parentId];
  if (!target || !hasChildren(target)) return [pb, ''];
  const out = clone(pb);
  const id = freshId(out);
  out.nodes[id] = hasChildren(node) ? { ...node, ch: [] } : { ...node };
  const ch = (out.nodes[parentId] as Branch).ch;
  ch.splice(Math.max(0, Math.min(index, ch.length)), 0, id);
  return [out, id];
}

/** A ticket and everything under it, lifted out of a playbook (the clipboard holds one). */
export interface Subtree {
  root: string;
  nodes: Record<string, Node>;
}

export function copySubtree(pb: Playbook, id: string): Subtree | null {
  if (id === pb.root || !pb.nodes[id]) return null;
  const nodes: Record<string, Node> = {};
  const take = (nid: string) => {
    const n = pb.nodes[nid];
    if (!n) return;
    nodes[nid] = JSON.parse(JSON.stringify(n)) as Node;
    if (hasChildren(n)) for (const c of n.ch) take(c);
  };
  take(id);
  return { root: id, nodes };
}

export function subtreeSize(sub: Subtree): number {
  return Object.keys(sub.nodes).length;
}

/** Put a copy of `sub` at slot `index` of `parentId`, under fresh ids. Returns [playbook, newRootId]. */
export function graft(pb: Playbook, parentId: string, index: number, sub: Subtree): [Playbook, string] {
  const target = pb.nodes[parentId];
  if (!target || !hasChildren(target) || !sub.nodes[sub.root]) return [pb, ''];
  const out = clone(pb);
  const add = (old: string): string => {
    const id = freshId(out);
    const n = JSON.parse(JSON.stringify(sub.nodes[old])) as Node;
    out.nodes[id] = n; // reserve the id before the children take theirs
    if (hasChildren(n)) n.ch = n.ch.filter((c) => sub.nodes[c]).map(add);
    return id;
  };
  const id = add(sub.root);
  const ch = (out.nodes[parentId] as Branch).ch;
  ch.splice(Math.max(0, Math.min(index, ch.length)), 0, id);
  return [out, id];
}

/** Copy a ticket and its subtree to the slot right after it. Returns [playbook, newId]. */
export function duplicateNode(pb: Playbook, id: string): [Playbook, string] {
  const pid = parentOf(pb, id);
  const sub = copySubtree(pb, id);
  if (!pid || !sub) return [pb, ''];
  return graft(pb, pid, (pb.nodes[pid] as Branch).ch.indexOf(id) + 1, sub);
}

/** Move a ticket out a level: it becomes the next sibling of its parent. */
export function outdentNode(pb: Playbook, id: string): Playbook {
  const pid = parentOf(pb, id);
  const gid = pid ? parentOf(pb, pid) : null;
  if (!pid || !gid) return pb;
  return placeNode(pb, id, gid, (pb.nodes[gid] as Branch).ch.indexOf(pid) + 1);
}

/** Move a ticket under the sibling before it, as that ticket's last child. */
export function indentNode(pb: Playbook, id: string): Playbook {
  const pid = parentOf(pb, id);
  if (!pid) return pb;
  const sibs = (pb.nodes[pid] as Branch).ch;
  const prev = sibs[sibs.indexOf(id) - 1];
  const p = prev ? pb.nodes[prev] : undefined;
  if (!prev || !p || !hasChildren(p)) return pb;
  return placeNode(pb, id, prev, p.ch.length);
}

/** Mute a ticket, or bring it back. The bot reads past a muted ticket and everything under it. */
export function toggleMute(pb: Playbook, id: string): Playbook {
  const n = pb.nodes[id];
  if (!n || n.kind === 'root') return pb;
  const out = clone(pb);
  const node = out.nodes[id]!;
  if (node.kind === 'root') return pb;
  if (node.off) delete node.off;
  else node.off = true;
  return out;
}

/**
 * Mute every ticket beside this one, so the bot is left with this rule alone at its level: the quick
 * way to see what one rule does by itself. The ticket itself is brought back if it was muted.
 */
export function muteOthers(pb: Playbook, id: string): Playbook {
  const pid = parentOf(pb, id);
  const parent = pid ? pb.nodes[pid] : undefined;
  if (!parent || !hasChildren(parent)) return pb;
  const changes = parent.ch.filter((sib) => {
    const n = pb.nodes[sib];
    return !!n && n.kind !== 'root' && (n.off === true) !== (sib !== id);
  });
  if (changes.length === 0) return pb;
  const out = clone(pb);
  for (const sib of parent.ch) {
    const node = out.nodes[sib];
    if (!node || node.kind === 'root') continue;
    if (sib === id) delete node.off;
    else node.off = true;
  }
  return out;
}

/** Bring back every muted ticket. */
export function unmuteAll(pb: Playbook): Playbook {
  if (!Object.values(pb.nodes).some((n) => n.kind !== 'root' && n.off)) return pb;
  const out = clone(pb);
  for (const node of Object.values(out.nodes)) if (node.kind !== 'root') delete node.off;
  return out;
}

/** Every ticket with something under it (Start aside): the branches that can be folded. */
export function branchIds(pb: Playbook): string[] {
  return Object.entries(pb.nodes)
    .filter(([id, n]) => id !== pb.root && hasChildren(n) && n.ch.length > 0)
    .map(([id]) => id);
}

/** Every ticket the bot reads past: the muted ones, and everything under them. */
export function mutedIds(pb: Playbook): Set<string> {
  const out = new Set<string>();
  const walk = (id: string, under: boolean) => {
    const n = pb.nodes[id];
    if (!n) return;
    const off = under || (n.kind !== 'root' && n.off === true);
    if (off) out.add(id);
    if (hasChildren(n)) for (const c of n.ch) walk(c, off);
  };
  walk(pb.root, false);
  return out;
}

/** Write a ticket's note, or clear it with an empty one. */
export function setNote(pb: Playbook, id: string, note: string): Playbook {
  const n = pb.nodes[id];
  if (!n || n.kind === 'root') return pb;
  const text = note.slice(0, 200);
  if ((n.note ?? '') === text) return pb;
  const out = clone(pb);
  const node = out.nodes[id]!;
  if (node.kind === 'root') return pb;
  if (text === '') delete node.note;
  else node.note = text;
  return out;
}

/** How many tickets sit under one (not counting it). */
export function countUnder(pb: Playbook, id: string): number {
  const n = pb.nodes[id];
  if (!n || !hasChildren(n)) return 0;
  return n.ch.reduce((sum, c) => sum + 1 + countUnder(pb, c), 0);
}
