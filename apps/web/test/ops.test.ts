import { act, playbook, s, validate, when } from '@tb/playbook';
import { describe, expect, it } from 'vitest';
import {
  addLoose,
  addNode,
  branchIds,
  copySubtree,
  countUnder,
  duplicateNode,
  graft,
  indentNode,
  insertNode,
  isLoose,
  isUnder,
  loosen,
  moveNode,
  mutedIds,
  muteOthers,
  outdentNode,
  parentOf,
  placeNode,
  priorityOf,
  removeNode,
  setNote,
  subtreeSize,
  toggleMute,
  unmuteAll,
  updateNode,
} from '../src/editor/ops.ts';

const base = () =>
  playbook('t', 'T', 'scalper', [
    when(s('position'), '==', '0', [act('take', { side: 'buy', size: '25' })]),
    act('hold'),
  ]);

describe('editor tree operations', () => {
  it('adds under a branch, or after a leaf', () => {
    const pb = base();
    const [a, id] = addNode(pb, pb.root, { kind: 'act', a: 'close' });
    expect(parentOf(a, id)).toBe(a.root);
    expect(priorityOf(a, id)).toBe(3);
    const leaf = 'n2';
    const [b, id2] = addNode(pb, leaf, { kind: 'act', a: 'hold' });
    expect(parentOf(b, id2)).toBe('n1');
    expect(priorityOf(b, id2)).toBe(2);
    expect(validate(b)).toEqual([]);
    expect(pb.nodes[id]).toBeUndefined(); // the original is untouched
  });

  it('removes a whole subtree and keeps the tree valid', () => {
    const pb = removeNode(base(), 'n1');
    expect(pb.nodes.n1).toBeUndefined();
    expect(pb.nodes.n2).toBeUndefined();
    expect(validate(pb)).toEqual([]);
    expect(removeNode(pb, pb.root)).toBe(pb);
  });

  it('moves siblings to change priority, and stops at the ends', () => {
    const pb = base();
    const up = moveNode(pb, 'n3', -1);
    expect(priorityOf(up, 'n3')).toBe(1);
    expect(moveNode(up, 'n3', -1)).toBe(up);
  });

  it('keeps children when a branch node is edited', () => {
    const pb = updateNode(base(), 'n1', { kind: 'if', s: { id: 'clock' }, op: '<', rhs: { c: '3' }, ch: [] });
    expect((pb.nodes.n1 as { ch: string[] }).ch).toEqual(['n2']);
    expect(validate(pb)).toEqual([]);
  });

  const kids = (pb: { nodes: Record<string, unknown> }, id: string) => (pb.nodes[id] as { ch: string[] }).ch;

  it('knows what sits under what', () => {
    const pb = base();
    expect(isUnder(pb, pb.root, 'n2')).toBe(true);
    expect(isUnder(pb, 'n1', 'n2')).toBe(true);
    expect(isUnder(pb, 'n1', 'n1')).toBe(true);
    expect(isUnder(pb, 'n1', 'n3')).toBe(false);
    expect(isUnder(pb, 'n2', 'n1')).toBe(false);
  });

  it('places a ticket in any slot of any branch, taking its subtree along', () => {
    const pb = base();
    // Hold moves under the condition, in front of the take.
    const a = placeNode(pb, 'n3', 'n1', 0);
    expect(kids(a, 'n1')).toEqual(['n3', 'n2']);
    expect(kids(a, a.root)).toEqual(['n1']);
    expect(validate(a)).toEqual([]);
    expect(kids(pb, pb.root)).toEqual(['n1', 'n3']); // the original is untouched
    // The whole condition moves to the end of Start: its child comes with it.
    const b = placeNode(pb, 'n1', pb.root, 2);
    expect(kids(b, b.root)).toEqual(['n3', 'n1']);
    expect(kids(b, 'n1')).toEqual(['n2']);
    expect(validate(b)).toEqual([]);
    // Out of range clamps to the last slot.
    expect(kids(placeNode(pb, 'n2', pb.root, 99), pb.root)).toEqual(['n1', 'n3', 'n2']);
  });

  it('refuses moves that would break the tree, and no-ops return the same playbook', () => {
    const pb = base();
    expect(placeNode(pb, pb.root, 'n1', 0)).toBe(pb); // Start never moves
    expect(placeNode(pb, 'n1', 'n1', 0)).toBe(pb); // not under itself
    const [deep, id] = addNode(pb, 'n1', { kind: 'chance', p: '50', ch: [] });
    expect(placeNode(deep, 'n1', id, 0)).toBe(deep); // not under its own child
    expect(placeNode(pb, 'n3', 'n2', 0)).toBe(pb); // a leaf holds nothing
    expect(placeNode(pb, 'n3', 'nope', 0)).toBe(pb);
    expect(placeNode(pb, 'n1', pb.root, 0)).toBe(pb); // the slot before itself
    expect(placeNode(pb, 'n1', pb.root, 1)).toBe(pb); // the slot after itself
  });

  it('inserts a new part at a slot', () => {
    const pb = base();
    const [a, id] = insertNode(pb, pb.root, 1, { kind: 'act', a: 'close' });
    expect(kids(a, a.root)).toEqual(['n1', id, 'n3']);
    expect(validate(a)).toEqual([]);
    expect(pb.nodes[id]).toBeUndefined();
    const [b, id2] = insertNode(pb, 'n1', 0, {
      kind: 'if',
      s: { id: 'clock' },
      op: '<',
      rhs: { c: '3' },
      ch: ['zz'],
    });
    expect(kids(b, 'n1')).toEqual([id2, 'n2']);
    expect(kids(b, id2)).toEqual([]); // a template never brings stray children
    expect(insertNode(pb, 'n3', 0, { kind: 'act', a: 'hold' })).toEqual([pb, '']);
  });

  it('copies a subtree and grafts it under fresh ids', () => {
    const pb = base();
    const sub = copySubtree(pb, 'n1')!;
    expect(subtreeSize(sub)).toBe(2);
    expect(copySubtree(pb, pb.root)).toBeNull();
    const [a, id] = graft(pb, pb.root, 2, sub);
    expect(id).not.toBe('n1');
    expect(kids(a, a.root)).toEqual(['n1', 'n3', id]);
    const copyKids = kids(a, id);
    expect(copyKids).toHaveLength(1);
    expect(copyKids[0]).not.toBe('n2');
    expect(a.nodes[copyKids[0]!]).toEqual(pb.nodes.n2);
    expect(new Set(Object.keys(a.nodes)).size).toBe(Object.keys(pb.nodes).length + 2);
    expect(validate(a)).toEqual([]);
    // The clipboard survives edits to the playbook it came from, and pastes twice.
    const [b, id2] = graft(removeNode(a, 'n1'), id, 0, sub);
    expect(kids(b, id)[0]).toBe(id2);
    expect(validate(b)).toEqual([]);
    expect(graft(pb, 'n3', 0, sub)).toEqual([pb, '']);
    expect(kids(pb, pb.root)).toEqual(['n1', 'n3']);
  });

  it('duplicates a ticket right after itself', () => {
    const pb = base();
    const [a, id] = duplicateNode(pb, 'n1');
    expect(kids(a, a.root)).toEqual(['n1', id, 'n3']);
    expect(kids(a, id)).toHaveLength(1);
    expect(validate(a)).toEqual([]);
    expect(duplicateNode(pb, pb.root)).toEqual([pb, '']);
    expect(Object.keys(pb.nodes)).toHaveLength(4);
  });

  it('moves a ticket out a level, or under the ticket before it', () => {
    const pb = base();
    const out = outdentNode(pb, 'n2');
    expect(kids(out, out.root)).toEqual(['n1', 'n2', 'n3']);
    expect(kids(out, 'n1')).toEqual([]);
    expect(outdentNode(pb, 'n1')).toBe(pb); // already at the top level
    const into = indentNode(pb, 'n3');
    expect(kids(into, 'n1')).toEqual(['n2', 'n3']);
    expect(validate(into)).toEqual([]);
    expect(indentNode(pb, 'n1')).toBe(pb); // nothing before it
    expect(indentNode(out, 'n3')).toBe(out); // the ticket before it is a leaf
  });
});

describe('muting many at once', () => {
  it('leaves one rule alone at its level, and brings every ticket back', () => {
    const pb = base();
    const [branch, other] = (pb.nodes[pb.root] as { ch: string[] }).ch;
    const solo = muteOthers(pb, branch!);
    expect(validate(solo)).toEqual([]);
    // The ticket beside it is muted; the one chosen, and what hangs under it, are not.
    expect([...mutedIds(solo)]).toEqual([other]);
    // Asking again changes nothing, and choosing the other one swaps them.
    expect(muteOthers(solo, branch!)).toBe(solo);
    expect([...mutedIds(muteOthers(solo, other!))].sort()).toEqual(['n1', 'n2']);
    expect(unmuteAll(solo)).toEqual(pb);
    expect(unmuteAll(pb)).toBe(pb);
    // Start has nothing beside it.
    expect(muteOthers(pb, pb.root)).toBe(pb);
  });

  it('lists the branches that can be folded', () => {
    const pb = base();
    expect(branchIds(pb)).toEqual(['n1']);
  });
});

describe('loose tickets', () => {
  it('leaves a branch loose, moves it, and puts it back in the tree', () => {
    const pb = base();
    const out = loosen(pb, 'n1', 400, 220);
    expect(isLoose(out, 'n1')).toBe(true);
    expect(parentOf(out, 'n1')).toBeNull();
    // Still on the board, still checked, and still counted, but the bot no longer reads it.
    expect(validate(out)).toEqual([]);
    expect(Object.keys(out.nodes)).toHaveLength(Object.keys(pb.nodes).length);
    const moved = loosen(out, 'n1', 10, 20);
    expect(moved.loose).toEqual([{ id: 'n1', x: 10, y: 20 }]);
    const back = placeNode(moved, 'n1', pb.root, 0);
    expect(back).toEqual(pb);
    expect(loosen(pb, pb.root, 0, 0)).toBe(pb);
  });

  it('drops a new part loose, and deletes a loose ticket with its branch', () => {
    const pb = base();
    const [withPart, id] = addLoose(pb, 50, 60, { kind: 'act', a: 'hold' });
    expect(isLoose(withPart, id)).toBe(true);
    expect(validate(withPart)).toEqual([]);
    const sub = copySubtree(pb, 'n1')!;
    const [withBranch, top] = addLoose(pb, 5, 5, sub);
    expect(countUnder(withBranch, top)).toBe(1);
    const gone = removeNode(loosen(pb, 'n1', 0, 0), 'n1');
    expect(gone.loose).toBeUndefined();
    expect(gone.nodes.n1).toBeUndefined();
    expect(gone.nodes.n2).toBeUndefined();
    expect(validate(gone)).toEqual([]);
  });

  it('adds a part next to a loose action at Start, not into nowhere', () => {
    const [pb, id] = addLoose(base(), 0, 0, { kind: 'act', a: 'hold' });
    const [out, added] = addNode(pb, id, { kind: 'act', a: 'close' });
    expect(parentOf(out, added)).toBe(pb.root);
  });

  it('refuses a loose entry that is also in the tree', () => {
    const pb = { ...base(), loose: [{ id: 'n1', x: 0, y: 0 }] };
    expect(validate(pb).length).toBeGreaterThan(0);
  });
});

describe('board options', () => {
  it('mutes a ticket and brings it back, and knows what is skipped with it', () => {
    const pb = base();
    const [branch] = (pb.nodes[pb.root] as { ch: string[] }).ch;
    const off = toggleMute(pb, branch!);
    expect(off).not.toBe(pb);
    expect(validate(off)).toEqual([]);
    // The branch and the take under it are both read past; the hold is not.
    expect([...mutedIds(off)].sort()).toEqual(['n1', 'n2']);
    expect(mutedIds(pb).size).toBe(0);
    expect(toggleMute(off, branch!)).toEqual(pb);
    // Start has no mute.
    expect(toggleMute(pb, pb.root)).toBe(pb);
  });

  it('writes, changes and clears a ticket’s note', () => {
    const pb = base();
    const noted = setNote(pb, 'n1', 'only when flat');
    expect(noted.nodes.n1).toMatchObject({ note: 'only when flat' });
    expect(setNote(noted, 'n1', 'only when flat')).toBe(noted);
    expect(setNote(noted, 'n1', '')).toEqual(pb);
    expect(setNote(pb, pb.root, 'no')).toBe(pb);
    expect(validate(noted)).toEqual([]);
  });

  it('counts the tickets under a branch', () => {
    const pb = base();
    expect(countUnder(pb, pb.root)).toBe(3);
    expect(countUnder(pb, 'n1')).toBe(1);
    expect(countUnder(pb, 'n3')).toBe(0);
  });
});
