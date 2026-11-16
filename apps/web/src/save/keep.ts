/**
 * Where the saved game is kept: one entry in the browser's own store (IndexedDB, through idb-keyval),
 * and beside it the saves that were put aside.
 *
 * Nothing the player made is thrown away unseen. A save that could not be read, one that lost a part
 * when it was read, and a game that is about to be replaced are each kept as they were under ASIDE
 * first: the last few of them, newest first.
 *
 * The game is written by a keeper (makeKeeper): a moment after each change, and at once when the page
 * is hidden or closed. It never fails quietly. A write the browser refuses is reported, with the
 * browser's own words, and tried again with the next change. And it never writes over a newer game:
 * every writing of the save carries a counter one higher than the last, so a window that finds a
 * higher number than its own knows another tab or window has saved since, stops writing, and reports
 * that for the player to choose which game to keep.
 */
import { createStore, get, update } from 'idb-keyval';
import type { Saved } from '../store.ts';
import { stamp } from './read.ts';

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

/**
 * The browser's store, opened once and kept open: idb-keyval's own database and table, under their
 * usual names. A page that is closing has no time left to open it.
 */
let shelf: ReturnType<typeof createStore> | null = null;
const theShelf = () => {
  shelf ??= createStore('keyval-store', 'keyval');
  return shelf;
};

/** Whatever the browser holds under the saved game's key: undefined when it holds nothing. */
export function readKept(): Promise<unknown> {
  return get(KEY, theShelf());
}

/**
 * Write in one step and have the browser commit it at once, without waiting to hear back. It is all a
 * closing page can still do: a write that waits for an answer is dropped when the page goes.
 */
function putNow(key: string, value: unknown): Promise<void> {
  return theShelf()('readwrite', (store) => {
    const tx = store.transaction;
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
    store.put(value, key);
    // Older browsers have no commit: there the write is made if the page lasts long enough.
    tx.commit?.();
    return done;
  });
}

/** Keep a save as it is under ASIDE. Says whether that worked: a browser can refuse to store anything. */
export async function putAside(save: unknown, why: AsideWhy): Promise<boolean> {
  try {
    await update(
      ASIDE,
      (old: unknown) =>
        [
          { at: new Date().toISOString(), why, save } satisfies Aside,
          ...(Array.isArray(old) ? old : []),
        ].slice(0, ASIDE_MAX),
      theShelf(),
    );
    return true;
  } catch {
    return false;
  }
}

/** Kept for one loading of the page: what the game says once it has opened again. */
const TOLD = 'tickerbots/told';

/** Leave word for the page's next loading: the game it opens on was put there from a file. */
export function tellNext(what: 'copy'): void {
  try {
    sessionStorage.setItem(TOLD, what);
  } catch {
    // No session storage: the game opens without the one line that says what happened.
  }
}

/** The word that was left for this loading of the page, taken so that it is said once. */
export function takeTold(): string | null {
  try {
    const what = sessionStorage.getItem(TOLD);
    if (what !== null) sessionStorage.removeItem(TOLD);
    return what;
  } catch {
    return null;
  }
}

/** The saves that were put aside, newest first. */
export async function readAside(): Promise<Aside[]> {
  const kept: unknown = await get(ASIDE, theShelf());
  return Array.isArray(kept) ? (kept as Aside[]) : [];
}

/** How saving stands, for the player to be told. */
export interface SaveHealth {
  /** Why the last try to save failed, in the browser's own words. Null while saving works. */
  failed: string | null;
  /**
   * This window is not writing its game: another tab or window has saved a newer one (`tab`), or the
   * browser holds a save from a newer copy of the game (`newer`). Null while this window's game is
   * the one being saved.
   */
  held: 'tab' | 'newer' | null;
}

export const SAVING: SaveHealth = { failed: null, held: null };

export interface Keeper {
  /** The game has changed: it is written a moment from now. */
  touch(): void;
  /**
   * Write now whatever is waiting to be written. `leaving` is for a page that is closing, where a
   * write has to be a single step to be made at all.
   */
  flush(leaving?: boolean): Promise<void>;
  /** Try once more to write the game, after a write that failed. */
  retry(): Promise<void>;
  /** What this window opened with: the save's counter, and a reason not to write over it, if any. */
  opened(rev: number, held?: SaveHealth['held']): void;
  /** Saving cannot work here: the browser would not even read the save. */
  refused(err: unknown): void;
  /** Another window says it has written the save with this counter. */
  heard(rev: unknown): void;
  /** This window's game is the one to keep: write it over whatever is there. */
  takeOver(): Promise<void>;
  /**
   * Put another game in this one's place and stop writing: the page is about to be loaded again on
   * it. Null leaves no saved game at all. Says whether it was written.
   */
  replace(game: Saved | null): Promise<boolean>;
  /** Write when the page is hidden or closed, and hear of other windows' writes. */
  listen(): void;
}

/** The counter a save carries: 0 for one that has none, or for nothing at all. */
function revOf(kept: unknown): number {
  const rev = typeof kept === 'object' && kept !== null ? (kept as { rev?: unknown }).rev : 0;
  return Number.isSafeInteger(rev) && (rev as number) > 0 ? (rev as number) : 0;
}

/** What went wrong, in the browser's own words. */
function wordsOf(err: unknown): string {
  const e = err as { message?: unknown; name?: unknown } | null;
  const said = typeof e?.message === 'string' && e.message.trim() !== '' ? e.message : e?.name;
  return typeof said === 'string' && said.trim() !== '' ? said.trim() : 'the browser gave no reason';
}

/** The name other windows of the game listen on. */
const CHANNEL = 'tickerbots/save';

export function makeKeeper(opts: {
  /** The game to save, read at the moment it is written. */
  game: () => Saved;
  /** Hears whenever saving stops or starts working, or is held or let go. */
  report: (health: SaveHealth) => void;
  /** How long a change waits to be written, so that a burst of them is one write. */
  wait?: number;
}): Keeper {
  const wait = opts.wait ?? 250;
  let rev = 0;
  let health: SaveHealth = SAVING;
  /** The game has changed since it was last written. */
  let waiting = false;
  /** The page is about to be loaded again on another game: nothing more is written from here. */
  let shut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let channel: BroadcastChannel | null = null;
  let listening = false;

  const say = (next: Partial<SaveHealth>) => {
    const now = { ...health, ...next };
    if (now.failed === health.failed && now.held === health.held) return;
    health = now;
    opts.report(now);
  };
  /** Tell the other windows of a writing. A window that cannot be told finds out at its next write. */
  const tell = () => {
    try {
      channel?.postMessage({ rev });
    } catch {
      // A closed channel: nothing to tell.
    }
  };

  /**
   * Write the game. `over` writes whatever is there over; `blind` writes in one step, without first
   * looking at what is there.
   */
  const write = async (how: { over?: boolean; blind?: boolean } = {}): Promise<void> => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (shut || (health.held !== null && !how.over)) return;
    waiting = false;
    const game = opts.game();
    let newer = false;
    try {
      if (how.blind) {
        rev += 1;
        await putNow(KEY, stamp(game, rev));
      } else {
        // One step for the browser: nothing else can write between the look and the write.
        await update(
          KEY,
          (old: unknown) => {
            const there = revOf(old);
            if (!how.over && there > rev) {
              newer = true;
              return old;
            }
            rev = Math.max(there, rev) + 1;
            return stamp(game, rev);
          },
          theShelf(),
        );
      }
    } catch (err) {
      waiting = true;
      say({ failed: wordsOf(err) });
      return;
    }
    if (newer) {
      waiting = true;
      say({ held: 'tab' });
      return;
    }
    say({ failed: null, held: null });
    tell();
  };

  const keeper: Keeper = {
    touch() {
      waiting = true;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void write(), wait);
    },
    flush(leaving = false) {
      return waiting ? write({ blind: leaving }) : Promise.resolve();
    },
    retry() {
      return write();
    },
    opened(n, held = null) {
      rev = n;
      say({ held });
    },
    refused(err) {
      say({ failed: wordsOf(err) });
    },
    heard(n) {
      if (typeof n === 'number' && n > rev && health.held === null && !shut) say({ held: 'tab' });
    },
    takeOver() {
      return write({ over: true });
    },
    async replace(game) {
      if (timer) clearTimeout(timer);
      timer = null;
      try {
        await update(
          KEY,
          (old: unknown) => {
            rev = Math.max(revOf(old), rev) + 1;
            // A game with nothing in it still carries the counter, so that no other window writes its
            // own game back over the empty one unasked.
            return stamp(game ?? ({ drafts: {}, versions: {}, progress: {} } satisfies Saved), rev);
          },
          theShelf(),
        );
      } catch (err) {
        say({ failed: wordsOf(err) });
        return false;
      }
      shut = true;
      tell();
      return true;
    },
    listen() {
      if (listening || typeof window === 'undefined') return;
      listening = true;
      // A change made in the last moment before the page goes is written, not lost with the wait.
      window.addEventListener('pagehide', () => void keeper.flush(true));
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') void keeper.flush();
      });
      if (typeof BroadcastChannel === 'undefined') return;
      channel = new BroadcastChannel(CHANNEL);
      channel.addEventListener('message', (e) => keeper.heard((e.data as { rev?: unknown } | null)?.rev));
    },
  };
  return keeper;
}
