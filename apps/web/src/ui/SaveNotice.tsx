/**
 * What the player has to be told about their saved game, as a small strip at the foot of the window:
 * quiet, and there until it is put away or is no longer true. It says when the save the game opened
 * with could not be read or lost a part, when the browser refuses to save the game, and when another
 * tab or window has saved a newer one.
 *
 * The strip is never locked by a lesson (`data-lesson-free`, guide/lock.ts): nothing on it changes the
 * fund a lesson is building or where the lesson is, and a player must always be able to answer it.
 */
import { type ReactNode, useEffect, useState } from 'react';
import { saveAsideCopy, saveCopy } from '../save/copy.ts';
import type { SaveHealth } from '../save/keep.ts';
import { droppedWords } from '../save/read.ts';
import { keeper, keepThisGame, type LoadNote, useStore } from '../store.ts';
import '../styles/notice.css';

/** One thing to say, and the buttons that answer it. */
interface Line {
  id: string;
  text: string;
  acts: ReactNode;
}

/** What is said about the save the game opened with. */
export function loadWords(note: LoadNote, held = false): string {
  if (note.kind === 'copy') return 'Your game was loaded from the file, and is saved in this browser now.';
  const kept = note.aside ? ' That saved game is kept in this browser as it was found.' : '';
  if (note.kind === 'dropped') {
    return `Part of your saved game could not be read and was left out: ${droppedWords(note.dropped)}. The rest loaded as it was.${kept}`;
  }
  if (note.kind === 'newer') {
    const until = held ? ' Until then, nothing you do here is saved.' : '';
    return `The saved game in this browser was written by a newer copy of the game, and this copy cannot read it, so the game has started empty.${kept} Reload the page to get the newest copy of the game.${until}`;
  }
  return `The saved game in this browser could not be read, so the game has started empty.${kept}`;
}

/** What is said when the browser will not store the game. `why` is the browser's own word for it. */
export function failedWords(why: string): string {
  const reason = /[.!?]$/.test(why) ? why : `${why}.`;
  return `Your game could not be saved in this browser: ${reason} Until it can be, what you do here is gone when this page closes.`;
}

/** What is said in a window whose game is no longer the newest. */
export const HELD_WORDS =
  'A newer game was saved in another tab or window. What you do in this one is not being saved.';

/** One line for the options: where the game is saved, or why it is not. */
export function savedWhere(saving: SaveHealth): string {
  if (saving.held === 'tab') return 'Not being saved here: another tab or window has saved a newer game.';
  if (saving.held === 'newer') {
    return 'Not being saved here: this browser holds a game from a newer copy of the game.';
  }
  if (saving.failed !== null) return 'Not being saved: this browser would not store the game.';
  return 'Saved in this browser, on this device.';
}

const reload = () => window.location.reload();

export function SaveNotice() {
  const loadNote = useStore((s) => s.loadNote);
  const dismissLoadNote = useStore((s) => s.dismissLoadNote);
  const saving = useStore((s) => s.saving);
  /** The failure the player has put away: it stays away until saving fails another way, or works again. */
  const [hid, setHid] = useState<string | null>(null);
  /** What came of saving the game that was put aside to a file. */
  const [asideSaid, setAsideSaid] = useState<string | null>(null);
  const saveAside = () =>
    void saveAsideCopy().then((name) =>
      setAsideSaid(name ? `Saved it as ${name}.` : 'There is no such game left in this browser to save.'),
    );
  useEffect(() => {
    if (saving.failed === null) setHid(null);
  }, [saving.failed]);

  const lines: Line[] = [];
  if (saving.held === 'tab') {
    lines.push({
      id: 'held',
      text: HELD_WORDS,
      acts: (
        <>
          <button type="button" className="btn" onClick={reload}>
            Load the newer game
          </button>
          <button
            type="button"
            className="btn btn-quiet"
            title="The game saved in the other tab or window is put aside, and this one is saved in its place."
            onClick={() => void keepThisGame()}
          >
            Keep this game instead
          </button>
        </>
      ),
    });
  }
  if (loadNote) {
    const held = saving.held === 'newer';
    // The save that was put aside can be had as a file, exactly as it was found.
    const asFound = loadNote.aside && (
      <button type="button" className="btn" onClick={saveAside}>
        Save it to a file
      </button>
    );
    lines.push({
      id: 'load',
      text: `${loadWords(loadNote, held)}${asideSaid ? ` ${asideSaid}` : ''}`,
      acts: held ? (
        <>
          {asFound}
          <button type="button" className="btn" onClick={reload}>
            Reload the game
          </button>
          <button
            type="button"
            className="btn btn-quiet"
            title="The game from the newer copy stays put aside, and the game you play here is saved from now on."
            onClick={() => void keepThisGame().then(dismissLoadNote)}
          >
            Start a new game here
          </button>
        </>
      ) : (
        <>
          {asFound}
          <button type="button" className="btn btn-quiet" onClick={dismissLoadNote}>
            Close
          </button>
        </>
      ),
    });
  }
  if (saving.failed !== null && saving.failed !== hid) {
    const why = saving.failed;
    lines.push({
      id: 'failed',
      text: failedWords(why),
      acts: (
        <>
          <button type="button" className="btn" onClick={() => void keeper.retry()}>
            Try again
          </button>
          <button type="button" className="btn" onClick={() => void saveCopy()}>
            Save a copy to a file
          </button>
          <button type="button" className="btn btn-quiet" onClick={() => setHid(why)}>
            Close
          </button>
        </>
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
