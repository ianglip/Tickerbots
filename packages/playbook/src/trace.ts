/**
 * Decision traces. Each decision records one outcome bit per visited Condition,
 * Chance and Action node (in visit order) plus the index of the action that ran.
 * Memory and Say nodes always run when reached, so they take no bit.
 * Replaying the bits over the static tree recovers exactly which nodes were
 * reached, which passed and which failed: 2–6 bytes per decision.
 */
import { ByteReader, ByteWriter } from '@tb/engine';

export class BitLog {
  readonly bits: boolean[] = [];

  push(b: boolean): void {
    this.bits.push(b);
  }
}

export function encodeTrace(terminal: number, bits: readonly boolean[]): Uint8Array {
  const w = new ByteWriter(8);
  w.uvar(terminal + 1);
  w.uvar(bits.length);
  let byte = 0;
  for (let i = 0; i < bits.length; i++) {
    if (bits[i]) byte |= 1 << (i & 7);
    if ((i & 7) === 7) {
      w.byte(byte);
      byte = 0;
    }
  }
  if (bits.length & 7) w.byte(byte);
  return w.finish();
}

export function decodeTrace(bytes: Uint8Array): { terminal: number; bits: boolean[] } {
  const r = new ByteReader(bytes);
  const terminal = r.uvar() - 1;
  const n = r.uvar();
  const bits: boolean[] = [];
  let byte = 0;
  for (let i = 0; i < n; i++) {
    if ((i & 7) === 0) byte = r.byte();
    bits.push(((byte >> (i & 7)) & 1) === 1);
  }
  return { terminal, bits };
}

/** Node states for the debugger. */
export const NodeState = { UNVISITED: 0, FAILED: 1, PASSED: 2, EXECUTED: 3 } as const;

export interface TraceShape {
  kind: Uint8Array;
  end: Uint16Array;
}

export const K_ROOT = 0;
export const K_IF = 1;
export const K_CHANCE = 2;
export const K_MEM = 3;
export const K_ACT = 4;
export const K_SAY = 5;

/** Replay a trace over the flattened tree: one NodeState per node (preorder index). */
export function replayTrace(shape: TraceShape, bytes: Uint8Array): Uint8Array {
  const { terminal, bits } = decodeTrace(bytes);
  const n = shape.kind.length;
  const out = new Uint8Array(n);
  out[0] = NodeState.PASSED;
  let b = 0;
  let i = 1;
  while (i < n) {
    const k = shape.kind[i]!;
    if (k === K_MEM || k === K_SAY) {
      out[i] = NodeState.PASSED;
      i += 1;
    } else if (k === K_ACT) {
      const ok = bits[b++] ?? false;
      out[i] = ok ? NodeState.EXECUTED : NodeState.FAILED;
      if (ok) break;
      i += 1;
    } else {
      const ok = bits[b++] ?? false;
      out[i] = ok ? NodeState.PASSED : NodeState.FAILED;
      i = ok ? i + 1 : shape.end[i]!;
    }
  }
  if (terminal >= 0 && out[terminal] !== NodeState.EXECUTED) throw new Error('trace does not match tree');
  return out;
}
