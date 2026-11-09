import { act, playbook, s, validate, when } from '@tb/playbook';
import { describe, expect, it } from 'vitest';
import { addNode, moveNode, parentOf, priorityOf, removeNode, updateNode } from '../src/editor/ops.ts';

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
});
