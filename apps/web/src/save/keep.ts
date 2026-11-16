/**
 * Where the saved game is kept: one entry in the browser's own store (IndexedDB, through idb-keyval),
 * and beside it the saves that were put aside.
 *
 * Nothing the player made is thrown away unseen. A save that could not be read, one that lost a part
 * when it was read, and a game that is about to be replaced are each kept as they were under ASIDE
 * first: the last few of them, newest first.
 */
import { get, update } from 'idb-keyval';

/** The saved game. (The "v1" is part of the name, not the save's version: that is inside it, save/read.ts.) */
export const KEY = 'tickerbots/v1';
export const ASIDE = 'tickerbots/aside';
/** How many saves are kept aside: an older one makes room for a newer one. */
const ASIDE_MAX = 3;

/**
 * Why a save was put aside: it could not be read, a newer copy of the game wrote it, parts of it did
 * not parse, the player loaded another game over it, or the player started again with an empty game.
 */
export type AsideWhy = 'unreadable' | 'newer' | 'dropped' | 'replaced' | 'emptied';

export interface Aside {
  /** When it was put aside, as an ISO date and time. */
  at: string;
  why: AsideWhy;
  /** The save exactly as it was found. */
  save: unknown;
}

/** Whatever the browser holds under the saved game's key: undefined when it holds nothing. */
export function readKept(): Promise<unknown> {
  return get(KEY);
}

/** Keep a save as it is under ASIDE. Says whether that worked: a browser can refuse to store anything. */
export async function putAside(save: unknown, why: AsideWhy): Promise<boolean> {
  try {
    await update(ASIDE, (old: unknown) =>
      [{ at: new Date().toISOString(), why, save } satisfies Aside, ...(Array.isArray(old) ? old : [])].slice(
        0,
        ASIDE_MAX,
      ),
    );
    return true;
  } catch {
    return false;
  }
}

/** The saves that were put aside, newest first. */
export async function readAside(): Promise<Aside[]> {
  const kept: unknown = await get(ASIDE);
  return Array.isArray(kept) ? (kept as Aside[]) : [];
}
