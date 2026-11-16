/**
 * Reading a saved game (src/save/read.ts): a good save loads unchanged, whatever its age; a part that
 * does not parse is left out and counted while the rest is kept; and only a save that is no saved game,
 * or that a newer copy of the game wrote, is refused whole.
 */
import { LEVELS, NEWSROOM, NEWSROOM_DESK, starterLoadout } from '@tb/content';
import { reader } from '@tb/desk';
import { PLAYBOOK_SCHEMA_VERSION, type Playbook } from '@tb/playbook';
import { describe, expect, it } from 'vitest';
import marks from '../src/guide/marks.json';
import {
  droppedWords,
  READ_FIELDS,
  type ReadSave,
  readPlaybook,
  readSave,
  SAVE_VERSION,
  stamp,
} from '../src/save/read.ts';
import { type Saved, savedNow } from '../src/store.ts';

type Good = Extract<ReadSave, { ok: true }>;

const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const L1 = starterLoadout(LEVELS[0]!).bots[0]!.playbook;

/** Every fund the lessons build, step by step: real playbooks and setups, as a game saves them. */
const FUNDS = Object.entries(
  marks as unknown as Record<
    string,
    { funds: { drafts: Record<string, Playbook>; setups: Record<string, unknown> }[] }
  >,
).flatMap(([lesson, m]) => m.funds.map((fund, k) => ({ space: `@${lesson}-${k}/`, fund })));

/** A full saved game as today's game writes it: no version number, every field in use. */
function fullSave(): Record<string, unknown> {
  const drafts: Record<string, unknown> = {};
  const setups: Record<string, unknown> = {};
  for (const { space, fund } of FUNDS) {
    for (const [k, pb] of Object.entries(fund.drafts)) drafts[space + k] = pb;
    for (const [k, s] of Object.entries(fund.setups)) setups[space + k] = s;
  }
  for (const level of LEVELS) {
    starterLoadout(level).bots.forEach((b, k) => {
      drafts[k === 0 ? level.id : `${level.id}#${k}`] = b.playbook;
    });
    if (level.example) drafts[`@example/${level.id}`] = level.example.loadout.bots[0]!.playbook;
  }
  setups.L10 = { accounts: ['futures', 'margin'], desk: NEWSROOM_DESK };
  setups.L9 = { accounts: ['margin'] };
  return copy({
    drafts,
    versions: { L1: [L1, L1], 'L10#1': [NEWSROOM.playbooks[1]] },
    setups,
    ran: { L1: starterLoadout(LEVELS[0]!), L10: starterLoadout(LEVELS[9]!) },
    progress: { L1: [true, false, true], L2: [false, false, false] },
    tutorialSeen: true,
    musicMuted: true,
    academy: {
      a01: { tried: ['size=10', 'size=20'], predicted: 1, passed: true },
      a02: { tried: [], passed: false },
    },
    walks: { 'first-bot': { step: 12, done: true }, 'the-pit': { step: 3, done: false } },
    hintsAt: {
      L2: { step: 4, begun: true },
      L3: { step: 0, away: true, mine: FUNDS[5]!.fund },
    },
    folds: { L1: ['n2', 'n5'] },
    myParts: [
      {
        id: 'pabc',
        name: 'My stop',
        cls: 'scalper',
        sub: {
          root: 'n2',
          nodes: {
            n2: { kind: 'if', s: { id: 'pnl_open' }, op: '<', rhs: { c: '-20' }, ch: ['n3'] },
            n3: { kind: 'act', a: 'close' },
          },
        },
      },
    ],
    board: { zoom: 0.8, grid: false, compact: true, meters: true },
    prefs: { backdrop: 'still', hints: false, levelHints: true, market: [{ id: 'price', size: 'wide' }] },
    resume: { kind: 'level', id: 'L3' },
  });
}

const good = (raw: unknown): Good => {
  const read = readSave(raw);
  if (!read.ok) throw new Error(`refused: ${read.why}`);
  return read;
};

describe('a save from before saves were numbered', () => {
  it('holds real playbooks and setups by the dozen', () => {
    expect(FUNDS.length).toBeGreaterThanOrEqual(90);
    expect(Object.keys(fullSave().drafts as object).length).toBeGreaterThanOrEqual(90);
    expect(Object.keys(fullSave().setups as object).length).toBeGreaterThanOrEqual(30);
  });

  it('loads unchanged: every part as it was saved, nothing left out', () => {
    const raw = fullSave();
    const read = good(raw);
    expect(read.from).toBe(0);
    expect(read.rev).toBe(0);
    expect(read.dropped).toEqual([]);
    expect(read.saved).toEqual(raw);
    // Not rewritten on the way: the same playbooks and setups, so the order of their fields is theirs.
    const drafts = raw.drafts as Record<string, unknown>;
    for (const [k, pb] of Object.entries(read.saved.drafts)) expect(pb, k).toBe(drafts[k]);
    const setups = raw.setups as Record<string, unknown>;
    for (const [k, s] of Object.entries(read.saved.setups ?? {})) expect(s, k).toBe(setups[k]);
    expect(JSON.stringify(read.saved)).toBe(JSON.stringify(raw));
  });

  it('reads the same once it carries the number of its shape', () => {
    const raw = fullSave();
    const numbered = stamp(copy(raw) as unknown as Saved, 7);
    expect(numbered.version).toBe(SAVE_VERSION);
    expect(numbered.playbooks).toBe(PLAYBOOK_SCHEMA_VERSION);
    const read = good(numbered);
    expect(read.from).toBe(SAVE_VERSION);
    expect(read.rev).toBe(7);
    expect(read.dropped).toEqual([]);
    expect(read.saved).toEqual(raw);
  });

  it('loads when it is as small as a save can be', () => {
    const read = good({ drafts: {}, versions: {}, progress: {} });
    expect(read.dropped).toEqual([]);
    expect(read.saved).toMatchObject({
      drafts: {},
      versions: {},
      setups: {},
      ran: {},
      progress: {},
      tutorialSeen: false,
      musicMuted: false,
      academy: {},
      walks: {},
      hintsAt: {},
      folds: {},
      myParts: [],
      board: {},
      prefs: {},
      resume: null,
    });
  });
});

describe('a part of a save that does not parse', () => {
  it('is left out and counted, and the rest is kept', () => {
    const raw = fullSave();
    const drafts = raw.drafts as Record<string, unknown>;
    const versions = raw.versions as Record<string, unknown[]>;
    // A ticket of a kind the game no longer has, a tree that names a ticket that is not there, and
    // something that is no playbook.
    drafts.L2 = { ...copy(L1), nodes: { ...copy(L1).nodes, n9: { kind: 'loop', ch: [] } } };
    const cut = copy(L1);
    (cut.nodes[cut.root] as { ch: string[] }).ch.push('gone');
    drafts.L3 = cut;
    drafts.L4 = 'not a playbook';
    versions.L1!.push({ v: 2 });
    const read = good(raw);
    expect(read.dropped).toEqual([
      { what: 'playbook', many: 'playbooks', n: 3 },
      { what: 'saved version', many: 'saved versions', n: 1 },
    ]);
    expect(droppedWords(read.dropped)).toBe('3 playbooks and 1 saved version');
    expect(Object.keys(read.saved.drafts)).not.toContain('L2');
    expect(Object.keys(read.saved.drafts)).not.toContain('L3');
    expect(Object.keys(read.saved.drafts)).not.toContain('L4');
    expect(read.saved.drafts.L1).toBe(drafts.L1);
    expect(read.saved.versions.L1).toHaveLength(2);
    // Everything else is as it was.
    const { drafts: _d, versions: _v, ...rest } = read.saved;
    const { drafts: _rd, versions: _rv, ...was } = fullSave();
    expect(rest).toEqual(was);
  });

  it('keeps a coin level’s settings and the campaign, and drops settings that are not', () => {
    const raw = fullSave();
    const setups = raw.setups as Record<string, unknown>;
    setups.C2 = { accounts: ['perp'], dials: [{ leverage: 5, margin: 'cross' }] };
    setups.C4 = { accounts: ['spot', 'perp'], dials: [null, { leverage: 20 }] };
    setups.C5 = { accounts: ['perp'], dials: [{ leverage: 'lots', margin: 'portfolio' }] };
    raw.prefs = { ...(raw.prefs as object), campaign: 'crypto' };
    const read = good(raw);
    expect(read.saved.setups?.C2).toBe(setups.C2);
    expect(read.saved.setups?.C4).toBe(setups.C4);
    expect(read.saved.setups?.C5).toEqual({ accounts: ['perp'] });
    expect(read.dropped).toEqual([
      { what: 'choice of leverage and margin', many: 'choices of leverage and margin', n: 1 },
    ]);
    expect(read.saved.prefs?.campaign).toBe('crypto');
    // A campaign the game does not have is left out, and the game opens on its default, the stocks.
    raw.prefs = { ...(raw.prefs as object), campaign: 'bonds' };
    expect(good(raw).saved.prefs?.campaign).toBeUndefined();
  });

  it('never throws, whatever a field holds', () => {
    for (const junk of [null, 7, 'x', [], [1, 2], { a: 1 }, true]) {
      for (const field of [...READ_FIELDS].filter((f) => !['version', 'playbooks', 'drafts'].includes(f))) {
        const raw = { ...fullSave(), [field]: junk };
        const read = readSave(raw);
        expect(read.ok, `${field} = ${JSON.stringify(junk)}`).toBe(true);
        // What comes back is always of the shape the game expects.
        const saved = (read as Good).saved;
        for (const rec of ['drafts', 'versions', 'setups', 'ran', 'progress', 'academy', 'walks'] as const) {
          expect(typeof saved[rec], rec).toBe('object');
          expect(Array.isArray(saved[rec]), rec).toBe(false);
        }
        expect(Array.isArray(saved.myParts)).toBe(true);
        expect(typeof saved.tutorialSeen).toBe('boolean');
      }
    }
  });

  it('keeps a desk’s good readers, and gives an old reader the settings it was saved without', () => {
    const { name: _name, minScore: _minScore, ...old } = reader({ id: 'r1', model: 'lexicon' });
    const raw = {
      drafts: {},
      progress: {},
      setups: {
        L9: { accounts: ['margin'], desk: { readers: [old, { id: 'r2', model: 'telepathy' }, 'x'] } },
        L10: { accounts: ['a bank loan'], desk: 'none' },
      },
    };
    const read = good(raw);
    expect(read.saved.setups!.L9!.desk!.readers).toEqual([reader({ id: 'r1', model: 'lexicon' })]);
    expect(read.saved.setups!.L9!.accounts).toEqual(['margin']);
    expect(read.saved.setups!.L10).toEqual({ accounts: [] });
    expect(droppedWords(read.dropped)).toBe('2 news readers, 1 choice of trade types and 1 news desk');
  });

  it('puts stars, lessons, labs, hints and parts right or leaves them out', () => {
    const read = good({
      drafts: {},
      progress: { L1: [true, false, true], L2: [true], L3: 'three', L4: [1, 0, 1] },
      academy: { a01: { tried: 'all', passed: true }, a02: { tried: ['x'], passed: true } },
      walks: { 'first-bot': { step: -1, done: true }, 'the-pit': { step: 2, done: false } },
      hintsAt: {
        L2: { step: 'two' },
        L3: { step: 1, mine: { drafts: { L3: L1, 'L3#1': {} }, setups: {} } },
        L4: { step: 1, mine: 'gone' },
      },
      folds: { L1: ['n1'], L2: 'all' },
      myParts: [{ id: 'p1', name: 'Mine', cls: 'scalper', sub: { root: 'x', nodes: {} } }, 'p2'],
      board: { zoom: 'big', grid: false, later: 'kept' },
      prefs: { backdrop: 'loud', hints: false },
      resume: 'L3',
    });
    expect(read.saved.progress).toEqual({ L1: [true, false, true], L2: [true, false, false] });
    expect(read.saved.academy).toEqual({ a02: { tried: ['x'], passed: true } });
    expect(read.saved.walks).toEqual({ 'the-pit': { step: 2, done: false } });
    expect(read.saved.hintsAt).toEqual({
      L3: { step: 1, mine: { drafts: { L3: L1 }, setups: {} } },
      L4: { step: 1 },
    });
    expect(read.saved.folds).toEqual({ L1: ['n1'] });
    expect(read.saved.myParts).toEqual([]);
    expect(read.saved.board).toEqual({ grid: false, later: 'kept' });
    expect(read.saved.prefs).toEqual({ hints: false });
    expect(read.saved.resume).toBeNull();
    expect(read.dropped.map((d) => [d.what, d.n])).toEqual([
      ['level’s stars', 2],
      ['lab’s progress', 1],
      ['lesson’s progress', 1],
      ['other record', 2],
      ['playbook', 1],
      ['fund kept for you by the hints', 1],
      ['saved part', 2],
    ]);
  });

  it('keeps a plain switch it does not know, and nothing else it does not know', () => {
    const read = good({ drafts: {}, progress: {}, tutorialSkipped: true, later: { a: 1 }, note: 'x' });
    expect(read.saved).toMatchObject({ tutorialSkipped: true });
    expect(read.saved).not.toHaveProperty('later');
    expect(read.saved).not.toHaveProperty('note');
    expect(read.saved).not.toHaveProperty('version');
    expect(read.saved).not.toHaveProperty('rev');
  });
});

describe('a save that is refused whole', () => {
  it('is one that is no saved game at all', () => {
    for (const raw of [null, undefined, 'tickerbots', 42, [], [{ drafts: {} }], {}, { foo: 1 }]) {
      expect(readSave(raw), JSON.stringify(raw)).toEqual({ ok: false, why: 'unreadable' });
    }
    expect(readSave({ drafts: {}, progress: {}, version: 'one' })).toEqual({ ok: false, why: 'unreadable' });
    expect(readSave({ drafts: {}, progress: {}, version: -1 })).toEqual({ ok: false, why: 'unreadable' });
  });

  it('or one that a newer copy of the game wrote', () => {
    const next = { drafts: {}, progress: {}, version: SAVE_VERSION + 1 };
    expect(readSave(next)).toEqual({ ok: false, why: 'newer' });
    const playbooks = {
      drafts: {},
      progress: {},
      version: SAVE_VERSION,
      playbooks: PLAYBOOK_SCHEMA_VERSION + 1,
    };
    expect(readSave(playbooks)).toEqual({ ok: false, why: 'newer' });
  });
});

describe('a playbook in a save', () => {
  it('is read when the board can draw it, problems to fix and all', () => {
    expect(readPlaybook(L1)).toBe(L1);
    for (const fund of FUNDS)
      for (const pb of Object.values(fund.fund.drafts)) expect(readPlaybook(pb)).toBe(pb);
    // A setting the workshop would ask the player to fix is still the player's bot.
    const odd = copy(L1);
    odd.nodes.n90 = { kind: 'act', a: 'an action from another game' };
    (odd.nodes[odd.root] as { ch: string[] }).ch.push('n90');
    expect(readPlaybook(odd)).toBe(odd);
    // So is a ticket left loose on the board.
    const loose = copy(L1);
    loose.nodes.n91 = { kind: 'act', a: 'hold' };
    loose.loose = [{ id: 'n91', x: 10, y: 20 }];
    expect(readPlaybook(loose)).toBe(loose);
  });

  it('is refused when its tree cannot be walked', () => {
    const twice = copy(L1);
    const root = twice.nodes[twice.root] as { ch: string[] };
    root.ch.push(root.ch[0] ?? twice.root);
    expect(readPlaybook(twice)).toBeNull();
    const noStart = copy(L1);
    noStart.root = 'nowhere';
    expect(readPlaybook(noStart)).toBeNull();
    const looseGone = { ...copy(L1), loose: [{ id: 'gone', x: 0, y: 0 }] };
    expect(readPlaybook(looseGone)).toBeNull();
    const looseInTree = copy(L1);
    looseInTree.loose = [{ id: looseInTree.root, x: 0, y: 0 }];
    expect(readPlaybook(looseInTree)).toBeNull();
    expect(readPlaybook({ ...copy(L1), v: 2 })).toBeNull();
    expect(readPlaybook(null)).toBeNull();
  });
});

describe('what the game saves', () => {
  it('is all read back: every field has its check, or is a plain switch', () => {
    const saved = savedNow() as unknown as Record<string, unknown>;
    for (const [field, value] of Object.entries(saved)) {
      expect(
        READ_FIELDS.has(field) || typeof value === 'boolean',
        `"${field}" is saved but save/read.ts does not read it: give it a check in readSave and a name in READ_FIELDS`,
      ).toBe(true);
    }
    // And a game that was just started reads back as itself.
    const read = good(stamp(savedNow(), 1));
    expect(read.dropped).toEqual([]);
    expect(read.saved).toEqual(copy(savedNow()));
  });
});
