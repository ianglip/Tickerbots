/**
 * The playbook as a tree of order tickets. Children are laid out left to right
 * in priority order and numbered, so evaluation order is always visible.
 */
import type { Node, Playbook } from '@tb/playbook';
import { hierarchy, tree } from 'd3-hierarchy';
import { type KeyboardEvent, useMemo } from 'react';
import type { TicketUse } from '../sim/types.ts';
import { describe, nodeKindLabel, ticketClass } from './describe.ts';
import { hasChildren } from './ops.ts';

const W = 196;
const H = 66;
const GX = 22;
const GY = 40;
const PAD = 28;
const STATE_WORDS = ['not reached', 'failed', 'passed', 'ran'];

interface TreeNode {
  id: string;
  children: TreeNode[];
}

export interface TreeViewProps {
  pb: Playbook;
  selected?: string | null;
  onSelect?: (id: string) => void;
  onKey?: (id: string, e: KeyboardEvent<HTMLButtonElement>) => void;
  /** Trace node states by node id: 0 unvisited, 1 failed, 2 passed, 3 executed. */
  states?: Map<string, number> | null;
  /** How often each ticket fires on the hidden days: drawn as a meter along the ticket's foot. */
  usage?: Map<string, TicketUse> | null;
}

export function TreeView({ pb, selected, onSelect, onKey, states, usage }: TreeViewProps) {
  const layout = useMemo(() => {
    const build = (id: string): TreeNode => {
      const n: Node | undefined = pb.nodes[id];
      return { id, children: n && hasChildren(n) ? n.ch.map(build) : [] };
    };
    const root = tree<TreeNode>().nodeSize([W + GX, H + GY])(hierarchy(build(pb.root)));
    const all = root.descendants();
    const minX = Math.min(...all.map((d) => d.x));
    const maxX = Math.max(...all.map((d) => d.x));
    const maxY = Math.max(...all.map((d) => d.y));
    return {
      nodes: all.map((d) => ({
        id: d.data.id,
        left: d.x - minX + PAD,
        top: d.y + PAD,
        priority: d.parent ? d.parent.children!.indexOf(d) + 1 : 0,
        parent: d.parent ? d.parent.data.id : null,
      })),
      width: maxX - minX + W + 2 * PAD,
      height: maxY + H + 2 * PAD,
    };
  }, [pb]);

  const pos = new Map(layout.nodes.map((n) => [n.id, n]));
  return (
    <div className="tree-canvas" style={{ width: layout.width, height: layout.height }}>
      <svg className="tree-links" width={layout.width} height={layout.height} aria-hidden="true">
        {layout.nodes.map((n) => {
          if (!n.parent) return null;
          const p = pos.get(n.parent)!;
          const pw = n.parent === pb.root ? 132 : W;
          const x1 = p.left + pw / 2;
          const y1 = p.top + H;
          const x2 = n.left + W / 2;
          const y2 = n.top;
          const lit = states && (states.get(n.id) ?? 0) >= 2;
          return (
            <path
              key={n.id}
              className={lit ? 'lit' : undefined}
              d={`M${x1},${y1} C${x1},${(y1 + y2) / 2} ${x2},${(y1 + y2) / 2} ${x2},${y2}`}
            />
          );
        })}
      </svg>
      {layout.nodes.map((n) => {
        const node = pb.nodes[n.id]!;
        const isRoot = n.id === pb.root;
        const state = states ? (states.get(n.id) ?? 0) : null;
        const use = !isRoot && usage ? usage.get(n.id) : undefined;
        const fires = use ? (node.kind === 'act' ? use.ran : use.passed) : null;
        const cls = [
          'ticket',
          isRoot ? 'root' : ticketClass(node),
          selected === n.id ? 'selected' : '',
          state !== null && !isRoot ? `state-${state}` : '',
        ]
          .filter(Boolean)
          .join(' ');
        return (
          <button
            type="button"
            key={n.id}
            className={cls}
            style={{ left: n.left, top: n.top, height: isRoot ? 40 : H }}
            onClick={() => onSelect?.(n.id)}
            onKeyDown={(e) => onKey?.(n.id, e)}
            aria-pressed={selected === n.id}
            aria-label={
              isRoot
                ? 'Start'
                : `${nodeKindLabel(node)}, priority ${n.priority}: ${describe(node)}${state === null ? '' : `, ${STATE_WORDS[state] ?? ''}`}`
            }
            title={node.kind !== 'root' && 'note' in node && node.note ? node.note : undefined}
          >
            {isRoot ? (
              <span className="says">Start</span>
            ) : (
              <>
                <span className="kind">
                  <span>{nodeKindLabel(node)}</span>
                  <span className="priority" title="Priority among siblings">
                    {n.priority}
                  </span>
                </span>
                <span className="says">{describe(node)}</span>
                {fires !== null && (
                  <>
                    <span className={`fires-pct${fires === 0 ? ' never' : ''}`} aria-hidden="true">
                      {fires === 0 ? 'never fires' : fires < 0.01 ? '<1%' : `${Math.round(fires * 100)}%`}
                    </span>
                    <span className={`fires${fires === 0 ? ' never' : ''}`} aria-hidden="true">
                      <span style={{ width: `${Math.max(fires > 0 ? 3 : 0, fires * 100)}%` }} />
                    </span>
                  </>
                )}
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}
