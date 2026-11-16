/**
 * Writing the saved game (src/save/keep.ts): a moment after a change and at once when the page goes,
 * never failing quietly, and never over a newer game that another tab or window has saved. The
 * browser's store is stood in for by a list in memory that can be told to refuse.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaveHealth } from '../src/save/keep.ts';
import type { Saved } from '../src/store.ts';

const shelf = vi.hoisted(() => ({
  kept: new Map<string, unknown>(),
  /** What the store says when it refuses, or null while it works. */
  refuse: null as Error | null,
  /** The calls made, by name. */
  calls: [] as string[],
}));

vi.mock('idb-keyval', () => {
  const go = (name: string) => {
    shelf.calls.push(name);
    if (shelf.refuse) throw shelf.refuse;
  };
  return {
    get: async (key: string) => {
      go('get');
      return structuredClone(shelf.kept.get(key));
    },
    // The store a closing page writes to in one step (keep.ts, putNow): a put, committed at once.
    createStore: () => async (_mode: string, use: (store: unknown) => Promise<void>) => {
      go('put');
      const tx = {
        oncomplete: null as (() => void) | null,
        commit: () => queueMicrotask(() => tx.oncomplete?.()),
      };
      return use({
        transaction: tx,
        put: (value: unknown, key: string) => shelf.kept.set(key, structuredClone(value)),
      });
    },
    update: async (key: string, next: (old: unknown) => unknown) => {
      go('update');
      shelf.kept.set(key, structuredClone(next(structuredClone(shelf.kept.get(key)))));
    },
  };
});

const { KEY, makeKeeper } = await import('../src/save/keep.ts');
const { SAVE_VERSION } = await import('../src/save/read.ts');

const game = (name: string): Saved => ({
  drafts: {},
  versions: {},
  progress: { [name]: [true, false, false] },
});
const stored = () => shelf.kept.get(KEY) as (Saved & { rev: number; version: number }) | undefined;

/** A keeper on a game that can be changed, with everything it reported. */
function keeperOn(first = 'L1') {
  const said: SaveHealth[] = [];
  const state = { game: game(first) };
  const keeper = makeKeeper({ game: () => state.game, report: (h) => said.push(h), wait: 250 });
  return { keeper, said, state };
}

beforeEach(() => {
  vi.useFakeTimers();
  shelf.kept.clear();
  shelf.refuse = null;
  shelf.calls.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the keeper of the saved game', () => {
  it('writes a moment after a change, once for a burst of them, with the save’s numbers on', async () => {
    const { keeper, said, state } = keeperOn();
    keeper.touch();
    keeper.touch();
    state.game = game('L2');
    keeper.touch();
    expect(stored()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(249);
    expect(stored()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(stored()).toEqual({ ...game('L2'), version: SAVE_VERSION, playbooks: 1, rev: 1 });
    expect(shelf.calls).toEqual(['update']);
    // Saving that works is not news.
    expect(said).toEqual([]);
    keeper.touch();
    await vi.advanceTimersByTimeAsync(250);
    expect(stored()!.rev).toBe(2);
  });

  it('writes at once when the page is hidden or closed, and only if something waits', async () => {
    const { keeper, state } = keeperOn();
    await keeper.flush();
    expect(shelf.calls).toEqual([]);
    keeper.touch();
    state.game = game('L3');
    await keeper.flush();
    expect(stored()).toMatchObject({ progress: game('L3').progress, rev: 1 });
    // The wait that was under way writes nothing more.
    await vi.advanceTimersByTimeAsync(1000);
    expect(shelf.calls).toEqual(['update']);

    // A closing page writes in one step: a look first and a write after would never get its second half.
    keeper.touch();
    state.game = game('L4');
    await keeper.flush(true);
    expect(shelf.calls).toEqual(['update', 'put']);
    expect(stored()).toMatchObject({ progress: game('L4').progress, rev: 2 });
  });

  it('says so when the browser refuses a write, tries again, and says when it works', async () => {
    const { keeper, said } = keeperOn();
    shelf.refuse = new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    keeper.touch();
    await vi.advanceTimersByTimeAsync(250);
    expect(said).toEqual([{ failed: 'The quota has been exceeded.', held: null }]);
    expect(stored()).toBeUndefined();

    // Still refused: said once, not at every try.
    await keeper.retry();
    expect(said).toHaveLength(1);
    // The page going tries again too, since the game is still waiting to be written.
    await keeper.flush();
    expect(shelf.calls).toEqual(['update', 'update', 'update']);

    shelf.refuse = null;
    await keeper.retry();
    expect(said).toEqual([
      { failed: 'The quota has been exceeded.', held: null },
      { failed: null, held: null },
    ]);
    expect(stored()).toMatchObject({ rev: 1 });
  });

  it('gives a reason even when the browser gives none', async () => {
    const { keeper, said } = keeperOn();
    keeper.refused(new DOMException('', 'SecurityError'));
    keeper.refused({});
    keeper.refused(null);
    expect(said.map((h) => h.failed)).toEqual(['SecurityError', 'the browser gave no reason']);
  });

  it('does not write over a newer game from another tab or window', async () => {
    const mine = keeperOn('mine');
    mine.keeper.opened(3);
    // Another window, which opened on the same save, has written twice since.
    const theirs = { ...game('theirs'), version: SAVE_VERSION, playbooks: 1, rev: 5 };
    shelf.kept.set(KEY, theirs);

    mine.keeper.touch();
    await vi.advanceTimersByTimeAsync(250);
    expect(stored()).toEqual(theirs);
    expect(mine.said).toEqual([{ failed: null, held: 'tab' }]);

    // Held: nothing is written from here, by a change or by the page going.
    mine.keeper.touch();
    await vi.advanceTimersByTimeAsync(250);
    await mine.keeper.flush();
    await mine.keeper.flush(true);
    await mine.keeper.retry();
    expect(stored()).toEqual(theirs);

    // Until the player says this is the game to keep: then it is the newest.
    await mine.keeper.takeOver();
    expect(stored()).toMatchObject({ progress: game('mine').progress, rev: 6 });
    expect(mine.said).toEqual([
      { failed: null, held: 'tab' },
      { failed: null, held: null },
    ]);
    mine.keeper.touch();
    await vi.advanceTimersByTimeAsync(250);
    expect(stored()!.rev).toBe(7);
  });

  it('two keepers on one save: the second to write is the one that is held', async () => {
    const a = keeperOn('a');
    const b = keeperOn('b');
    a.keeper.touch();
    await vi.advanceTimersByTimeAsync(250);
    b.keeper.touch();
    await vi.advanceTimersByTimeAsync(250);
    expect(stored()).toMatchObject({ progress: game('a').progress, rev: 1 });
    expect(a.said).toEqual([]);
    expect(b.said).toEqual([{ failed: null, held: 'tab' }]);
  });

  it('is held as soon as another window says it has written', async () => {
    const { keeper, said } = keeperOn();
    keeper.opened(4);
    keeper.heard(4);
    keeper.heard(3);
    keeper.heard('5');
    keeper.heard(undefined);
    expect(said).toEqual([]);
    keeper.heard(5);
    keeper.heard(6);
    expect(said).toEqual([{ failed: null, held: 'tab' }]);
    keeper.touch();
    await vi.advanceTimersByTimeAsync(250);
    expect(shelf.calls).toEqual([]);
  });

  it('leaves a save from a newer copy of the game alone until the player starts a game here', async () => {
    const newer = { drafts: {}, progress: {}, version: SAVE_VERSION + 1, rev: 9 };
    shelf.kept.set(KEY, newer);
    const { keeper, said } = keeperOn();
    keeper.opened(0, 'newer');
    expect(said).toEqual([{ failed: null, held: 'newer' }]);
    keeper.touch();
    await vi.advanceTimersByTimeAsync(250);
    await keeper.flush(true);
    expect(stored()).toEqual(newer);
    await keeper.takeOver();
    expect(stored()).toMatchObject({ version: SAVE_VERSION, rev: 10 });
    expect(said.at(-1)).toEqual({ failed: null, held: null });
  });

  it('puts another game in this one’s place, then writes nothing more', async () => {
    const { keeper, state } = keeperOn('old');
    keeper.opened(2);
    shelf.kept.set(KEY, { ...game('old'), version: SAVE_VERSION, rev: 2 });
    keeper.touch();
    expect(await keeper.replace(game('from a file'))).toBe(true);
    expect(stored()).toMatchObject({ progress: game('from a file').progress, version: SAVE_VERSION, rev: 3 });
    // The page is about to load again on the new game: its old one must not be written back.
    state.game = game('old, changed');
    keeper.touch();
    await vi.advanceTimersByTimeAsync(1000);
    await keeper.flush();
    await keeper.flush(true);
    await keeper.takeOver();
    expect(stored()).toMatchObject({ progress: game('from a file').progress, rev: 3 });
  });

  it('leaves an empty game with the next counter when asked to start again', async () => {
    const { keeper } = keeperOn();
    keeper.opened(7);
    shelf.kept.set(KEY, { ...game('old'), version: SAVE_VERSION, rev: 7 });
    expect(await keeper.replace(null)).toBe(true);
    expect(stored()).toEqual({
      drafts: {},
      versions: {},
      progress: {},
      version: SAVE_VERSION,
      playbooks: 1,
      rev: 8,
    });
  });

  it('says so, and carries on, when another game cannot be put in place', async () => {
    const { keeper, said } = keeperOn();
    shelf.refuse = new Error('The store is closed.');
    expect(await keeper.replace(game('x'))).toBe(false);
    expect(said).toEqual([{ failed: 'The store is closed.', held: null }]);
    shelf.refuse = null;
    keeper.touch();
    await vi.advanceTimersByTimeAsync(250);
    expect(stored()).toMatchObject({ rev: 1 });
  });
});
