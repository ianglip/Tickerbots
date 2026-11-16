/**
 * A copy of the game in a file: one JSON file that holds the whole saved game with its version, to
 * keep, or to carry to another browser. A file is read back through the same checks as the browser's
 * own save (read.ts), and only a file this game wrote is taken for one.
 *
 * The file is made and read in the page: nothing is sent anywhere. Saving is a download of a Blob and
 * loading is a file the player picks, which the hosted build's headers allow.
 */
import { BUILD } from '../version.ts';
import { type ReadSave, readSave } from './read.ts';

/** What a copy of the game says it is, so that any other JSON file is refused. */
const APP = 'tickerbots';
const KIND = 'saved game';
/** No saved game is anywhere near this big: a file past it is not read at all. */
export const FILE_MAX = 32 * 1024 * 1024;

export interface SaveFile {
  app: typeof APP;
  kind: typeof KIND;
  /** When the copy was made, as an ISO date and time. */
  at: string;
  /** The copy of the game that made it (version.ts). */
  build: string;
  /** The saved game as the browser keeps it, its version inside it. */
  save: unknown;
}

/** The words of a file holding this saved game. */
export function toFile(save: unknown, at: Date = new Date()): string {
  const file: SaveFile = { app: APP, kind: KIND, at: at.toISOString(), build: BUILD.hash, save };
  return JSON.stringify(file);
}

/** "tickerbots-game-2026-11-16.json": the day in the name, so that copies sort by age. */
export function fileName(at: Date = new Date()): string {
  return `tickerbots-game-${at.toISOString().slice(0, 10)}.json`;
}

export type FromFile =
  | {
      ok: true;
      /** The game in the file, checked, with what was left out of it. */
      read: Extract<ReadSave, { ok: true }>;
      /** When the copy was made, or null when the file does not say. */
      at: string | null;
    }
  | {
      ok: false;
      /** Why the file was not taken, as a sentence for the player. */
      why: string;
    };

const NOT_ONE = 'That file is not a copy of a Tickerbots game.';

/** Read the words of a file as a copy of the game. Never throws. */
export function fromFile(text: string): FromFile {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    return { ok: false, why: NOT_ONE };
  }
  if (typeof file !== 'object' || file === null || Array.isArray(file)) return { ok: false, why: NOT_ONE };
  const f = file as Partial<SaveFile>;
  if (f.app !== APP || f.kind !== KIND) return { ok: false, why: NOT_ONE };
  let read: ReadSave;
  try {
    read = readSave(f.save);
  } catch {
    return { ok: false, why: NOT_ONE };
  }
  if (!read.ok) {
    return {
      ok: false,
      why:
        read.why === 'newer'
          ? 'That copy was made by a newer copy of the game than this one. Reload the page to get the newest game, then load the file again.'
          : 'That file says it is a copy of a Tickerbots game, but the game in it could not be read.',
    };
  }
  const at = typeof f.at === 'string' && !Number.isNaN(Date.parse(f.at)) ? f.at : null;
  return { ok: true, read, at };
}

/** Hand the player a file to save. */
export function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  // The browser has the file by now; the address is given back.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
