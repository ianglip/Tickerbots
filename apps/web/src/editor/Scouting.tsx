/** Who you will face, what gives them away, and (once you have earned a star here) how they think. */
import { RIVAL_BY_ID } from '@tb/content';
import { useState } from 'react';
import { TreeView } from './TreeView.tsx';

export function Scouting({ rivals, unlocked }: { rivals: string[]; unlocked: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  if (rivals.length === 0) return null;
  const shown = open ? RIVAL_BY_ID.get(open) : null;
  return (
    <section className="scouting tool-card" aria-label="Scouting report">
      <header className="tool-head">
        <h4 className="tool-name">Scouting report</h4>
      </header>
      <ul className="rival-list">
        {rivals.map((id) => {
          const r = RIVAL_BY_ID.get(id)!;
          return (
            <li key={id}>
              <strong className="rival-name">{r.name}</strong>
              <span className="tell">{r.tell}</span>
              {unlocked && (
                <button
                  type="button"
                  className="btn btn-quiet"
                  aria-expanded={open === id}
                  onClick={() => setOpen(open === id ? null : id)}
                >
                  {open === id ? 'Hide their playbook' : 'Read their playbook'}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {!unlocked && <p className="tool-headline">Earn a star here to read their playbooks.</p>}
      {shown && (
        <div className="tree-pane rival-tree">
          <TreeView pb={shown.playbook} />
        </div>
      )}
    </section>
  );
}
