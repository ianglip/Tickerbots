/**
 * The options' two buttons for a copy of the game in a file, beside Reset progress: "Save a copy to a
 * file" hands the player one JSON file with the whole saved game in it, and "Load a copy from a file"
 * reads such a file, says what is in it, and asks before it takes the place of the game in this browser
 * (save/file.ts, save/copy.ts).
 */
import { type ReactNode, useRef, useState } from 'react';
import { replaceGame, saveCopy } from '../save/copy.ts';
import { FILE_MAX, type FromFile, fromFile } from '../save/file.ts';
import { droppedWords } from '../save/read.ts';
import { plural } from './format.ts';

type Found = Extract<FromFile, { ok: true }>;

/** "16 November 2026", from the moment a copy says it was made. */
function dayOf(at: string): string {
  return new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** What a copy holds, in a sentence or two, for the player to know it is the right one. */
export function copyWords(found: Found): string {
  const { saved, dropped } = found.read;
  // A lesson's own bots are kept apart from the campaign's ("@lesson/..."): they are not counted.
  const bots = Object.keys(saved.drafts).filter((slot) => !slot.startsWith('@')).length;
  const stars = Object.values(saved.progress).reduce((n, level) => n + level.filter(Boolean).length, 0);
  const from = found.at ? `The copy was made on ${dayOf(found.at)}. It` : 'The copy';
  const lost =
    dropped.length > 0 ? ` Part of it could not be read and is left out: ${droppedWords(dropped)}.` : '';
  return `${from} holds ${plural(bots, 'bot')} and ${plural(stars, 'star')}.${lost}`;
}

/** What the options show of it. */
export interface GameCopy {
  /** The two buttons. */
  buttons: ReactNode;
  /** What came of the last press, in a sentence, or null when there is nothing to say. */
  said: string | null;
  /** The question asked before a copy takes the game's place: shown in place of the row while it is asked. */
  confirm: ReactNode | null;
  /** Put away what was said: something else has happened to the saved game since. */
  hush(): void;
}

export function useGameCopy(): GameCopy {
  /** What came of the last press, in a sentence. */
  const [said, setSaid] = useState<string | null>(null);
  /** A copy read from a file, waiting for the player's yes. */
  const [found, setFound] = useState<Found | null>(null);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  const save = async () => {
    const name = await saveCopy();
    setSaid(name ? `Saved a copy as ${name}.` : 'There is no game in this browser to copy yet.');
  };

  const read = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > FILE_MAX) {
      setSaid('That file is too big to be a copy of a Tickerbots game.');
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      setSaid('That file could not be opened.');
      return;
    }
    const got = fromFile(text);
    if (got.ok) {
      setSaid(null);
      setFound(got);
    } else setSaid(got.why);
  };

  const replace = async () => {
    if (!found) return;
    setBusy(true);
    // The page loads again on the copy. It only comes back here when the browser would not store it.
    if (!(await replaceGame(found.read.saved))) {
      setBusy(false);
      setFound(null);
      setSaid('The copy could not be put in place: this browser would not store it. Your game is as it was.');
    }
  };

  const confirm = found && (
    <div className="opt-row opt-confirm" role="alert">
      <span className="opt-text">
        <span className="opt-label">Replace your game with this copy?</span>
        <span className="opt-hint">
          {copyWords(found)} It takes the place of the game you have now, which cannot be brought back
          afterwards. To keep that one too, save a copy of it first.
        </span>
      </span>
      <span className="opt-control">
        <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void replace()}>
          Replace my game
        </button>
        <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => setFound(null)}>
          Keep mine
        </button>
      </span>
    </div>
  );
  const buttons = (
    <>
      <button
        type="button"
        className="btn"
        title="One file that holds your bots, stars, lessons and settings."
        onClick={() => void save()}
      >
        Save a copy to a file
      </button>
      <button
        type="button"
        className="btn"
        title="Put a copy you saved in the place of the game in this browser. It asks first."
        onClick={() => picker.current?.click()}
      >
        Load a copy from a file
      </button>
      <input
        ref={picker}
        type="file"
        accept=".json,application/json"
        hidden
        aria-label="A copy of your game, as a file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Emptied, so that choosing the same file again is heard.
          e.target.value = '';
          void read(file);
        }}
      />
    </>
  );
  return { buttons, said, confirm, hush: () => setSaid(null) };
}
