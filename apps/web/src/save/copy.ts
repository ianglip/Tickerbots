/**
 * What the game does with a copy of itself in a file (file.ts): hand the player one, and take one in
 * the place of the game in this browser. The options offer both, and the crash screen offers the first.
 */
import { keeper, type Saved, savedNow, useStore } from '../store.ts';
import { download, fileName, toFile } from './file.ts';
import { putAside, readAside, readKept, tellNext } from './keep.ts';
import { stamp } from './read.ts';

/**
 * Save a copy of the game to a file. It is the game as it stands in this page; when the game never got
 * as far as loading (the crash screen can be up before it has), it is whatever the browser holds.
 * Returns the file's name, or null when there is no game to copy.
 */
export async function saveCopy(): Promise<string | null> {
  let save: unknown;
  if (useStore.getState().ready) save = stamp(savedNow(), 0);
  else {
    try {
      save = await readKept();
    } catch {
      save = undefined;
    }
  }
  if (save === undefined) return null;
  const name = fileName();
  download(name, toFile(save));
  return name;
}

/**
 * Save to a file the game that was last put aside (keep.ts): the save that could not be read, or the
 * one that lost a part, exactly as it was found. Returns the file's name, or null when there is none.
 */
export async function saveAsideCopy(): Promise<string | null> {
  let aside: Awaited<ReturnType<typeof readAside>>;
  try {
    aside = await readAside();
  } catch {
    return null;
  }
  const last = aside[0];
  if (!last) return null;
  const name = fileName(new Date(last.at)).replace('game', 'game-as-found');
  download(name, toFile(last.save, new Date(last.at)));
  return name;
}

/**
 * Put a game in the place of the one in this browser, then load the page again on it: the surest way
 * for every screen to start from the new game. `game` is one that was read and checked (file.ts), or
 * null for an empty game. The game that was there is put aside first. Returns false, with the page
 * left as it is, when the browser would not store the new game.
 */
export async function replaceGame(game: Saved | null): Promise<boolean> {
  try {
    const there = await readKept();
    if (there !== undefined) await putAside(there, game ? 'replaced' : 'emptied');
  } catch {
    // The write below says what is wrong with the browser's store.
  }
  if (!(await keeper.replace(game))) return false;
  if (game) tellNext('copy');
  window.location.reload();
  return true;
}
