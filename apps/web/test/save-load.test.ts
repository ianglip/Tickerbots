/**
 * Opening the game on whatever the browser kept (store.ts, loadSaved): today's saves load as they are,
 * a save that cannot be read is put aside and the game starts empty, and the player is told once.
 * The browser's store is stood in for by a list in memory.
 */
import { LEVELS, starterLoadout } from '@tb/content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const kept = vi.hoisted(() => new Map<string, unknown>());
/** What the browser's store says when it refuses, or null while it works. */
const refuse = vi.hoisted(() => ({ with: null as Error | null }));

vi.mock('idb-keyval', () => {
  const go = () => {
    if (refuse.with) throw refuse.with;
  };
  return {
    get: async (key: string) => {
      go();
      return structuredClone(kept.get(key));
    },
    createStore: () => () => Promise.reject(new Error('no page is closing in these tests')),
    update: async (key: string, next: (old: unknown) => unknown) => {
      go();
      kept.set(key, structuredClone(next(structuredClone(kept.get(key)))));
    },
  };
});

const { ASIDE, KEY } = await import('../src/save/keep.ts');
const { SAVE_VERSION } = await import('../src/save/read.ts');
const { keepThisGame, loadSaved, useStore } = await import('../src/store.ts');

const EMPTY = useStore.getState();
const L1 = starterLoadout(LEVELS[0]!).bots[0]!.playbook;
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** A game as it was saved before saves were numbered. */
const OLD = {
  drafts: { L1: { ...copy(L1), name: 'Mine' } },
  versions: { L1: [copy(L1)] },
  setups: {},
  progress: { L1: [true, true, false] },
  tutorialSeen: true,
  musicMuted: true,
  resume: { kind: 'level', id: 'L1' },
};

/** Let the save that waits a moment be written. */
const settle = () => vi.advanceTimersByTimeAsync(1000);

beforeEach(() => {
  vi.useFakeTimers();
  kept.clear();
  refuse.with = null;
  useStore.setState(EMPTY, true);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('opening the game', () => {
  it('starts empty and says nothing when the browser holds no save', async () => {
    await loadSaved(false);
    const s = useStore.getState();
    expect(s.ready).toBe(true);
    expect(s.drafts).toEqual({});
    expect(s.loadNote).toBeNull();
    expect(kept.has(ASIDE)).toBe(false);
  });

  it('loads a save from before saves were numbered as it is, and says nothing', async () => {
    kept.set(KEY, copy(OLD));
    await loadSaved(false);
    const s = useStore.getState();
    expect(s.drafts).toEqual(OLD.drafts);
    expect(s.versions).toEqual(OLD.versions);
    expect(s.progress).toEqual(OLD.progress);
    expect(s.musicMuted).toBe(true);
    expect(s.levelId).toBe('L1');
    expect(s.loadNote).toBeNull();
    expect(kept.has(ASIDE)).toBe(false);
    // Loading writes nothing: the save is as it was until the player changes something.
    await settle();
    expect(kept.get(KEY)).toEqual(OLD);
  });

  it('numbers the save the next time it is written', async () => {
    kept.set(KEY, copy(OLD));
    await loadSaved(false);
    useStore.getState().setMusicMuted(false);
    await settle();
    expect(kept.get(KEY)).toMatchObject({
      version: SAVE_VERSION,
      playbooks: 1,
      rev: 1,
      drafts: OLD.drafts,
      progress: OLD.progress,
      musicMuted: false,
    });
  });

  it.each([
    ['text that is no save', 'a saved game, once'],
    ['a save with nothing of a game in it', { hello: 'there' }],
  ])('puts %s aside, starts empty and tells the player once', async (_name, broken) => {
    kept.set(KEY, broken);
    await loadSaved(false);
    const s = useStore.getState();
    expect(s.ready).toBe(true);
    expect(s.drafts).toEqual({});
    expect(s.progress).toEqual({});
    expect(s.loadNote).toEqual({ kind: 'unreadable', dropped: [], aside: true });
    const aside = kept.get(ASIDE) as { why: string; save: unknown; at: string }[];
    expect(aside).toHaveLength(1);
    expect(aside[0]).toMatchObject({ why: 'unreadable', save: broken });
    expect(Number.isNaN(Date.parse(aside[0]!.at))).toBe(false);

    // The empty game takes the old save's place, so the next visit has nothing to say.
    await settle();
    expect(kept.get(KEY)).toMatchObject({ version: SAVE_VERSION, drafts: {}, progress: {} });
    useStore.setState(EMPTY, true);
    await loadSaved(false);
    expect(useStore.getState().loadNote).toBeNull();
    expect(kept.get(ASIDE)).toHaveLength(1);
  });

  it('puts a save from a newer copy of the game aside and says which it is', async () => {
    const newer = { ...copy(OLD), version: SAVE_VERSION + 1 };
    kept.set(KEY, newer);
    await loadSaved(false);
    expect(useStore.getState().drafts).toEqual({});
    expect(useStore.getState().loadNote).toEqual({ kind: 'newer', dropped: [], aside: true });
    expect(kept.get(ASIDE)).toMatchObject([{ why: 'newer', save: newer }]);
    // It is left where it is: reloading the page may bring the copy of the game that can read it.
    expect(useStore.getState().saving).toEqual({ failed: null, held: 'newer' });
    useStore.getState().setMusicMuted(true);
    await settle();
    expect(kept.get(KEY)).toEqual(newer);
    // Until the player starts a game here.
    await keepThisGame();
    expect(useStore.getState().saving).toEqual({ failed: null, held: null });
    expect(kept.get(KEY)).toMatchObject({ version: SAVE_VERSION, musicMuted: true });
    expect((kept.get(ASIDE) as { why: string }[]).map((a) => a.why)).toEqual(['replaced', 'newer']);
  });

  it('plays on and says so when the browser will not open its store', async () => {
    refuse.with = new DOMException('The operation is insecure.', 'SecurityError');
    await loadSaved(false);
    const s = useStore.getState();
    expect(s.ready).toBe(true);
    expect(s.drafts).toEqual({});
    expect(s.loadNote).toBeNull();
    expect(s.saving).toEqual({ failed: 'The operation is insecure.', held: null });
    // A change is still tried, and the day the store works again the game is saved and says so.
    useStore.getState().setMusicMuted(true);
    await settle();
    expect(kept.has(KEY)).toBe(false);
    refuse.with = null;
    useStore.getState().setMusicMuted(false);
    await settle();
    expect(useStore.getState().saving).toEqual({ failed: null, held: null });
    expect(kept.get(KEY)).toMatchObject({ version: SAVE_VERSION, musicMuted: false });
  });

  it('does not write over a game another tab or window saved after this one opened', async () => {
    kept.set(KEY, { ...copy(OLD), version: SAVE_VERSION, rev: 4 });
    await loadSaved(false);
    const theirs = { ...copy(OLD), version: SAVE_VERSION, rev: 5, musicMuted: false };
    kept.set(KEY, theirs);
    useStore.getState().setBoard({ compact: true });
    await settle();
    expect(kept.get(KEY)).toEqual(theirs);
    expect(useStore.getState().saving).toEqual({ failed: null, held: 'tab' });
    // "Keep this game instead": theirs is put aside as it is, and this one is the newest.
    await keepThisGame();
    expect(kept.get(KEY)).toMatchObject({ rev: 6, musicMuted: true, board: { compact: true } });
    expect(kept.get(ASIDE)).toMatchObject([{ why: 'replaced', save: theirs }]);
    expect(useStore.getState().saving).toEqual({ failed: null, held: null });
  });

  it('loads the rest of a save that has a bad part, keeps the whole of it aside, and says what was left out', async () => {
    const bad = copy(OLD) as typeof OLD & { drafts: Record<string, unknown> };
    bad.drafts.L2 = { v: 1, id: 'x', name: 'Broken', cls: 'scalper', root: 'n0', nodes: {} };
    kept.set(KEY, copy(bad));
    await loadSaved(false);
    const s = useStore.getState();
    expect(s.drafts).toEqual(OLD.drafts);
    expect(s.progress).toEqual(OLD.progress);
    expect(s.loadNote).toEqual({
      kind: 'dropped',
      dropped: [{ what: 'playbook', many: 'playbooks', n: 1 }],
      aside: true,
    });
    expect(kept.get(ASIDE)).toMatchObject([{ why: 'dropped', save: bad }]);
    // Told once: what loaded is written back, and reads cleanly from then on.
    await settle();
    expect((kept.get(KEY) as { drafts: object }).drafts).toEqual(OLD.drafts);
    useStore.setState(EMPTY, true);
    await loadSaved(false);
    expect(useStore.getState().loadNote).toBeNull();
    // The note is put away when the player says so.
    useStore.setState({ loadNote: { kind: 'unreadable', dropped: [], aside: false } });
    useStore.getState().dismissLoadNote();
    expect(useStore.getState().loadNote).toBeNull();
  });

  it('keeps no more than the last three saves it put aside', async () => {
    for (const n of [1, 2, 3, 4]) {
      kept.set(KEY, `broken ${n}`);
      useStore.setState(EMPTY, true);
      await loadSaved(false);
    }
    expect((kept.get(ASIDE) as { save: string }[]).map((a) => a.save)).toEqual([
      'broken 4',
      'broken 3',
      'broken 2',
    ]);
  });
});
