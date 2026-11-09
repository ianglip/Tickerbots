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
  else if (target && t) {
    const pid = parentOf(out, target)!;
    const parent = out.nodes[pid] as Extract<Node, { ch: string[] }>;
    parent.ch.splice(parent.ch.indexOf(target) + 1, 0, id);
  } else (out.nodes[out.root] as Extract<Node, { ch: string[] }>).ch.push(id);
  return [out, id];
}

export function removeNode(pb: Playbook, id: string): Playbook {
  if (id === pb.root) return pb;
  const out = clone(pb);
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
