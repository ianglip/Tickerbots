/**
 * Parts: the loadout. Every sensor and action a bot can be built from, one row
 * each, marked with its icon in its ticket colour. Parts you have unlocked add a
 * ticket under the selected one; locked parts stay visible, dimmed, with a tag
 * saying where they open.
 */
import { LEVELS } from '@tb/content';
import type { UnitClass } from '@tb/engine';
import { ACTIONS, LOGIC_TIER, type Node, SENSORS, type SensorGroup } from '@tb/playbook';
import { partInfo, partShort } from '../analyst/glossary.ts';
import { PartMark } from '../ui/PartIcon.tsx';
import { Tip } from '../ui/Tip.tsx';

const GROUPS: { id: SensorGroup; label: string }[] = [
  { id: 'self', label: 'Check yourself' },
  { id: 'time', label: 'Check the clock' },
  { id: 'market', label: 'Check the real market' },
  { id: 'book', label: 'Check the book and tape' },
  { id: 'floor', label: 'Check the floor' },
];

interface Lock {
  /** The sentence for tips and screen readers. */
  text: string;
  /** The short tag on the row. */
  tag: string;
}

/** Where a part unlocks, in the player's words. */
function unlockAt(tier: number): Lock {
  const lv = LEVELS.find((l) => l.tier === tier);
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

interface RowProps {
  id: string;
  kind: 'action' | 'check' | 'logic';
  label: string;
  locked: Lock | null;
  onAdd: () => void;
  ariaKind: string;
}

function PartRow({ id, kind, label, locked, onAdd, ariaKind }: RowProps) {
  return (
    <li>
      <Tip info={locked ? { ...partInfo(id), try: locked.text } : partInfo(id)}>
        <button
          type="button"
          className={`part${locked ? ' locked' : ''}`}
          data-kind={kind}
          aria-label={locked ? `Locked: ${label}. ${locked.text}` : `Add ${ariaKind}: ${label}`}
          // Locked parts stay hoverable (disabled buttons get no hover events in some browsers);
          // they leave the tab order because their row already says where they unlock.
          aria-disabled={locked ? true : undefined}
          tabIndex={locked ? -1 : undefined}
          onClick={locked ? undefined : onAdd}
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

export function Palette({ tier, cls, onAdd }: { tier: number; cls: UnitClass; onAdd: (n: Node) => void }) {
  const open = (t: number) => t <= tier;
  return (
    <aside className="parts" aria-label="Parts you can add">
      <div className="parts-head">
        <h3>Parts</h3>
        <p className="hint">Adds under the selected ticket.</p>
      </div>
      <div className="parts-scroll">
        <section className="part-group" aria-label="Actions">
          <h4>Do</h4>
          <ul className="part-list">
            {ACTIONS.map((a) => (
              <PartRow
                key={a.id}
                id={a.id}
                kind="action"
                label={a.label}
                ariaKind="action"
                locked={
                  !a.classes.includes(cls)
                    ? a.classes.includes('maker') && a.classes.length === 1
                      ? { text: 'For maker bots only', tag: 'Makers' }
                      : { text: 'Not for this bot class', tag: 'Other class' }
                    : open(a.tier)
                      ? null
                      : unlockAt(a.tier)
                }
                onAdd={() => onAdd({ kind: 'act', a: a.id })}
              />
            ))}
          </ul>
        </section>
        {GROUPS.map((g) => {
          const items = SENSORS.filter((x) => x.group === g.id);
          if (!items.length) return null;
          return (
            <section className="part-group" key={g.id} aria-label={g.label}>
              <h4>{g.label}</h4>
              <ul className="part-list">
                {items.map((x) => (
                  <PartRow
                    key={x.id}
                    id={x.id}
                    kind="check"
                    label={x.label}
                    ariaKind="condition"
                    locked={open(x.tier) ? null : unlockAt(x.tier)}
                    onAdd={() => onAdd({ kind: 'if', s: { id: x.id }, op: '>', rhs: { c: '0' }, ch: [] })}
                  />
                ))}
              </ul>
            </section>
          );
        })}
        <section className="part-group" aria-label="Logic">
          <h4>Logic</h4>
          <ul className="part-list">
            <PartRow
              id="chance"
              kind="logic"
              label="Chance"
              ariaKind="logic"
              locked={open(LOGIC_TIER) ? null : unlockAt(LOGIC_TIER)}
              onAdd={() => onAdd({ kind: 'chance', p: '50', ch: [] })}
            />
            <PartRow
              id="memory"
              kind="logic"
              label="Memory"
              ariaKind="logic"
              locked={open(LOGIC_TIER) ? null : unlockAt(LOGIC_TIER)}
              onAdd={() => onAdd({ kind: 'mem', scope: 'unit', slot: 0, op: 'add', v: 1 })}
            />
          </ul>
        </section>
      </div>
    </aside>
  );
}
