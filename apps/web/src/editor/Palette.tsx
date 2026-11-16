/**
 * Parts: the loadout. Every sensor and action a bot can be built from, one row
 * each, marked with its icon in its ticket colour. Click a part you have
 * unlocked to add a ticket under the selected one, or drag it onto the board and
 * drop it in any slot; locked parts stay visible, dimmed, with a tag saying
 * where they open.
 *
 * "My parts" come first when the player has any: tickets, with everything under
 * them, saved from a board to use again. One of those is locked where the level
 * or the bot cannot use something inside it.
 */

import { useDraggable } from '@dnd-kit/core';
import { levelNumber, levelsOf } from '@tb/content';
import type { UnitClass } from '@tb/engine';
import {
  ACTION_BY_ID,
  ACTIONS,
  LOGIC_TIER,
  type Node,
  RADIO_TIER,
  SENSOR_BY_ID,
  SENSORS,
  type SensorGroup,
  type SensorRef,
} from '@tb/playbook';
import { partInfo, partShort } from '../analyst/glossary.ts';
import type { MyPart } from '../store.ts';
import { isMenuKey, type MenuPoint, menuPoint } from '../ui/ContextMenu.tsx';
import { plural } from '../ui/format.ts';
import type { Coin } from '../ui/market.ts';
import { PartMark } from '../ui/PartIcon.tsx';
import { Tip, type TipInfo } from '../ui/Tip.tsx';
import { describe } from './describe.ts';
import { type Subtree, subtreeSize } from './ops.ts';

const GROUPS: { id: SensorGroup; label: string }[] = [
  { id: 'self', label: 'Check yourself' },
  { id: 'time', label: 'Check the clock' },
  { id: 'market', label: 'Check the real market' },
  { id: 'coin', label: 'Check the coin market' },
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

/** Where a part unlocks, in the player's words: the level of the campaign the player is in. */
function unlockAt(tier: number, coin: Coin = null): Lock {
  const lv = levelsOf(coin ? 'crypto' : 'stocks').find((l) => l.tier >= tier);
  return lv
    ? { text: `Opens in level ${levelNumber(lv)}`, tag: `L${levelNumber(lv)}` }
    : { text: 'Coming in a later chapter', tag: 'Later' };
}

/** A part of the player's own that reads what only a coin market has, on a stock level. */
const COIN_ONLY: Lock = { text: 'Uses a reading only a coin market has', tag: 'Coins' };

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
  /** A fresh ticket of this part, with its default settings. For a part of the player's own, its top ticket. */
  node: Node;
  /** A part of the player's own: the whole branch it adds, and the saved part's id. */
  sub?: Subtree;
  mine?: string;
}

/** Why a saved part cannot be used by this bot in this level, or null when it can. */
function partTrouble(
  sub: Subtree,
  tier: number,
  cls: UnitClass,
  deny: readonly SensorGroup[],
  coin: Coin,
): Lock | null {
  const later: Lock = { text: 'Uses a part that is not unlocked in this level', tag: 'Later' };
  const reading = (ref: SensorRef): Lock | null => {
    const def = SENSOR_BY_ID.get(ref.id);
    if (def?.coin && !coin) return COIN_ONLY;
    if (!def || def.tier > tier) return later;
    return deny.includes(def.group) ? (NO_LINE[def.group] ?? KEPT) : null;
  };
  for (const n of Object.values(sub.nodes)) {
    let trouble: Lock | null = null;
    if (n.kind === 'if') trouble = reading(n.s) ?? ('c' in n.rhs ? null : reading(n.rhs.s));
    else if (n.kind === 'say') trouble = tier < RADIO_TIER ? later : 'c' in n.v ? null : reading(n.v.s);
    else if (n.kind === 'chance' || n.kind === 'mem') trouble = tier < LOGIC_TIER ? later : null;
    else if (n.kind === 'act') {
      const def = ACTION_BY_ID.get(n.a);
      if (!def || def.tier > tier) trouble = later;
      else if (!def.classes.includes(cls))
        trouble = { text: 'Has an action this bot class cannot use', tag: 'Other class' };
    }
    if (trouble) return trouble;
  }
  return null;
}

/** The icon and colour a ticket would wear as a part. */
function markOf(node: Node): { id: string; kind: PartDef['kind'] } {
  if (node.kind === 'act') return { id: node.a, kind: 'action' };
  if (node.kind === 'if') return { id: node.s.id, kind: 'check' };
  return { id: node.kind === 'mem' ? 'memory' : node.kind, kind: 'logic' };
}

export interface PartGroup {
  /** The heading over the group. */
  label: string;
  /** The group's name for screen readers. */
  aria: string;
  parts: PartDef[];
}

/**
 * The whole loadout for one bot of a level, grouped as the parts column shows it. On a stock level
 * (`coin` null) the readings only a coin market has are not listed at all.
 */
export function partGroups(
  tier: number,
  cls: UnitClass,
  deny: readonly SensorGroup[] = [],
  mine: readonly MyPart[] = [],
  coin: Coin = null,
): PartGroup[] {
  const open = (t: number) => t <= tier;
  const logic = open(LOGIC_TIER) ? null : unlockAt(LOGIC_TIER, coin);
  const own: PartGroup[] = mine.length
    ? [
        {
          label: 'My parts',
          aria: 'My parts',
          parts: mine.flatMap((p): PartDef[] => {
            const top = p.sub.nodes[p.sub.root];
            if (!top) return [];
            return [
              {
                id: `my:${p.id}`,
                kind: markOf(top).kind,
                ariaKind: 'my part',
                label: p.name,
                locked: partTrouble(p.sub, tier, cls, deny, coin),
                node: top,
                sub: p.sub,
                mine: p.id,
              },
            ];
          }),
        },
      ]
    : [];
  return [
    ...own,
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
            : unlockAt(a.tier, coin),
        node: { kind: 'act', a: a.id },
      })),
    },
    ...GROUPS.map((g) => ({
      label: g.label,
      aria: g.label,
      parts: SENSORS.filter((x) => x.group === g.id && (!x.coin || !!coin)).map((x) => ({
        id: x.id,
        kind: 'check' as const,
        ariaKind: 'condition',
        label: x.label,
        locked: !open(x.tier) ? unlockAt(x.tier, coin) : deny.includes(g.id) ? (NO_LINE[g.id] ?? KEPT) : null,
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
          locked: open(RADIO_TIER) ? null : unlockAt(RADIO_TIER, coin),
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
  coin,
}: {
  part: PartDef;
  onAdd: (part: PartDef) => void;
  onMenu?: (part: PartDef, at: MenuPoint) => void;
  coin: Coin;
}) {
  const { id, kind, label, locked } = part;
  // The row is the handle, so the button inside keeps its own ref (the tip's) and its click.
  const drag = useDraggable({ id: `part:${id}`, data: { part } satisfies PartDrag, disabled: !!locked });
  const size = part.sub ? subtreeSize(part.sub) : 1;
  // A part of the player's own is explained by what it holds.
  const info: TipInfo = part.sub
    ? {
        title: label,
        what: `Your own part: ${plural(size, 'ticket')}, starting with “${describe(part.node, coin)}”.`,
        try: 'Right-click it to rename it or to delete it.',
      }
    : partInfo(id, coin);
  const mark = part.sub ? markOf(part.node) : { id, kind };
  return (
    <li ref={drag.setNodeRef} {...drag.listeners} data-dragging={drag.isDragging || undefined}>
      <Tip info={locked ? { ...info, try: locked.text } : info}>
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
          onClick={locked ? undefined : () => onAdd(part)}
          onContextMenu={
            // A part of the player's own keeps its menu when it is locked: it can still be renamed or deleted.
            (locked && !part.mine) || !onMenu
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
          <PartMark id={mark.id} kind={mark.kind} />
          <span className="part-text">
            <span className="part-name">{label}</span>
            <span className="part-line">{part.sub ? plural(size, 'ticket') : partShort(id, coin)}</span>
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
  mine,
  onAdd,
  onMenu,
  coin = null,
}: {
  tier: number;
  cls: UnitClass;
  /** Groups of readings this bot has no line to. */
  deny?: readonly SensorGroup[];
  /** Parts the player saved from their own boards. */
  mine?: readonly MyPart[];
  onAdd: (part: PartDef) => void;
  /** Open the options menu for a part (right-click or the menu key). */
  onMenu?: (part: PartDef, at: MenuPoint) => void;
  /** The coin a coin level trades: its readings are listed, and the cards say coins. */
  coin?: Coin;
}) {
  return (
    <aside className="parts" aria-label="Parts you can add">
      <div className="parts-head">
        <h3>Parts</h3>
      </div>
      <div className="parts-scroll">
        {partGroups(tier, cls, deny, mine, coin).map((g) => (
          <section className="part-group" key={g.aria} aria-label={g.aria}>
            <h4>{g.label}</h4>
            <ul className="part-list">
              {g.parts.map((part) => (
                <PartRow key={part.id} part={part} onAdd={onAdd} onMenu={onMenu} coin={coin} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </aside>
  );
}
