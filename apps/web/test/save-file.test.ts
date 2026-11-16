/**
 * A copy of the game in a file (src/save/file.ts): what the game writes it reads back whole, and
 * nothing else is taken for a saved game.
 */
import { LEVELS, starterLoadout } from '@tb/content';
import { describe, expect, it } from 'vitest';
import { fileName, fromFile, type SaveFile, toFile } from '../src/save/file.ts';
import { SAVE_VERSION, stamp } from '../src/save/read.ts';
import type { Saved } from '../src/store.ts';
import { copyWords } from '../src/ui/GameCopy.tsx';

const L1 = starterLoadout(LEVELS[0]!).bots[0]!.playbook;
const GAME: Saved = {
  drafts: { L1, L2: L1, '@first-bot/L1': L1 },
  versions: { L1: [L1] },
  progress: { L1: [true, true, false], L2: [true, false, false] },
  tutorialSeen: true,
  prefs: { backdrop: 'still', hints: true, levelHints: false, campaign: 'stocks' },
};
// Noon, so that it is the same day wherever the test runs.
const AT = new Date('2026-11-16T12:00:00Z');

describe('a copy of the game in a file', () => {
  it('is one JSON file that says what it is and holds the whole save with its version', () => {
    const file = JSON.parse(toFile(stamp(GAME, 0), AT)) as SaveFile;
    expect(file).toMatchObject({ app: 'tickerbots', kind: 'saved game', at: '2026-11-16T12:00:00.000Z' });
    expect(file.build).toBe('dev');
    expect(file.save).toMatchObject({ version: SAVE_VERSION, playbooks: 1, drafts: GAME.drafts });
    expect(fileName(AT)).toBe('tickerbots-game-2026-11-16.json');
  });

  it('reads back as the game that was saved', () => {
    const got = fromFile(toFile(stamp(GAME, 0), AT));
    if (!got.ok) throw new Error(got.why);
    expect(got.at).toBe('2026-11-16T12:00:00.000Z');
    expect(got.read.dropped).toEqual([]);
    expect(got.read.saved).toMatchObject(JSON.parse(JSON.stringify(GAME)));
    expect(copyWords(got)).toBe('The copy was made on 16 November 2026. It holds 2 bots and 3 stars.');
  });

  it('is checked as the browser’s own save is: a bad part is left out and said', () => {
    const save = { ...stamp(GAME, 0), drafts: { ...GAME.drafts, L3: { v: 1 } } };
    const got = fromFile(toFile(save, AT));
    if (!got.ok) throw new Error(got.why);
    expect(Object.keys(got.read.saved.drafts)).toEqual(['L1', 'L2', '@first-bot/L1']);
    expect(copyWords(got)).toBe(
      'The copy was made on 16 November 2026. It holds 2 bots and 3 stars. Part of it could not be read and is left out: 1 playbook.',
    );
    // A file that does not say when it was made is still a copy.
    const undated = fromFile(JSON.stringify({ app: 'tickerbots', kind: 'saved game', save: stamp(GAME, 0) }));
    if (!undated.ok) throw new Error(undated.why);
    expect(undated.at).toBeNull();
    expect(copyWords(undated)).toBe('The copy holds 2 bots and 3 stars.');
  });

  it('refuses anything that is not a copy of the game, in a sentence', () => {
    const not = 'That file is not a copy of a Tickerbots game.';
    for (const text of [
      '',
      'not json at all',
      '[]',
      'null',
      '42',
      '{}',
      JSON.stringify({ name: 'package', version: '1.0.0' }),
      // A saved game with no wrapper round it is not what the game writes.
      JSON.stringify(stamp(GAME, 0)),
      JSON.stringify({ app: 'tickerbots', kind: 'share code', save: stamp(GAME, 0) }),
    ]) {
      expect(fromFile(text), text.slice(0, 30)).toEqual({ ok: false, why: not });
    }
    expect(fromFile(JSON.stringify({ app: 'tickerbots', kind: 'saved game', save: 'gone' }))).toEqual({
      ok: false,
      why: 'That file says it is a copy of a Tickerbots game, but the game in it could not be read.',
    });
  });

  it('says so when the copy is from a newer copy of the game', () => {
    const newer = { ...stamp(GAME, 0), version: SAVE_VERSION + 1 };
    const got = fromFile(toFile(newer, AT));
    expect(got.ok).toBe(false);
    expect(!got.ok && got.why).toMatch(/^That copy was made by a newer copy of the game than this one\./);
  });
});
