/**
 * What the player has to be told about their saved game, as a small strip at the foot of the window:
 * quiet, and there until it is put away or is no longer true. It says when the save the game opened
 * with could not be read, or lost a part.
 *
 * The strip is never locked by a lesson (`data-lesson-free`, guide/lock.ts): nothing on it changes the
 * fund a lesson is building or where the lesson is, and a player must always be able to answer it.
 */
import type { ReactNode } from 'react';
import { droppedWords } from '../save/read.ts';
import { type LoadNote, useStore } from '../store.ts';
import '../styles/notice.css';

/** One thing to say, and the buttons that answer it. */
interface Line {
  id: string;
  text: string;
  acts: ReactNode;
}

/** What is said about the save the game opened with. */
export function loadWords(note: LoadNote): string {
  const kept = note.aside ? ' That saved game is kept in this browser as it was found.' : '';
  if (note.kind === 'dropped') {
    return `Part of your saved game could not be read and was left out: ${droppedWords(note.dropped)}. The rest loaded as it was.${kept}`;
  }
  if (note.kind === 'newer') {
    return `The saved game in this browser was written by a newer copy of the game, and this copy cannot read it, so the game has started empty.${kept} Reload the page to get the newest copy of the game.`;
  }
  return `The saved game in this browser could not be read, so the game has started empty.${kept}`;
}

export function SaveNotice() {
  const loadNote = useStore((s) => s.loadNote);
  const dismissLoadNote = useStore((s) => s.dismissLoadNote);

  const lines: Line[] = [];
  if (loadNote) {
    lines.push({
      id: 'load',
      text: loadWords(loadNote),
      acts: (
        <button type="button" className="btn btn-quiet" onClick={dismissLoadNote}>
          Close
        </button>
      ),
    });
  }
  if (lines.length === 0) return null;
  return (
    <aside className="save-notice pop" aria-label="About your saved game" data-lesson-free="">
      {lines.map((line) => (
        <div key={line.id} className="save-notice-line" data-note={line.id}>
          <p role="status">{line.text}</p>
          <span className="save-notice-acts">{line.acts}</span>
        </div>
      ))}
    </aside>
  );
}
