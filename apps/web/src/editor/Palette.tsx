/**
 * Parts: the loadout. Every sensor and action a bot can be built from, one row
 * each, marked with its icon in its ticket colour. Click a part you have
 * unlocked to add a ticket under the selected one, or drag it onto the board and
 * drop it in any slot; locked parts stay visible, dimmed, with a tag saying
 * where they open.
 */

import { useDraggable } from '@dnd-kit/core';
import { LEVELS } from '@tb/content';
import type { UnitClass } from '@tb/engine';
import { ACTIONS, LOGIC_TIER, type Node, RADIO_TIER, SENSORS, type SensorGroup } from '@tb/playbook';
import { partInfo, partShort } from '../analyst/glossary.ts';
import { isMenuKey, type MenuPoint, menuPoint } from '../ui/ContextMenu.tsx';
import { PartMark } from '../ui/PartIcon.tsx';
import { Tip } from '../ui/Tip.tsx';

const GROUPS: { id: SensorGroup; label: string }[] = [
  { id: 'self', label: 'Check yourself' },
  { id: 'time', label: 'Check the clock' },
  { id: 'market', label: 'Check the real market' },
  { id: 'book', label: 'Check the book and tape' },
  { id: 'floor', label: 'Check the floor' },
  { id: 'desk', label: 'Check the news desk' },
  { id: 'team', label: 'Check the radio' },
];

/** Why a bot cannot use a group of readings its level keeps from it. */
const NO_LINE: Partial<Record<SensorGroup, Lock>> = {
  desk: {
    text: 'This bot has no line to the news desk. A teammate can tell it on the radio.',
    tag: 'No line',
  },
};
const KEPT: Lock = { text: 'Not for this bot in this level', tag: 'Not here' };

interface Lock {
  /** The sentence for tips and screen readers. */
  text: string;
  /** The short tag on the row. */
  tag: string;
}

/** Where a part unlocks, in the player's words. */
function unlockAt(tier: number): Lock {
  const lv = LEVELS.find((l) => l.tier >= tier);
  return lv
    ? { text: `Opens in level ${lv.id.slice(1)}`, tag: `L${lv.id.slice(1)}` }
    : { text: 'Coming in a later chapter', tag: 'Later' };
}

function LockGlyph() {
  return (
    <svg viewBox="0 0 12 12" aria-hidden="true" className="lock">
      <path
        d="M3.5 5V3.8a2.5 2.5 0 015 0V5M2.5 5h7v5.5h-7z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      />
    </svg>
  );
}

/** One part of the loadout: what it is called, whether it is open, and the ticket it makes. */
export interface PartDef {
  id: string;
  kind: 'action' | 'check' | 'logic';
  /** The word for its kind in button names: "Add action: Close". */
  ariaKind: string;
  label: string;
  locked: Lock | null;
  /** A fresh ticket of this part, with its default settings. */
  node: Node;
}

export interface PartGroup {
  /** The heading over the group. */
  label: string;
  /** The group's name for screen readers. */
  aria: string;
  parts: PartDef[];
}

/** The whole loadout for one bot of a level, grouped as the parts column shows it. */
export function partGroups(tier: number, cls: UnitClass, deny: readonly SensorGroup[] = []): PartGroup[] {
  const open = (t: number) => t <= tier;
  const logic = open(LOGIC_TIER) ? null : unlockAt(LOGIC_TIER);
  return [
    {
      label: 'Do',
      aria: 'Actions',
      parts: ACTIONS.map((a) => ({
        id: a.id,
        kind: 'action' as const,
        ariaKind: 'action',
        label: a.label,
        locked: !a.classes.includes(cls)
          ? a.classes.includes('maker') && a.classes.length === 1
            ? { text: 'For maker bots only', tag: 'Makers' }
            : { text: 'Not for this bot class', tag: 'Other class' }
          : open(a.tier)
            ? null
            : unlockAt(a.tier),
        node: { kind: 'act', a: a.id },
      })),
    },
    ...GROUPS.map((g) => ({
      label: g.label,
      aria: g.label,
      parts: SENSORS.filter((x) => x.group === g.id).map((x) => ({
        id: x.id,
        kind: 'check' as const,
        ariaKind: 'condition',
        label: x.label,
        locked: !open(x.tier) ? unlockAt(x.tier) : deny.includes(g.id) ? (NO_LINE[g.id] ?? KEPT) : null,
        node: { kind: 'if', s: { id: x.id }, op: '>', rhs: { c: '0' }, ch: [] } satisfies Node,
      })),
    })).filter((g) => g.parts.length > 0),
    {
      label: 'Logic',
      aria: 'Logic',
      parts: [
        {
          id: 'chance',
          kind: 'logic',
          ariaKind: 'logic',
          label: 'Chance',
          locked: logic,
          node: { kind: 'chance', p: '50', ch: [] },
        },
        {
          id: 'memory',
          kind: 'logic',
          ariaKind: 'logic',
          label: 'Memory',
          locked: logic,
          node: { kind: 'mem', scope: 'unit', slot: 0, op: 'add', v: 1 },
        },
        {
          id: 'say',
          kind: 'logic',
          ariaKind: 'logic',
          label: 'Say on radio',
          locked: open(RADIO_TIER) ? null : unlockAt(RADIO_TIER),
          node: { kind: 'say', chan: 0, v: { c: 1 } },
        },
      ],
    },
  ];
}

/** What a part row hands the drag layer while it is carried to the board. */
export interface PartDrag {
  part: PartDef;
}

function PartRow({
  part,
  onAdd,
  onMenu,
}: {
  part: PartDef;
  onAdd: (n: Node) => void;
  onMenu?: (part: PartDef, at: MenuPoint) => void;
}) {
  const { id, kind, label, locked } = part;
  // The row is the handle, so the button inside keeps its own ref (the tip's) and its click.
  const drag = useDraggable({ id: `part:${id}`, data: { part } satisfies PartDrag, disabled: !!locked });
  return (
    <li ref={drag.setNodeRef} {...drag.listeners} data-dragging={drag.isDragging || undefined}>
      <Tip info={locked ? { ...partInfo(id), try: locked.text } : partInfo(id)}>
        <button
          type="button"
          className={`part${locked ? ' locked' : ''}`}
          data-kind={kind}
          aria-label={locked ? `Locked: ${label}. ${locked.text}` : `Add ${part.ariaKind}: ${label}`}
          // Locked parts stay hoverable (disabled buttons get no hover events in some browsers);
          // they leave the tab order because their row already says where they unlock.
          aria-disabled={locked ? true : undefined}
          aria-haspopup={locked || !onMenu ? undefined : 'menu'}
          tabIndex={locked ? -1 : undefined}
          onClick={locked ? undefined : () => onAdd(part.node)}
          onContextMenu={
            locked || !onMenu
              ? undefined
              : (e) => {
                  e.preventDefault();
                  onMenu(part, menuPoint(e));
                }
          }
          onKeyDown={
            locked || !onMenu
              ? undefined
              : (e) => {
                  if (!isMenuKey(e)) return;
                  e.preventDefault();
                  onMenu(part, menuPoint({ clientX: 0, clientY: 0, currentTarget: e.currentTarget }));
                }
          }
        >
          <PartMark id={id} kind={kind} />
          <span className="part-text">
            <span className="part-name">{label}</span>
            <span className="part-line">{partShort(id)}</span>
          </span>
          {locked ? (
            <span className="part-tag">
              <LockGlyph />
              {locked.tag}
            </span>
          ) : (
            <span className="part-add" aria-hidden="true">
              +
            </span>
          )}
        </button>
      </Tip>
    </li>
  );
}

export function Palette({
  tier,
  cls,
  deny,
  onAdd,
  onMenu,
}: {
  tier: number;
  cls: UnitClass;
  /** Groups of readings this bot has no line to. */
  deny?: readonly SensorGroup[];
  onAdd: (n: Node) => void;
  /** Open the options menu for a part (right-click or the menu key). */
  onMenu?: (part: PartDef, at: MenuPoint) => void;
}) {
  return (
    <aside className="parts" aria-label="Parts you can add">
      <div className="parts-head">
        <h3>Parts</h3>
        <p className="hint">Click to add under the selected ticket, or drag onto the board.</p>
      </div>
      <div className="parts-scroll">
        {partGroups(tier, cls, deny).map((g) => (
          <section className="part-group" key={g.aria} aria-label={g.aria}>
            <h4>{g.label}</h4>
            <ul className="part-list">
              {g.parts.map((part) => (
                <PartRow key={part.id} part={part} onAdd={onAdd} onMenu={onMenu} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </aside>
  );
}
