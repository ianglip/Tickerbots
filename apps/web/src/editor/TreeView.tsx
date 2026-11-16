/**
 * The playbook as a tree of order tickets. Children are laid out left to right
 * in priority order and numbered, so evaluation order is always visible.
 *
 * In the workshop the tree is also the board you build on (pass `edit`): tickets
 * can be picked up with everything under them and dropped into any slot, and new
 * parts can be dropped in from the loadout. A slot sits between every two
 * siblings and at both ends, and an empty branch shows a ticket-sized socket.
 * Without `edit` (the pit, scouting) it is a plain read-only picture.
 *
 * A muted ticket, and everything under it, is drawn struck out: the bot reads past
 * it. A branch can be folded shut (pass `folded` and `onFold`): its tickets stay in
 * the playbook and leave the picture, with a tab that says how many are tucked away.
 */
import { useDraggable, useDroppable } from '@dnd-kit/core';
import type { Node, Playbook } from '@tb/playbook';
import { hierarchy, tree } from 'd3-hierarchy';
import {
  type ComponentPropsWithoutRef,
  Fragment,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import type { TicketUse } from '../sim/types.ts';
import { type MenuPoint, menuPoint } from '../ui/ContextMenu.tsx';
import type { Coin } from '../ui/market.ts';
import { Tip, type TipInfo } from '../ui/Tip.tsx';
import { describe, nodeKindLabel, ticketClass } from './describe.ts';
import { ticketInfo } from './explain.ts';
import { countUnder, hasChildren, isUnder, mutedIds, parentOf } from './ops.ts';

interface Dims {
  W: number;
  H: number;
  GX: number;
  GY: number;
}

const ROOMY: Dims = { W: 196, H: 66, GX: 22, GY: 40 };
const COMPACT: Dims = { W: 172, H: 38, GX: 16, GY: 30 };
/** One-line tickets with room for the whole sentence: for reading a tree, not building one. */
const WIDE: Dims = { W: 256, H: 38, GX: 16, GY: 30 };
const ROOT_W = 132;
const ROOT_H = 40;
const PAD = 28;
const STATE_WORDS = ['not reached', 'failed', 'passed', 'ran'];

const MUTED_TIP: TipInfo = {
  title: 'Muted',
  what: 'The bot reads as if this ticket, and everything under it, were not there. It stays on the board and still uses a slot.',
};
const PRIORITY_TIP: TipInfo = {
  title: 'Priority',
  what: 'The order the bot tries this ticket among the ones beside it. Number 1 goes first.',
};
const FIRES_TIP: TipInfo = {
  title: 'How often it fires',
  what: 'The share of the bot’s decisions, over the practice days measured, where this check passed or this action ran.',
};
const LOOSE_TIP: TipInfo = {
  title: 'Loose',
  what: 'This ticket is out of the tree, so the bot never reads it. It stays on the board, and still uses a slot.',
  try: 'Drag it into a slot under a check, or under Start, to use it.',
};
const NEVER_TIP: TipInfo = {
  title: 'Never fires',
  what: 'In the practice days measured this ticket never passed, so it never changed what the bot did. It still uses a slot.',
  try: 'Loosen its value, or cut it to free the slot.',
};

interface TreeNode {
  id: string;
  /** An empty branch's placeholder child: it reserves room for the socket. */
  socket?: boolean;
  children: TreeNode[];
}

/** A place a ticket can go: slot `index` among the children of `parent`. */
export interface SlotTarget {
  parent: string;
  index: number;
  /** Dropped on or below this action: the carried ticket goes next after it in its branch. */
  after?: string;
}

/** A point on the board, in board pixels at actual size. */
export interface BoardPoint {
  x: number;
  y: number;
}

/** What the board needs to know to be editable. The drag itself is run by the workshop. */
export interface TreeEdit {
  /** The ticket being carried, '' while a new part is carried, null at rest. */
  dragging: string | null;
  /** The slot the carried thing would land in. */
  target: SlotTarget | null;
  /** Where the carried thing would be left loose, when it is far from every slot. */
  loose?: BoardPoint | null;
  /** The ticket that just landed (it pulses once). */
  placed: string | null;
  /** Open the options menu for a ticket. */
  onMenu(id: string, at: MenuPoint): void;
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
  /** Shorter, one-line tickets. */
  compact?: boolean;
  /** With compact: wider tickets, so their text is not cut short. */
  wide?: boolean;
  /** Board zoom (1 is actual size). */
  zoom?: number;
  /** Makes the tree a board you can rearrange. Needs a DndContext around it. */
  edit?: TreeEdit;
  /** Branches folded shut: their tickets are left out of the picture. */
  folded?: ReadonlySet<string>;
  /** Fold a branch, or open it again. Without it no branch can be folded. */
  onFold?: (id: string) => void;
  /** About how many shares the bot may hold: a ticket's card works its sizes out in shares of it. */
  cap?: number | null;
  /** The coin a coin level trades: tickets then say coins and price steps. Null on a stock level. */
  coin?: Coin;
}

const NO_FOLDS: ReadonlySet<string> = new Set();

interface SlotBox extends SlotTarget {
  /** The slot's centre line (or the socket's left edge). */
  x: number;
  top: number;
  socket: boolean;
}

type ButtonProps = ComponentPropsWithoutRef<'button'> & { 'data-id': string };

/** A ticket on the editable board: a handle to drag it by, and a place to drop others onto. */
function EditTicket({
  id,
  fixed,
  holds,
  btn,
}: {
  id: string;
  /** Start never moves. */
  fixed: boolean;
  /** Dropping onto this ticket puts the carried one under it. */
  holds: boolean;
  btn: ButtonProps;
}) {
  const drag = useDraggable({ id: `ticket:${id}`, data: { id }, disabled: fixed });
  const drop = useDroppable({ id: `into:${id}`, data: { parent: id }, disabled: !holds });
  const dragRef = drag.setNodeRef;
  const dropRef = drop.setNodeRef;
  const ref = useCallback(
    (el: HTMLButtonElement | null) => {
      dragRef(el);
      dropRef(el);
    },
    [dragRef, dropRef],
  );
  // Only the pointer listeners: the ticket keeps its own name, role and keys.
  return <button type="button" ref={ref} {...drag.listeners} {...btn} />;
}

function Slot({
  box,
  dims,
  disabled,
  active,
}: {
  box: SlotBox;
  dims: Dims;
  disabled: boolean;
  active: boolean;
}) {
  const { setNodeRef } = useDroppable({
    id: `slot:${box.parent}:${box.index}`,
    data: { parent: box.parent, index: box.index } satisfies SlotTarget,
    disabled,
  });
  return box.socket ? (
    <div
      ref={setNodeRef}
      className="socket"
      data-active={active || undefined}
      style={{ left: box.x, top: box.top, width: dims.W, height: dims.H }}
    >
      Empty. Drop a part here
    </div>
  ) : (
    <div
      ref={setNodeRef}
      className="drop-slot"
      data-active={active || undefined}
      data-off={disabled || undefined}
      style={{ left: box.x - 7, top: box.top, height: dims.H }}
      aria-hidden="true"
    />
  );
}

/** The area on and below an action: a ticket dropped there goes next after it in the same branch. */
function Below({
  box,
  target,
}: {
  box: { left: number; top: number; w: number; h: number };
  target: SlotTarget;
}) {
  const { setNodeRef } = useDroppable({ id: `after:${target.after}`, data: target });
  return (
    <div
      ref={setNodeRef}
      className="drop-below"
      style={{ left: box.left, top: box.top, width: box.w, height: box.h }}
      aria-hidden="true"
    />
  );
}

export function TreeView({
  pb,
  selected,
  onSelect,
  onKey,
  states,
  usage,
  compact = false,
  wide = false,
  zoom = 1,
  edit,
  folded = NO_FOLDS,
  onFold,
  cap,
  coin = null,
}: TreeViewProps) {
  const dims = compact ? (wide ? WIDE : COMPACT) : ROOMY;
  const { W, H, GX, GY } = dims;
  const editing = !!edit;
  const skipped = useMemo(() => mutedIds(pb), [pb]);
  const layout = useMemo(() => {
    const build = (id: string): TreeNode => {
      const n: Node | undefined = pb.nodes[id];
      if (!n || !hasChildren(n)) return { id, children: [] };
      // A folded branch keeps its tickets and shows none of them.
      if (folded.has(id) && n.ch.length > 0) return { id, children: [] };
      if (editing && n.ch.length === 0)
        return { id, children: [{ id: `socket:${id}`, socket: true, children: [] }] };
      return { id, children: n.ch.map(build) };
    };
    // Cousins sit a little apart, so each branch reads as its own group without wasting a column.
    const lay = (id: string) =>
      tree<TreeNode>()
        .nodeSize([W + GX, H + GY])
        .separation((a, b) => (a.parent === b.parent ? 1 : 1.2))(hierarchy(build(id)));
    const main = lay(pb.root).descendants();
    const minX = Math.min(...main.map((d) => d.x));
    // The tree hangs from Start; each loose ticket hangs where the player left it.
    const placed = [
      { all: main, dx: -minX + PAD, dy: PAD, loose: false },
      ...(pb.loose ?? [])
        .filter((l) => pb.nodes[l.id])
        .map((l) => {
          const all = lay(l.id).descendants();
          return { all, dx: l.x - all[0]!.x, dy: l.y, loose: true };
        }),
    ];
    const nodes = placed.flatMap(({ all, dx, dy, loose }) =>
      all
        .filter((d) => !d.data.socket)
        .map((d) => {
          const isRoot = !d.parent && !loose;
          const w = isRoot ? ROOT_W : W;
          return {
            id: d.data.id,
            // Start is narrower than a ticket, and sits centred over its column.
            left: d.x + dx + (W - w) / 2,
            top: d.y + dy,
            w,
            h: isRoot ? ROOT_H : H,
            priority: d.parent ? d.parent.children!.indexOf(d) + 1 : 0,
            parent: d.parent ? d.parent.data.id : null,
            loose: loose && !d.parent,
          };
        }),
    );
    const sockets = placed.flatMap(({ all, dx, dy }) =>
      all
        .filter((d) => d.data.socket)
        .map((d) => ({ parent: d.parent!.data.id, left: d.x + dx, top: d.y + dy })),
    );
    const boxes = [
      ...nodes.map((n) => ({ r: n.left + n.w, b: n.top + n.h })),
      ...sockets.map((s) => ({ r: s.left + W, b: s.top + H })),
    ];
    return {
      nodes,
      sockets,
      width: Math.max(...boxes.map((b) => b.r)) + PAD,
      height: Math.max(...boxes.map((b) => b.b)) + PAD,
    };
  }, [pb, W, H, GX, GY, editing, folded]);

  const pos = new Map(layout.nodes.map((n) => [n.id, n]));

  // Every place a ticket could go, and which of them the carried ticket may not take.
  const drag = edit?.dragging ?? null;
  const dragParent = drag ? parentOf(pb, drag) : null;
  const dragAt = drag && dragParent ? (pb.nodes[dragParent] as { ch: string[] }).ch.indexOf(drag) : -1;
  const slots: SlotBox[] = [];
  if (edit) {
    for (const s of layout.sockets)
      slots.push({ parent: s.parent, index: 0, x: s.left, top: s.top, socket: true });
    for (const n of layout.nodes) {
      const node = pb.nodes[n.id];
      if (!node || !hasChildren(node) || node.ch.length === 0 || folded.has(n.id)) continue;
      const kids = node.ch.map((c) => pos.get(c)!);
      for (let k = 0; k <= kids.length; k += 1) {
        const before = kids[k - 1];
        const after = kids[k];
        const x = !before
          ? after!.left - GX / 2
          : !after
            ? before.left + W + GX / 2
            : (before.left + W + after.left) / 2;
        slots.push({ parent: n.id, index: k, x, top: kids[0]!.top, socket: false });
      }
    }
  }
  // On and below every action in a branch: a ticket dropped there goes next after it.
  const belows: { box: { left: number; top: number; w: number; h: number }; target: SlotTarget }[] = [];
  if (edit && drag !== null) {
    for (const n of layout.nodes) {
      const node = pb.nodes[n.id];
      if (!node || hasChildren(node) || !n.parent || (drag && isUnder(pb, drag, n.id))) continue;
      const parent = pb.nodes[n.parent] as { ch: string[] };
      const index = parent.ch.indexOf(n.id) + 1;
      // Next after the ticket that is already there changes nothing.
      if (n.parent === dragParent && (index === dragAt || index === dragAt + 1)) continue;
      belows.push({
        box: { left: n.left, top: n.top, w: n.w, h: n.h + GY + H },
        target: { parent: n.parent, index, after: n.id },
      });
    }
  }
  const slotOff = (s: SlotTarget) =>
    !!drag &&
    (isUnder(pb, drag, s.parent) ||
      (s.parent === dragParent && (s.index === dragAt || s.index === dragAt + 1)));

  const target = edit?.target ?? null;
  const aim = target ? slots.find((s) => s.parent === target.parent && s.index === target.index) : undefined;
  const aimParent = aim ? pos.get(aim.parent) : undefined;
  const aimNode = aim ? pb.nodes[aim.parent] : undefined;
  // The priority the ticket would get: moving later among its own siblings frees its old slot first.
  const aimPriority = aim ? aim.index + (aim.parent === dragParent && aim.index > dragAt ? 0 : 1) : 0;
  const aimX = aim ? (aim.socket ? aim.x + W / 2 : aim.x) : 0;
  // Dropped on or below an action: the preview hangs under that action, with an arrow down to it.
  const after = target?.after ? pos.get(target.after) : undefined;
  const loosePt = edit?.loose ?? null;
  const clip = (text: string) => (text.length > 30 ? `${text.slice(0, 29)}…` : text);

  return (
    <div
      className="tree-canvas"
      data-edit={editing || undefined}
      data-compact={compact || undefined}
      data-dragging={edit && edit.dragging !== null ? '' : undefined}
      style={{ width: layout.width, height: layout.height, zoom: zoom === 1 ? undefined : zoom }}
    >
      <svg className="tree-links" width={layout.width} height={layout.height} aria-hidden="true">
        {layout.nodes.map((n) => {
          if (!n.parent) return null;
          const p = pos.get(n.parent)!;
          const x1 = p.left + p.w / 2;
          const y1 = p.top + p.h;
          const x2 = n.left + n.w / 2;
          const y2 = n.top;
          const lit = states && (states.get(n.id) ?? 0) >= 2;
          const lifted = !!drag && isUnder(pb, drag, n.id);
          return (
            <path
              key={n.id}
              className={[lit ? 'lit' : '', lifted ? 'lifted' : ''].filter(Boolean).join(' ') || undefined}
              d={`M${x1},${y1} C${x1},${(y1 + y2) / 2} ${x2},${(y1 + y2) / 2} ${x2},${y2}`}
            />
          );
        })}
        {after && (
          <path
            className="drop-arrow"
            markerEnd="url(#drop-head)"
            d={`M${after.left + after.w / 2},${after.top + after.h} L${after.left + after.w / 2},${after.top + after.h + GY - 6}`}
          />
        )}
        <defs>
          <marker
            id="drop-head"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto"
          >
            <path d="M0,0 L10,5 L0,10 z" className="drop-head" />
          </marker>
        </defs>
        {aim && aimParent && !after && (
          <path
            className="drop-link"
            d={`M${aimParent.left + aimParent.w / 2},${aimParent.top + aimParent.h} C${aimParent.left + aimParent.w / 2},${
              (aimParent.top + aimParent.h + aim.top) / 2
            } ${aimX},${(aimParent.top + aimParent.h + aim.top) / 2} ${aimX},${aim.top}`}
          />
        )}
      </svg>
      {edit &&
        slots.map((s) => (
          <Slot key={`${s.parent}:${s.index}`} box={s} dims={dims} disabled={slotOff(s)} active={aim === s} />
        ))}
      {belows.map((b) => (
        <Below key={b.target.after} box={b.box} target={b.target} />
      ))}
      {after && (
        <div
          className="drop-ghost"
          style={{ left: after.left, top: after.top + after.h + GY, width: W, height: H }}
          aria-hidden="true"
        />
      )}
      {loosePt && (
        <div
          className="drop-ghost loose"
          style={{ left: loosePt.x, top: loosePt.y, width: W, height: H }}
          aria-hidden="true"
        >
          <span className="drop-label">Loose: the bot will not read it</span>
        </div>
      )}
      {layout.nodes.map((n) => {
        const node = pb.nodes[n.id]!;
        const isRoot = n.id === pb.root;
        const state = states ? (states.get(n.id) ?? 0) : null;
        const use = !isRoot && usage ? usage.get(n.id) : undefined;
        const off = skipped.has(n.id);
        const fires = use && !off ? (node.kind === 'act' ? use.ran : use.passed) : null;
        const lifted = !!drag && isUnder(pb, drag, n.id);
        const note = node.kind !== 'root' ? (node.note ?? '') : '';
        const tucked = !isRoot && folded.has(n.id) && hasChildren(node) ? countUnder(pb, n.id) : 0;
        const cls = [
          'ticket',
          isRoot ? 'root' : ticketClass(node),
          off ? 'muted' : '',
          selected === n.id ? 'selected' : '',
          state !== null && !isRoot ? `state-${state}` : '',
          lifted ? 'lifted' : '',
          n.loose ? 'loose' : '',
          edit?.placed === n.id ? 'snapped' : '',
          aim?.parent === n.id ? 'drop-parent' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const face: ReactNode = isRoot ? (
          <span className="says">Start</span>
        ) : (
          <>
            <span className="kind">
              <span>{nodeKindLabel(node)}</span>
              {off && (
                <Tip info={MUTED_TIP}>
                  <span className="muted-tag">muted</span>
                </Tip>
              )}
              {note && (
                <Tip info={{ title: 'Your note', what: note }}>
                  <span className="note-mark" aria-hidden="true">
                    note
                  </span>
                </Tip>
              )}
              {n.loose ? (
                <Tip info={LOOSE_TIP}>
                  <span className="loose-tag">loose</span>
                </Tip>
              ) : (
                <Tip info={PRIORITY_TIP}>
                  <span className="priority">{n.priority}</span>
                </Tip>
              )}
            </span>
            <Tip info={ticketInfo(node, cap ?? null, coin)}>
              <span className={off ? 'says struck' : 'says'}>{describe(node, coin)}</span>
            </Tip>
            {fires !== null && (
              <>
                <Tip info={fires === 0 ? NEVER_TIP : FIRES_TIP}>
                  <span className={`fires-pct${fires === 0 ? ' never' : ''}`} aria-hidden="true">
                    {fires === 0 ? 'never fires' : fires < 0.01 ? '<1%' : `${Math.round(fires * 100)}%`}
                  </span>
                </Tip>
                <span className={`fires${fires === 0 ? ' never' : ''}`} aria-hidden="true">
                  <span style={{ width: `${Math.max(fires > 0 ? 3 : 0, fires * 100)}%` }} />
                </span>
              </>
            )}
          </>
        );
        const btn: ButtonProps = {
          className: cls,
          style: { left: n.left, top: n.top, width: n.w, height: n.h },
          onClick: () => onSelect?.(n.id),
          onKeyDown: (e) => onKey?.(n.id, e),
          'aria-pressed': selected === n.id,
          'aria-label': isRoot
            ? 'Start'
            : `${nodeKindLabel(node)}, ${n.loose ? 'loose' : `priority ${n.priority}`}: ${describe(node, coin)}${off ? ', muted' : ''}${
                tucked ? `, ${tucked} folded under it` : ''
              }${state === null ? '' : `, ${STATE_WORDS[state] ?? ''}`}`,
          'data-id': n.id,
          children: face,
        };
        const branch = !isRoot && hasChildren(node) && node.ch.length > 0;
        const foldTab =
          onFold && branch ? (
            <button
              type="button"
              className="fold-tab"
              data-folded={tucked > 0 || undefined}
              style={{ left: n.left + n.w / 2, top: n.top + n.h }}
              aria-label={tucked > 0 ? `Unfold ${tucked} tickets` : 'Fold this branch'}
              aria-expanded={tucked === 0}
              title={tucked > 0 ? 'Unfold this branch' : 'Fold this branch'}
              onClick={() => onFold(n.id)}
            >
              {tucked > 0 ? `+${tucked}` : ''}
            </button>
          ) : null;
        if (!edit)
          return (
            <Fragment key={n.id}>
              <button type="button" {...btn} />
              {foldTab}
            </Fragment>
          );
        // A ticket can take the carried one as its last child unless that changes nothing.
        const holds =
          hasChildren(node) &&
          drag !== null &&
          !(drag && isUnder(pb, drag, n.id)) &&
          !(dragParent === n.id && dragAt === node.ch.length - 1);
        return (
          <Fragment key={n.id}>
            <EditTicket
              id={n.id}
              fixed={isRoot}
              holds={holds}
              btn={{
                ...btn,
                onContextMenu: (e) => {
                  e.preventDefault();
                  onSelect?.(n.id);
                  edit.onMenu(n.id, menuPoint(e));
                },
              }}
            />
            {edit.dragging === null && foldTab}
            {selected === n.id && edit.dragging === null && (
              <button
                type="button"
                className="ticket-more"
                style={{ left: n.left + n.w - 26, top: n.top - 25 }}
                aria-label={isRoot ? 'Start options' : 'Ticket options'}
                aria-haspopup="menu"
                title="Options"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  edit.onMenu(n.id, { x: r.left, y: r.bottom + 4 });
                }}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <circle cx="3" cy="8" r="1.5" />
                  <circle cx="8" cy="8" r="1.5" />
                  <circle cx="13" cy="8" r="1.5" />
                </svg>
              </button>
            )}
          </Fragment>
        );
      })}
      {aim && aimNode && after && (
        <div
          className="drop-label"
          style={{ left: after.left, top: after.top + after.h + GY + H + 26, transform: 'translateY(-100%)' }}
          aria-hidden="true"
        >
          Priority {aimPriority}, next after {clip(describe(pb.nodes[target!.after!]!, coin))}
        </div>
      )}
      {aim && aimNode && !after && (
        <div className="drop-label" style={{ left: aimX, top: aim.top - 13 }} aria-hidden="true">
          Priority {aimPriority} under{' '}
          {aim.parent === pb.root ? 'Start' : clip(`${nodeKindLabel(aimNode)} ${describe(aimNode, coin)}`)}
        </div>
      )}
    </div>
  );
}

/**
 * The surface the board sits on: it scrolls, pans when you drag its background,
 * zooms with Ctrl + wheel, and opens the board menu on a right-click of empty
 * grid. It is also the drop area parts and tickets must be over to land.
 */
export function BoardPane({
  paneRef,
  grid,
  onMenu,
  onZoom,
  onClear,
  children,
}: {
  paneRef: RefObject<HTMLDivElement | null>;
  /** Show the dot grid. */
  grid: boolean;
  onMenu: (at: MenuPoint) => void;
  /** Zoom by a fraction (0.1 is ten points in). */
  onZoom: (delta: number) => void;
  /** A plain click on empty board: nothing is selected. */
  onClear: () => void;
  children: ReactNode;
}) {
  const { setNodeRef } = useDroppable({ id: 'board' });
  const on = useRef({ onMenu, onZoom, onClear });
  on.current = { onMenu, onZoom, onClear };
  const ref = useCallback(
    (el: HTMLDivElement | null) => {
      paneRef.current = el;
      setNodeRef(el);
    },
    [paneRef, setNodeRef],
  );

  useEffect(() => {
    const pane = paneRef.current;
    if (!pane) return;
    const empty = (t: EventTarget | null) => t instanceof Element && !t.closest('button');
    const menu = (e: MouseEvent) => {
      if (!empty(e.target)) return;
      e.preventDefault();
      on.current.onMenu({ x: e.clientX, y: e.clientY });
    };
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      on.current.onZoom(Math.max(-0.1, Math.min(0.1, -e.deltaY * 0.002)));
    };
    let pan: { x: number; y: number; left: number; top: number; moved: boolean } | null = null;
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || e.pointerType === 'touch' || !empty(e.target)) return;
      const r = pane.getBoundingClientRect();
      // Not the scrollbars.
      if (e.clientX - r.left > pane.clientWidth || e.clientY - r.top > pane.clientHeight) return;
      pan = { x: e.clientX, y: e.clientY, left: pane.scrollLeft, top: pane.scrollTop, moved: false };
    };
    const move = (e: PointerEvent) => {
      if (!pan) return;
      const dx = e.clientX - pan.x;
      const dy = e.clientY - pan.y;
      if (!pan.moved) {
        if (Math.hypot(dx, dy) < 4) return;
        pan.moved = true;
        pane.setPointerCapture(e.pointerId);
        pane.dataset.panning = '';
      }
      pane.scrollLeft = pan.left - dx;
      pane.scrollTop = pan.top - dy;
    };
    const up = (e: PointerEvent) => {
      if (!pan) return;
      const moved = pan.moved;
      pan = null;
      delete pane.dataset.panning;
      if (pane.hasPointerCapture(e.pointerId)) pane.releasePointerCapture(e.pointerId);
      if (!moved && e.type === 'pointerup') on.current.onClear();
    };
    pane.addEventListener('contextmenu', menu);
    pane.addEventListener('wheel', wheel, { passive: false });
    pane.addEventListener('pointerdown', down);
    pane.addEventListener('pointermove', move);
    pane.addEventListener('pointerup', up);
    pane.addEventListener('pointercancel', up);
    return () => {
      pane.removeEventListener('contextmenu', menu);
      pane.removeEventListener('wheel', wheel);
      pane.removeEventListener('pointerdown', down);
      pane.removeEventListener('pointermove', move);
      pane.removeEventListener('pointerup', up);
      pane.removeEventListener('pointercancel', up);
    };
  }, [paneRef]);

  return (
    <div className="tree-pane" data-grid={grid ? undefined : 'off'} ref={ref}>
      {children}
    </div>
  );
}
