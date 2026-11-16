/**
 * Reading a saved game: whatever the browser kept, or a file the player chose, checked before any of it
 * reaches the game.
 *
 * A saved game carries the number of the shape it is in (SAVE_VERSION). An older shape is brought up
 * to date one step at a time (MIGRATIONS), then every part is checked on its own: a playbook through
 * the playbook's schema, the rest by hand. A part that does not parse is left out and counted, and the
 * rest is kept, so one bad ticket never costs a player the whole game. Only a save that is not a saved
 * game at all, or one written by a newer copy of the game, is refused whole.
 *
 * What passes is handed on exactly as it was saved: nothing is rewritten, so a good save loads
 * unchanged, down to the order of its fields. (The game compares playbooks and setups as text, so that
 * order matters.) The two things that are filled in are a news reader saved before one of its settings
 * existed, which gets that setting's default, and a level's stars saved short of three.
 *
 * A new field of the saved game needs its check here: `npm test` fails while the game saves a field
 * that READ_FIELDS does not name (apps/web/test/save.test.ts), unless it is a plain switch.
 */
import { ACCOUNTS, type AccountId, type Loadout } from '@tb/content';
import { type DeskSpec, MODEL_IDS, type ReaderSpec, reader as readerOf, SOURCES } from '@tb/desk';
import {
  Node as NodeSchema,
  PLAYBOOK_SCHEMA_VERSION,
  type Playbook,
  Playbook as PlaybookSchema,
  preorder,
  UnitClassSchema,
} from '@tb/playbook';
import type {
  BoardPrefs,
  HintsAt,
  LessonProgress,
  MyPart,
  Prefs,
  Resume,
  Saved,
  Setup,
  SpaceMark,
  Stars,
  WalkProgress,
} from '../store.ts';

/**
 * The shape of a saved game. Raise it when a change to what is saved means an older save has to be
 * rewritten to be read, and add that rewriting to MIGRATIONS.
 *
 *   0  every save made before saves were numbered: it carries no number at all
 *   1  the same shape, numbered
 */
export const SAVE_VERSION = 1;

type Raw = Record<string, unknown>;

/**
 * Bringing an older save up to date. The entry at `n` turns a save of version `n` into one of version
 * `n + 1`, and a save runs through every entry from its own version on. A migration is given a copy it
 * may change, and throws when the save is not what its version says.
 */
const MIGRATIONS: ((save: Raw) => Raw)[] = [
  // 0 to 1: a save with no number is already in the first numbered shape. Nothing to rewrite.
  (save) => save,
];

/** A saved game as it is kept: the game, the shapes it is written in, and which writing of it this is. */
export type Kept = Saved & {
  version: number;
  /** The playbooks' own schema version (PLAYBOOK_SCHEMA_VERSION) when this was written. */
  playbooks: number;
  /** Counts the writings of this save, so that two windows can tell whose is newer. */
  rev: number;
};

/** A game with its numbers on, ready to be kept. */
export function stamp(saved: Saved, rev: number): Kept {
  return { ...saved, version: SAVE_VERSION, playbooks: PLAYBOOK_SCHEMA_VERSION, rev };
}

/** What was left out of a save because it did not parse: a count of each kind of thing. */
export interface Dropped {
  /** The kind of thing, as a word for the player. */
  what: string;
  /** The same word for several of them. */
  many: string;
  n: number;
}

export type ReadSave =
  | {
      ok: true;
      saved: Saved;
      /** The save's writing counter (0 for a save that has none). */
      rev: number;
      /** The version the save was in before it was brought up to date. */
      from: number;
      dropped: Dropped[];
    }
  | {
      ok: false;
      /** `newer`: a newer copy of the game wrote it. `unreadable`: it is not a saved game. */
      why: 'newer' | 'unreadable';
    };

/** "2 playbooks and 1 saved version": what was left out, for a sentence. */
export function droppedWords(dropped: readonly Dropped[]): string {
  const parts = dropped.map((d) => `${d.n} ${d.n === 1 ? d.what : d.many}`);
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

class Tally {
  private readonly kinds = new Map<string, Dropped>();
  add(what: string, many = `${what}s`): void {
    const was = this.kinds.get(what);
    if (was) was.n += 1;
    else this.kinds.set(what, { what, many, n: 1 });
  }
  list(): Dropped[] {
    return [...this.kinds.values()];
  }
}

const isRec = (x: unknown): x is Raw => typeof x === 'object' && x !== null && !Array.isArray(x);
const isStr = (x: unknown): x is string => typeof x === 'string';
const isBool = (x: unknown): x is boolean => typeof x === 'boolean';
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isCount = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0;
const isStrs = (x: unknown): x is string[] => Array.isArray(x) && x.every(isStr);
const absent = (x: unknown): x is undefined | null => x === undefined || x === null;

/**
 * The entries of a record that pass `read`, under their own keys and in their own order. `lost` hears
 * of each one that does not. Built with fromEntries, so a key such as "__proto__" in a file is only a key.
 */
function entries<T>(raw: unknown, read: (value: unknown) => T | null, lost: () => void): Record<string, T> {
  if (!isRec(raw)) {
    if (!absent(raw)) lost();
    return {};
  }
  const out: [string, T][] = [];
  for (const [key, value] of Object.entries(raw)) {
    const got = read(value);
    if (got === null) lost();
    else out.push([key, got]);
  }
  return Object.fromEntries(out);
}

/**
 * A playbook that the board can draw and the engine can read: it passes the playbook's schema, it has
 * its Start ticket, and every ticket named in the tree or loose on the board is there, once. What the
 * workshop itself reports as a problem to fix (a setting out of range, a reading from a later tier) is
 * not checked here: a bot with such a problem is still the player's bot.
 */
export function readPlaybook(raw: unknown): Playbook | null {
  if (!PlaybookSchema.safeParse(raw).success) return null;
  const pb = raw as Playbook;
  if (pb.nodes[pb.root]?.kind !== 'root') return null;
  try {
    const seen = new Set(preorder(pb));
    for (const l of pb.loose ?? []) {
      if (seen.has(l.id) || pb.nodes[l.id] === undefined || pb.nodes[l.id]!.kind === 'root') return null;
      for (const id of preorder({ ...pb, root: l.id })) {
        if (seen.has(id)) return null;
        seen.add(id);
      }
    }
  } catch {
    return null;
  }
  return pb;
}

const ACCOUNT_IDS: readonly string[] = ACCOUNTS.map((a) => a.id);
const SOURCE_IDS: readonly string[] = Object.keys(SOURCES);
const MODELS: readonly string[] = MODEL_IDS;

/**
 * One reader of a news desk. A reader saved before one of its settings existed is given that setting's
 * default, as the desk does for a new reader; any setting that is there has to be of its kind.
 */
function readReader(raw: unknown): ReaderSpec | null {
  if (!isRec(raw)) return null;
  const r = raw;
  if (!isStr(r.id) || r.id === '' || !isStr(r.model) || !MODELS.includes(r.model)) return null;
  const ok =
    (absent(r.name) || isStr(r.name)) &&
    (absent(r.source) || (isStr(r.source) && SOURCE_IDS.includes(r.source))) &&
    (absent(r.part) || r.part === 'headline' || r.part === 'full') &&
    (absent(r.symbolOnly) || isBool(r.symbolOnly)) &&
    (absent(r.include) || isStrs(r.include)) &&
    (absent(r.exclude) || isStrs(r.exclude)) &&
    (absent(r.dedupe) || isCount(r.dedupe)) &&
    (absent(r.words) || (isRec(r.words) && isStrs(r.words.up) && isStrs(r.words.down))) &&
    (absent(r.llm) ||
      (isRec(r.llm) &&
        isStr(r.llm.provider) &&
        (r.llm.key === 'house' || r.llm.key === 'own') &&
        (absent(r.llm.model) || isStr(r.llm.model)) &&
        (absent(r.llm.instructions) || isStr(r.llm.instructions)))) &&
    (absent(r.minConf) || isNum(r.minConf)) &&
    (absent(r.minScore) || isNum(r.minScore)) &&
    (absent(r.channel) || (isCount(r.channel) && r.channel <= 3));
  if (!ok) return null;
  const whole = ['name', 'source', 'part', 'symbolOnly', 'include', 'exclude', 'dedupe', 'minConf'].every(
    (k) => !absent(r[k]),
  );
  if (whole && !absent(r.minScore) && !absent(r.channel)) return raw as unknown as ReaderSpec;
  const given = Object.fromEntries(Object.entries(r).filter(([, v]) => !absent(v)));
  return readerOf(given as Partial<ReaderSpec> & Pick<ReaderSpec, 'id' | 'model'>);
}

/** A news desk. A reader that does not parse is left out; the others stay, in their order. */
function readDesk(raw: unknown, tally: Tally): DeskSpec | null {
  if (!isRec(raw) || !Array.isArray(raw.readers)) return null;
  const was: unknown[] = raw.readers;
  const readers = was.map(readReader);
  if (readers.every((r, k) => r === was[k])) return raw as unknown as DeskSpec;
  const kept = readers.filter((r) => r !== null);
  for (let k = kept.length; k < readers.length; k += 1) tally.add('news reader');
  return { ...raw, readers: kept };
}

/**
 * A perpetual's settings by bot: each a leverage (a whole number) and a margin mode, or nothing. The
 * level holds the numbers to what it allows when the fund is read (store.ts, loadoutOf).
 */
function isDials(x: unknown): boolean {
  return (
    Array.isArray(x) &&
    x.every(
      (d) =>
        d === null ||
        d === undefined ||
        (isRec(d) &&
          (absent(d.leverage) || (Number.isSafeInteger(d.leverage) && (d.leverage as number) > 0)) &&
          (absent(d.margin) || d.margin === 'isolated' || d.margin === 'cross')),
    )
  );
}

/** A level's trade types, a perpetual's settings and the news desk. Whatever part does not parse goes back to the level's own. */
function readSetup(raw: unknown, tally: Tally): Setup | null {
  if (!isRec(raw)) return null;
  const accounts = Array.isArray(raw.accounts) && raw.accounts.every((a) => ACCOUNT_IDS.includes(a));
  const dials = absent(raw.dials) || isDials(raw.dials);
  const desk = absent(raw.desk) ? null : readDesk(raw.desk, tally);
  if (accounts && dials && (absent(raw.desk) || desk === raw.desk)) return raw as unknown as Setup;
  if (!accounts && !absent(raw.accounts)) tally.add('choice of trade types', 'choices of trade types');
  if (!dials) tally.add('choice of leverage and margin', 'choices of leverage and margin');
  if (desk === null && !absent(raw.desk)) tally.add('news desk');
  const { desk: _desk, dials: _dials, ...rest } = raw;
  return {
    ...rest,
    accounts: accounts ? (raw.accounts as AccountId[]) : [],
    ...(dials && !absent(raw.dials) ? { dials: raw.dials as Setup['dials'] } : {}),
    ...(desk ? { desk } : {}),
  };
}

/** A whole fund, as the workshop last ran it. */
function readLoadout(raw: unknown): Loadout | null {
  if (!isRec(raw) || !Array.isArray(raw.bots)) return null;
  const quiet = new Tally();
  const bots = raw.bots.every(
    (b) =>
      isRec(b) && readPlaybook(b.playbook) !== null && isStr(b.account) && ACCOUNT_IDS.includes(b.account),
  );
  // A fund is compared whole with the fund on the board: one that has lost a part is no use for that.
  if (!bots || readDesk(raw.desk, quiet) !== raw.desk) return null;
  return raw as unknown as Loadout;
}

function readStars(raw: unknown): Stars | null {
  if (!Array.isArray(raw) || !raw.every(isBool)) return null;
  return raw.length === 3 ? (raw as Stars) : [raw[0] === true, raw[1] === true, raw[2] === true];
}

function readLab(raw: unknown): LessonProgress | null {
  if (!isRec(raw) || !isStrs(raw.tried) || !isBool(raw.passed)) return null;
  if (!absent(raw.predicted) && !isNum(raw.predicted)) return null;
  return raw as unknown as LessonProgress;
}

function readWalk(raw: unknown): WalkProgress | null {
  return isRec(raw) && isCount(raw.step) && isBool(raw.done) ? (raw as unknown as WalkProgress) : null;
}

/** A fund the hints put aside for the player: its playbooks and its setup, each checked as the game's own are. */
function readMark(raw: unknown, tally: Tally): SpaceMark | null {
  if (!isRec(raw) || !isRec(raw.drafts) || !isRec(raw.setups)) return null;
  const drafts = entries(raw.drafts, readPlaybook, () => tally.add('playbook'));
  const setups = entries(
    raw.setups,
    (s) => readSetup(s, tally),
    () => tally.add('fund setup'),
  );
  const same = (a: Raw, b: Raw) => Object.keys(a).length === Object.keys(b).length;
  const whole =
    same(raw.drafts, drafts) &&
    same(raw.setups, setups) &&
    Object.entries(setups).every(([k, s]) => s === (raw.setups as Raw)[k]);
  return whole ? (raw as unknown as SpaceMark) : { drafts, setups };
}

function readHints(raw: unknown, tally: Tally): HintsAt | null {
  if (!isRec(raw) || !isCount(raw.step)) return null;
  if (!(absent(raw.begun) || isBool(raw.begun)) || !(absent(raw.away) || isBool(raw.away))) return null;
  if (absent(raw.mine)) return raw as unknown as HintsAt;
  const mine = readMark(raw.mine, tally);
  if (mine === raw.mine) return raw as unknown as HintsAt;
  const { mine: _mine, ...rest } = raw;
  if (mine === null) tally.add('fund kept for you by the hints', 'funds kept for you by the hints');
  return { ...(rest as unknown as HintsAt), ...(mine ? { mine } : {}) };
}

/** A part the player saved: a ticket and what is under it, each a ticket the playbook's schema knows. */
function readPart(raw: unknown): MyPart | null {
  if (!isRec(raw) || !isStr(raw.id) || !isStr(raw.name)) return null;
  if (!UnitClassSchema.safeParse(raw.cls).success) return null;
  const sub = raw.sub;
  if (!isRec(sub) || !isStr(sub.root) || !isRec(sub.nodes) || sub.nodes[sub.root] === undefined) return null;
  for (const node of Object.values(sub.nodes)) {
    const parsed = NodeSchema.safeParse(node);
    if (!parsed.success || parsed.data.kind === 'root') return null;
  }
  return raw as unknown as MyPart;
}

/** A copy of some settings without the ones that fail their test: the game then uses its default for each. */
function settings(raw: unknown, tests: Record<string, (x: unknown) => boolean>): Raw {
  if (!isRec(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter(([k, v]) => tests[k]?.(v) ?? true));
}

/**
 * The board's settings, one by one: a setting that is not of its kind is left to its default. A setting
 * this file does not know is kept: give a new one its test here.
 */
function readBoard(raw: unknown): Partial<BoardPrefs> {
  return settings(raw, {
    zoom: (x) => isNum(x) && x >= 0.1 && x <= 4,
    grid: isBool,
    compact: isBool,
    meters: isBool,
  });
}

/** The options' settings, read as the board's are. */
function readPrefs(raw: unknown): Partial<Prefs> {
  return settings(raw, {
    backdrop: (x) => x === 'animated' || x === 'still' || x === 'off',
    hints: isBool,
    levelHints: isBool,
    market: (x) => Array.isArray(x) && x.every((p) => isRec(p) && isStr(p.id) && isStr(p.size)),
    campaign: (x) => x === 'stocks' || x === 'crypto',
  });
}

function readResume(raw: unknown): Resume | null {
  return isRec(raw) && isStr(raw.kind) && isStr(raw.id) ? (raw as unknown as Resume) : null;
}

/**
 * The fields of a save this file reads by name. Anything else in a save is left behind, but for a plain
 * switch (see readSave): a new field of the saved game needs its check in readSave, and its name here.
 */
export const READ_FIELDS: ReadonlySet<string> = new Set([
  'version',
  'playbooks',
  'rev',
  'drafts',
  'versions',
  'setups',
  'ran',
  'progress',
  'tutorialSeen',
  'musicMuted',
  'academy',
  'walks',
  'hintsAt',
  'folds',
  'myParts',
  'board',
  'prefs',
  'resume',
]);

/**
 * Read a saved game from whatever was kept. A save that is not one at all, or that a newer copy of the
 * game wrote, is refused. Any other comes back whole but for the parts that did not parse, with a
 * count of those.
 */
export function readSave(raw: unknown): ReadSave {
  if (!isRec(raw)) return { ok: false, why: 'unreadable' };
  const from = absent(raw.version) ? 0 : raw.version;
  if (!isCount(from)) return { ok: false, why: 'unreadable' };
  if (from > SAVE_VERSION) return { ok: false, why: 'newer' };
  if (isCount(raw.playbooks) && raw.playbooks > PLAYBOOK_SCHEMA_VERSION) return { ok: false, why: 'newer' };

  let save: Raw = raw;
  try {
    for (let v = from; v < SAVE_VERSION; v += 1) save = MIGRATIONS[v]!({ ...save });
  } catch {
    return { ok: false, why: 'unreadable' };
  }
  // Every save the game has written holds its playbooks and its stars, if only empty lists of them.
  if (!isRec(save.drafts) && !isRec(save.progress)) return { ok: false, why: 'unreadable' };

  const tally = new Tally();
  const lost = (what: string, many?: string) => () => tally.add(what, many);
  const record = lost('other record');

  const saved: Saved = {
    drafts: entries(save.drafts, readPlaybook, lost('playbook')),
    versions: entries(
      save.versions,
      (list) => {
        if (!Array.isArray(list)) return null;
        const good = list.filter((pb) => readPlaybook(pb) !== null);
        for (let k = good.length; k < list.length; k += 1) tally.add('saved version');
        return good.length === list.length ? (list as Playbook[]) : (good as Playbook[]);
      },
      lost('list of saved versions', 'lists of saved versions'),
    ),
    setups: entries(save.setups, (s) => readSetup(s, tally), lost('fund setup')),
    ran: entries(save.ran, readLoadout, record),
    progress: entries(save.progress, readStars, lost('level’s stars', 'levels’ stars')),
    tutorialSeen: save.tutorialSeen === true,
    musicMuted: save.musicMuted === true,
    academy: entries(save.academy, readLab, lost('lab’s progress', 'labs’ progress')),
    walks: entries(save.walks, readWalk, lost('lesson’s progress', 'lessons’ progress')),
    hintsAt: entries(save.hintsAt, (h) => readHints(h, tally), record),
    folds: entries(save.folds, (f) => (isStrs(f) ? f : null), record),
    myParts: Array.isArray(save.myParts)
      ? save.myParts.flatMap((p) => {
          const part = readPart(p);
          if (part === null) tally.add('saved part');
          return part === null ? [] : [part];
        })
      : [],
    board: readBoard(save.board) as BoardPrefs,
    prefs: readPrefs(save.prefs) as Prefs,
    resume: readResume(save.resume),
  };
  // A plain switch this file does not know by name is kept as it was saved: a newer part of the game
  // may have put it there, and a switch can do no harm.
  const more = Object.fromEntries(Object.entries(save).filter(([k, v]) => !READ_FIELDS.has(k) && isBool(v)));

  return {
    ok: true,
    saved: { ...more, ...saved },
    rev: isCount(save.rev) ? save.rev : 0,
    from,
    dropped: tally.list(),
  };
}
