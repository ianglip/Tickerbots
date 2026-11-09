/**
 * Parts: every sensor and action a bot can be built from, as a grid of tiles.
 * Parts you have unlocked add a ticket under the selected one; locked parts stay
 * visible, greyed, with the level that unlocks them.
 */
import { LEVELS } from '@tb/content';
import type { UnitClass } from '@tb/engine';
import { ACTIONS, LOGIC_TIER, type Node, SENSORS, type SensorGroup } from '@tb/playbook';
import { partInfo, partShort } from '../analyst/glossary.ts';
import { Tip } from '../ui/Tip.tsx';

const GROUPS: { id: SensorGroup; label: string }[] = [
  { id: 'self', label: 'Check yourself' },
  { id: 'time', label: 'Check the clock' },
  { id: 'market', label: 'Check the real market' },
  { id: 'book', label: 'Check the book and tape' },
  { id: 'floor', label: 'Check the floor' },
];

/** Where a part unlocks, in the player's words. */
function unlockText(tier: number): string {
  const lv = LEVELS.find((l) => l.tier === tier);
  return lv ? `Opens in level ${lv.id.slice(1)}` : 'Coming in a later chapter';
}

interface TileProps {
  id: string;
  kind: 'action' | 'check' | 'logic';
  label: string;
  locked: string | null;
  onAdd: () => void;
  ariaKind: string;
}

function Tile({ id, kind, label, locked, onAdd, ariaKind }: TileProps) {
  return (
    <Tip info={locked ? { ...partInfo(id), try: locked } : partInfo(id)}>
      <button
        type="button"
        className={`part part-${kind}${locked ? ' locked' : ''}`}
        aria-label={locked ? `Locked: ${label}. ${locked}` : `Add ${ariaKind}: ${label}`}
        // Locked parts stay hoverable (disabled buttons get no hover events in some browsers);
        // they leave the tab order because their tile already says where they unlock.
        aria-disabled={locked ? true : undefined}
        tabIndex={locked ? -1 : undefined}
        onClick={locked ? undefined : onAdd}
      >
        <span className="part-name">
          {locked && (
            <svg viewBox="0 0 12 12" aria-hidden="true" className="lock">
              <path
                d="M3.5 5V3.8a2.5 2.5 0 015 0V5M2.5 5h7v5.5h-7z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.2"
              />
            </svg>
          )}
          {label}
        </span>
        <span className="part-line">{locked ?? partShort(id)}</span>
      </button>
    </Tip>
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
          <div className="part-grid">
            {ACTIONS.map((a) => (
              <Tile
                key={a.id}
                id={a.id}
                kind="action"
                label={a.label}
                ariaKind="action"
                locked={
                  !a.classes.includes(cls)
                    ? a.classes.includes('maker') && a.classes.length === 1
                      ? 'For maker bots only'
                      : 'Not for this bot class'
                    : open(a.tier)
                      ? null
                      : unlockText(a.tier)
                }
                onAdd={() => onAdd({ kind: 'act', a: a.id })}
              />
            ))}
          </div>
        </section>
        {GROUPS.map((g) => {
          const items = SENSORS.filter((x) => x.group === g.id);
          if (!items.length) return null;
          return (
            <section className="part-group" key={g.id} aria-label={g.label}>
              <h4>{g.label}</h4>
              <div className="part-grid">
                {items.map((x) => (
                  <Tile
                    key={x.id}
                    id={x.id}
                    kind="check"
                    label={x.label}
                    ariaKind="condition"
                    locked={open(x.tier) ? null : unlockText(x.tier)}
                    onAdd={() => onAdd({ kind: 'if', s: { id: x.id }, op: '>', rhs: { c: '0' }, ch: [] })}
                  />
                ))}
              </div>
            </section>
          );
        })}
        <section className="part-group" aria-label="Logic">
          <h4>Logic</h4>
          <div className="part-grid">
            <Tile
              id="chance"
              kind="logic"
              label="Chance"
              ariaKind="logic"
              locked={open(LOGIC_TIER) ? null : unlockText(LOGIC_TIER)}
              onAdd={() => onAdd({ kind: 'chance', p: '50', ch: [] })}
            />
            <Tile
              id="memory"
              kind="logic"
              label="Memory"
              ariaKind="logic"
              locked={open(LOGIC_TIER) ? null : unlockText(LOGIC_TIER)}
              onAdd={() => onAdd({ kind: 'mem', scope: 'unit', slot: 0, op: 'add', v: 1 })}
            />
          </div>
        </section>
      </div>
    </aside>
  );
}
