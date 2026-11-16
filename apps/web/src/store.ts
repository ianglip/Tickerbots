/** App state: screens, drafts and versions per level, campaign progress, and the current run. */
import {
  type AccountDials,
  type AccountId,
  type BotSlot,
  botDials,
  LEVEL_BY_ID,
  type LevelDef,
  type Loadout,
  levelBots,
  leverageStop,
  type Market,
  marketOf,
  maxLeverage,
  previousLevel,
  type StarResult,
  starterLoadout,
} from '@tb/content';
import type { DeskSpec } from '@tb/desk';
import type { UnitClass } from '@tb/engine';
import type { LadderState, MatchResult } from '@tb/ladder';
import type { Playbook } from '@tb/playbook';
import { useMemo } from 'react';
import { create } from 'zustand';
import { clone, type Subtree } from './editor/ops.ts';
import { makeKeeper, putAside, readKept, SAVING, type SaveHealth, takeTold } from './save/keep.ts';
import { type Dropped, type ReadSave, readSave } from './save/read.ts';
import type { DayStats, RunView } from './sim/types.ts';

export type Screen = 'home' | 'academy' | 'workshop' | 'arena' | 'live' | 'ladder';
export type Stars = [boolean, boolean, boolean];

/** How the workshop board is drawn: the player's own setup, kept between visits. */
export interface BoardPrefs {
  /** Board zoom, 0.5 to 1.5. */
  zoom: number;
  /** The dot grid behind the tickets. */
  grid: boolean;
  /** Shorter tickets, so more of a big playbook fits. */
  compact: boolean;
  /** The firing meter along each ticket's foot. */
  meters: boolean;
}

export const BOARD_DEFAULTS: BoardPrefs = { zoom: 1, grid: true, compact: false, meters: true };

/** Choices from the options menu, kept between visits. */
export interface Prefs {
  /** The trading pit behind the main menu: moving, a still picture, or left out. */
  backdrop: 'animated' | 'still' | 'off';
  /**
   * Market words explain themselves when pointed at ("Explain market words" in the options). Not the
   * hints of a campaign level: those are `levelHints`.
   */
  hints: boolean;
  /**
   * Hints (guide/hints.ts): one setting for the whole campaign. On, every level that has hints shows
   * them. The switch in a level's workshop and the row in the options both set this.
   */
  levelHints: boolean;
  /** The Live screen's detail panels that are shown, in order, with their sizes; left out, the default. */
  market?: { id: string; size: string }[];
  /**
   * The campaign the game is on: the stock pits, or the coin markets ("crypto mode"). The main menu's
   * switch sets it. Campaign, Competitive, the menu's button and the pit behind the menu follow it.
   */
  campaign: Market;
}

export const PREF_DEFAULTS: Prefs = {
  backdrop: 'animated',
  hints: true,
  levelHints: false,
  campaign: 'stocks',
};

/**
 * The workshop's slot limit for each bot. A locked lesson keeps its level's own, smaller limit: fitting
 * a few rules in a few slots is part of what it teaches. A level's hints are read in the workshop as it
 * is, with the workshop's limit.
 */
export const WORKSHOP_SLOTS = 100;

/**
 * What the player last had open: a level in the workshop, or a lab in the Academy. The campaign's list
 * opens on that level, and the Academy on that lab.
 */
export interface Resume {
  kind: 'lesson' | 'level';
  id: string;
}

/** The list open beside the main menu. */
export type HomePanel = 'tutorial' | 'campaign';

/**
 * Where the player is in one campaign level's hints. Whether hints are on at all is one setting for the
 * whole campaign (Prefs.levelHints). The steps are the level's walk of kind 'hints' (guide/walks);
 * guide/hints.ts decides when they show.
 */
export interface HintsAt {
  /** The step the strip is at: the number of steps, once the last one is behind the player. */
  step: number;
  /**
   * The player has started on these hints. Until then, a board that holds something other than the fund
   * the hints build is asked about, once: start from the hints' fund, or keep this one and read along.
   */
  begun?: boolean;
  /**
   * The strip is kept away on this level, with hints still on: the player answered "Not now", or put the
   * hints away after reading them. "Show hints here" in the level's workshop brings it back.
   */
  away?: boolean;
  /**
   * The player's own fund on this level, whole (every bot's playbook, the trade types and the news desk,
   * as the save kept them), from the moment the hints put a fund of theirs on the board. It is offered
   * back until it is put back, for as long as it is not what the board holds.
   */
  mine?: SpaceMark;
}

/** A locked lesson in progress (the tutorial's, or a tour): which one, and the step the player is on. */
export interface WalkAt {
  id: string;
  step: number;
  /**
   * The furthest step the fund in hand has been taken to. A step before it was done on this fund
   * already, so going back to one never holds the player there: Next answers at once (Coach.tsx).
   * A step opened from the list of steps starts from the lesson's own fund for it, so it is the
   * furthest again.
   */
  far: number;
  /** Its last step is behind the player: only the closing strip is left. */
  over?: boolean;
}

/** How far the player has got in a hands-on lesson, and whether they have ever finished it. */
export interface WalkProgress {
  step: number;
  done: boolean;
}

/** A ticket, with everything under it, that the player saved to use again: a part of their own. */
export interface MyPart {
  id: string;
  name: string;
  /** The class of the bot it was built on: its actions may not suit another class. */
  cls: UnitClass;
  sub: Subtree;
}

/** A day of a ranked match being watched in the pit: the match, and which of its days (1 is the first). */
export interface RankedDay {
  result: MatchResult;
  day: number;
}

/** One Academy lesson's progress: the settings tried (keys), the prediction made, and whether it passed. */
export interface LessonProgress {
  tried: string[];
  predicted?: number;
  passed: boolean;
}

/** What a level's fund is set up with beside its playbooks: a trade type per bot, and the news desk. */
export interface Setup {
  /** By bot, in the level's order. A missing entry is the level's default. */
  accounts: AccountId[];
  /**
   * A perpetual's own settings, by bot: its leverage and its margin mode. A missing entry, or a missing
   * setting, is the level's default for that bot. Kept whatever trade type the bot is on, so switching
   * to spot and back loses nothing.
   */
  dials?: (AccountDials | undefined)[];
  /** Absent until the player changes the level's starter desk. */
  desk?: DeskSpec;
}

/**
 * What the player is told, once, about the saved game the browser held when the game opened. Either
 * the whole save was refused and the game started empty (`unreadable`: it is not a saved game;
 * `newer`: a newer copy of the game wrote it), or it loaded without the parts that did not parse
 * (`dropped`), or it is the game the player has just loaded from a file (`copy`).
 */
export interface LoadNote {
  kind: 'unreadable' | 'newer' | 'dropped' | 'copy';
  /** What was left out, by kind of thing. */
  dropped: Dropped[];
  /** The save as it was found is kept in this browser, under another key (save/keep.ts). */
  aside: boolean;
}

/**
 * The saved game. Whatever is added here is read back by save/read.ts, which checks every part of a
 * save before the game takes it: give a new field its check there.
 */
export interface Saved {
  /** Playbooks by slot (see slotKey): one per bot of every level the player has edited. */
  drafts: Record<string, Playbook>;
  /** Saved versions, by the same slots. */
  versions: Record<string, Playbook[]>;
  /** Trade types and news desks, by level. */
  setups?: Record<string, Setup>;
  /** The fund as it last ran, by level: what the analyst compares the draft with. */
  ran?: Record<string, Loadout>;
  progress: Record<string, Stars>;
  /** The game has been opened in this browser before. Nothing opens by itself on a first visit any more. */
  tutorialSeen?: boolean;
  /**
   * The player pressed Skip on the main menu's first button: it offers the campaign from then on, not
   * the tutorial. The lessons stay as they were left, under Tutorial.
   */
  tutorialSkipped?: boolean;
  musicMuted?: boolean;
  academy?: Record<string, LessonProgress>;
  /** The locked lessons (the tutorial's and the tours), by id. */
  walks?: Record<string, WalkProgress>;
  /** The hints of campaign levels, by level. */
  hintsAt?: Record<string, HintsAt>;
  /** Branches folded shut on the board, by slot. */
  folds?: Record<string, string[]>;
  /** Parts the player saved from their own boards. */
  myParts?: MyPart[];
  board?: BoardPrefs;
  prefs?: Prefs;
  resume?: Resume | null;
}

interface State extends Saved {
  setups: Record<string, Setup>;
  ran: Record<string, Loadout>;
  walks: Record<string, WalkProgress>;
  hintsAt: Record<string, HintsAt>;
  folds: Record<string, string[]>;
  myParts: MyPart[];
  /**
   * The locked lesson being played, or null. While one is, everything the player builds is kept in
   * the lesson's own space (see spaceOf), so a lesson never changes their campaign bots. A level's
   * hints are not a lesson in this sense: they are read on the campaign's own bots, with `walk` null.
   */
  walk: WalkAt | null;
  prefs: Prefs;
  resume: Resume | null;
  ready: boolean;
  /** What to tell the player about the save that was found when the game opened, until they put it away. */
  loadNote: LoadNote | null;
  /** How saving stands: whether the browser refused the last write, and whether this window is writing at all. */
  saving: SaveHealth;
  screen: Screen;
  /** The list open beside the main menu, or null. Not saved: the menu opens with none. */
  homePanel: HomePanel | null;
  levelId: string;
  /** Which of the level's bots is on the board (index into the level's bots). */
  bot: number;
  /** The news desk is open in the workshop, in place of the board. */
  deskOpen: boolean;
  selected: string | null;
  run: RunView | null;
  runStars: StarResult[] | null;
  /** The run's hidden star days, measured with the stars (null until they finish). */
  runDays: DayStats[] | null;
  /** Why the run's stars could not be checked, as a sentence; null while they are being checked, or are in. */
  starsDown: string | null;
  busy: string | null;
  /**
   * Competitive play. None of it is saved: the service keeps the tables, and this is what it last said.
   * `ladder` is null until it has answered, and again whenever it cannot be reached.
   */
  ladder: LadderState | null;
  /**
   * Why competitive play has nothing to show, as a sentence for the player. Null while the service is
   * answering, and before it has been asked.
   */
  ladderDown: string | null;
  /** The arena open on the Competitive screen; null follows the level open in the workshop. */
  arenaId: string | null;
  /** The last ranked match played in this visit. */
  lastMatch: MatchResult | null;
  /** Set while `run` is a day of a ranked match: the pit shows the match, and no stars. */
  ranked: RankedDay | null;
  optionsOpen: boolean;
  /** The Academy lab that is open, or null while the Academy shows its front page: the list of labs. */
  lessonId: string | null;
  tick: number;
  playing: boolean;
  speed: number;
  /** The pit's results were put away with Close. Playing again, or a new run, brings them back at the bell. */
  resultsShut: boolean;
  /**
   * What a lesson's step wants of the pit's results (guide/Coach.tsx): `shut` keeps them away even at
   * the closing bell, `open` keeps them open whatever the transport does. Outside a lesson it is
   * `auto`: they open at the bell.
   */
  resultsHold: 'auto' | 'shut' | 'open';
  go(screen: Screen): void;
  /** Open one of the main menu's lists beside it, or (null) put it away. */
  setHomePanel(panel: HomePanel | null): void;
  openLevel(id: string): void;
  /** Put another of the level's bots on the board. */
  setBot(bot: number): void;
  /** Show the news desk in the workshop, or go back to the board. */
  setDeskOpen(open: boolean): void;
  /** Replace the playbook of the bot on the board. */
  setDraft(pb: Playbook): void;
  /** Put the bot on the board back to its starter. */
  resetDraft(): void;
  /** Change a bot's trade type. */
  setAccount(bot: number, account: AccountId): void;
  /** Change a bot's settings on a perpetual: its leverage, its margin mode, or both. */
  setDials(bot: number, dials: AccountDials): void;
  /** Replace the level's news desk; null puts the starter desk back. */
  setDesk(desk: DeskSpec | null): void;
  /** Replace the level's whole fund: every bot's playbook and trade type, and the desk. */
  setFund(fund: Loadout): void;
  /**
   * Put a level's fund back as a mark keeps it (guide/marks.ts), in the save space the player is working
   * in: a bot or a setup the mark leaves out is the level's starter again.
   */
  putMark(levelId: string, mark: SpaceMark): void;
  select(id: string | null): void;
  /** Put a run in the pit, playing from the opening bell. It is an ordinary run: a ranked day is put down. */
  setRun(run: RunView | null): void;
  setRunStars(stars: StarResult[], days?: DayStats[]): void;
  /** Say why the run's stars could not be checked, or (null) that they are being checked again. */
  setStarsDown(why: string | null): void;
  /** Keep what the competitive service last said, or why it has nothing to say (`down`). */
  setLadder(ladder: LadderState | null, down?: string | null): void;
  /** Open an arena on the Competitive screen. */
  setArena(levelId: string): void;
  setLastMatch(match: MatchResult | null): void;
  /** Put a day of a ranked match in the pit, playing from the opening bell. */
  watchRanked(run: RunView, ranked: RankedDay): void;
  setBusy(b: string | null): void;
  setTick(t: number): void;
  setPlaying(p: boolean): void;
  setSpeed(s: number): void;
  setResultsShut(shut: boolean): void;
  /** Keep a copy of the playbook of the bot on the board. */
  saveVersion(pb: Playbook): void;
  /** Keep a copy of every bot's playbook on the level that is open, as saveVersion keeps one. */
  saveFundVersions(): void;
  /** Remember the fund a session was just run with. */
  markRan(loadout: Loadout): void;
  setMusicMuted(muted: boolean): void;
  /** Open one of the Academy's labs. */
  openLesson(id: string): void;
  /** Go back from a lab to the Academy's front page. */
  closeLesson(): void;
  /** Count a tried setting (deduplicated) and whether that run passed the lesson. */
  recordExperiment(lessonId: string, key: string, passed: boolean): void;
  setPrediction(lessonId: string, choice: number): void;
  setBoard(patch: Partial<BoardPrefs>): void;
  setOptions(open: boolean): void;
  setPrefs(patch: Partial<Prefs>): void;
  /** The player skips the tutorial: the main menu's first button offers the campaign from now on. */
  skipTutorial(): void;
  /** Wipe bots, stars and lessons. Sound, display and board settings stay. */
  resetProgress(): void;
  /**
   * Start a locked lesson, or pick it up at `fromStep`. A start from step 0 clears the lesson's own
   * space first and, when `at.fund` is given, puts that fund on its level. Picked up part-way with
   * `at.mark`, the space is set to what the lesson expects at that step.
   */
  startWalk(id: string, at: WalkStart, fromStep?: number): void;
  setWalkStep(step: number): void;
  /** Go back to a step that has to be done over: it is the furthest step again. */
  rewindWalk(step: number): void;
  /** The player has passed the lesson's last step: it counts as finished, whatever they press next. */
  completeWalk(): void;
  /** Leave the lesson. `done` marks it finished. */
  endWalk(done: boolean): void;
  /** Change what is kept about a level's hints. */
  setHintsAt(levelId: string, patch: Partial<HintsAt>): void;
  /** Move the hints of the level that is open to a step. */
  setHintStep(step: number): void;
  /** Fold a branch shut on the board, or open it again. */
  toggleFold(id: string): void;
  /** Say which branches of the board are folded shut: all of them, or none. */
  setFolds(ids: string[]): void;
  /** Keep a ticket and everything under it as a part of the player's own. Returns its id. */
  saveMyPart(name: string, cls: UnitClass, sub: Subtree): string;
  renameMyPart(id: string, name: string): void;
  removeMyPart(id: string): void;
  /** Put away what was said about the save the game opened with. */
  dismissLoadNote(): void;
}

/** Where a hands-on lesson begins. */
export interface WalkStart {
  screen: Screen;
  levelId?: string;
  /** The fund the lesson starts from, when it is not the level's starter. */
  fund?: Loadout;
  /**
   * For a lesson picked up part-way: what its save space holds at that step (guide/marks.ts). It
   * replaces what was built so far, so the step begins as the lesson expects it.
   */
  mark?: SpaceMark;
}

/** A save space's playbooks and setups, by key without the space's prefix. */
export interface SpaceMark {
  drafts: Record<string, Playbook>;
  setups: Record<string, unknown>;
}

/** The playbooks and setups with one save space holding exactly what a mark says. */
export function withMark(
  s: Pick<State, 'drafts' | 'setups'>,
  space: string,
  mark: SpaceMark,
): Pick<State, 'drafts' | 'setups'> {
  const drafts = without(s.drafts, space);
  for (const [k, pb] of Object.entries(mark.drafts)) drafts[space + k] = clone(pb);
  const setups = without(s.setups, space);
  for (const [k, setup] of Object.entries(mark.setups)) setups[space + k] = structuredClone(setup) as Setup;
  return { drafts, setups };
}

/** The tutorial's first lesson (guide/walks), and the level it is played on. */
export const FIRST_WALK = 'first-bot';
export const FIRST_WALK_LEVEL = 'L1';

/**
 * Where a bot's playbook is kept: under the level's id for its first bot, "L9#1" for its second.
 * `space` is the prefix of a hands-on lesson's own save space ('' for the campaign).
 */
export function slotKey(levelId: string, bot: number, space = ''): string {
  return `${space}${bot === 0 ? levelId : `${levelId}#${bot}`}`;
}

/** The save space of a hands-on lesson. Nothing kept under it touches the campaign. */
export function walkSpace(id: string): string {
  return `@${id}/`;
}

/** The save space the player is working in: a lesson's while one is played, else the campaign's. */
export function spaceOf(s: { walk: WalkAt | null }): string {
  return s.walk ? walkSpace(s.walk.id) : '';
}

/** A record without the entries of one save space. */
function without<T>(rec: Record<string, T>, space: string): Record<string, T> {
  return Object.fromEntries(Object.entries(rec).filter(([k]) => !k.startsWith(space)));
}

function levelOf(id: string): LevelDef {
  return LEVEL_BY_ID.get(id)!;
}

/** A level played with a fund: a news desk, several bots, or a trade type to choose. */
export function hasFund(level: LevelDef): boolean {
  const seats = levelBots(level);
  return (
    !!level.desk ||
    seats.length > 1 ||
    seats.some((b) => b.accounts.length > 1 || b.accounts[0] !== 'classic')
  );
}

/** The bot index a level can show: saved state may point past the end of a smaller level. */
function botIn(level: LevelDef, bot: number): number {
  return Math.max(0, Math.min(levelBots(level).length - 1, bot));
}

export const useStore = create<State>((setState, getState) => ({
  ready: false,
  loadNote: null,
  saving: SAVING,
  screen: 'home',
  homePanel: null,
  levelId: 'L1',
  bot: 0,
  deskOpen: false,
  selected: null,
  run: null,
  runStars: null,
  runDays: null,
  starsDown: null,
  busy: null,
  ladder: null,
  ladderDown: null,
  arenaId: null,
  lastMatch: null,
  ranked: null,
  optionsOpen: false,
  tutorialSeen: false,
  tutorialSkipped: false,
  musicMuted: false,
  academy: {},
  board: BOARD_DEFAULTS,
  prefs: PREF_DEFAULTS,
  resume: null,
  lessonId: null,
  tick: 0,
  playing: false,
  speed: 60,
  resultsShut: false,
  resultsHold: 'auto',
  drafts: {},
  versions: {},
  setups: {},
  ran: {},
  progress: {},
  walk: null,
  walks: {},
  hintsAt: {},
  folds: {},
  myParts: [],
  go: (screen) => {
    // The level open in the workshop, or the lab open in the Academy, is remembered. A locked lesson's
    // level is not: it is the lesson's, not where the player was in the campaign.
    const { levelId, lessonId, walk } = getState();
    const resume: Resume | null = walk
      ? null
      : screen === 'workshop'
        ? { kind: 'level', id: levelId }
        : screen === 'academy' && lessonId
          ? { kind: 'lesson', id: lessonId }
          : null;
    // The main menu puts a lesson down: the Tutorial picks it up at the step it reached. The menu
    // opens with no list beside it.
    const home =
      screen === 'home' ? { homePanel: null, ...(walk ? { walk: null, selected: null } : {}) } : {};
    setState(resume ? { screen, resume, ...home } : { screen, ...home });
    if (resume) persist();
  },
  setHomePanel: (homePanel) => setState({ homePanel }),
  openLevel: (id) => {
    // Opening a level puts the game on its campaign, so the menu and Competitive follow it.
    const lv = LEVEL_BY_ID.get(id);
    setState((s) => ({
      levelId: id,
      bot: 0,
      deskOpen: false,
      screen: 'workshop',
      selected: null,
      resume: { kind: 'level', id },
      ...(lv && marketOf(lv) !== s.prefs.campaign ? { prefs: { ...s.prefs, campaign: marketOf(lv) } } : {}),
    }));
    persist();
  },
  setBot: (bot) =>
    setState((s) => ({ bot: botIn(levelOf(s.levelId), bot), deskOpen: false, selected: null })),
  setDeskOpen: (deskOpen) => setState({ deskOpen }),
  setDraft: (pb) => {
    setState((s) => ({ drafts: { ...s.drafts, [slotKey(s.levelId, s.bot, spaceOf(s))]: pb } }));
    persist();
  },
  resetDraft: () => {
    const { levelId, bot } = getState();
    getState().setDraft(clone(levelBots(levelOf(levelId))[bot]!.starter));
  },
  setAccount: (bot, account) => {
    setState((s) => {
      const lv = levelOf(s.levelId);
      const key = spaceOf(s) + s.levelId;
      const prev = s.setups[key];
      const accounts = levelBots(lv).map((slot, k) =>
        k === bot ? account : (prev?.accounts[k] ?? slot.accounts[0]!),
      );
      return { setups: { ...s.setups, [key]: { ...prev, accounts } } };
    });
    persist();
  },
  setDials: (bot, patch) => {
    setState((s) => {
      const lv = levelOf(s.levelId);
      const key = spaceOf(s) + s.levelId;
      const prev = s.setups[key];
      const slots = levelBots(lv);
      const accounts = slots.map((slot, k) => prev?.accounts[k] ?? slot.accounts[0]!);
      const dials = slots.map((_, k) => (k === bot ? { ...prev?.dials?.[k], ...patch } : prev?.dials?.[k]));
      return { setups: { ...s.setups, [key]: { ...prev, accounts, dials } } };
    });
    persist();
  },
  setDesk: (desk) => {
    setState((s) => {
      const key = spaceOf(s) + s.levelId;
      const prev = s.setups[key] ?? { accounts: [] };
      return { setups: { ...s.setups, [key]: { accounts: prev.accounts, ...(desk ? { desk } : {}) } } };
    });
    persist();
  },
  select: (id) => setState({ selected: id }),
  setRun: (run) =>
    setState({
      run,
      ranked: null,
      runStars: null,
      runDays: null,
      starsDown: null,
      tick: 0,
      playing: run !== null,
      resultsShut: false,
    }),
  setRunStars: (stars, days) => {
    // Credit the level that was run, even if the player has opened another one since.
    const { run, progress, ranked } = getState();
    // A day of a ranked match earns no stars: an answer that comes in late for an earlier run is dropped.
    if (ranked) return;
    const levelId = run?.levelId ?? getState().levelId;
    const prev = progress[levelId] ?? [false, false, false];
    const next = prev.map((p, k) => p || stars[k]!.earned) as Stars;
    setState({
      runStars: stars,
      runDays: days ?? null,
      starsDown: null,
      progress: { ...progress, [levelId]: next },
    });
    persist();
  },
  setStarsDown: (starsDown) => setState({ starsDown }),
  setFund: (fund) => {
    setState((s) => {
      const space = spaceOf(s);
      const drafts = { ...s.drafts };
      fund.bots.forEach((b, k) => {
        drafts[slotKey(s.levelId, k, space)] = clone(b.playbook);
      });
      return { drafts, setups: { ...s.setups, [space + s.levelId]: setupOf(fund) }, selected: null };
    });
    persist();
  },
  putMark: (levelId, mark) => {
    setState((s) => {
      const space = spaceOf(s);
      const drafts = { ...s.drafts };
      levelBots(levelOf(levelId)).forEach((_, k) => {
        const key = slotKey(levelId, k);
        const pb = mark.drafts[key];
        if (pb) drafts[space + key] = clone(pb);
        else delete drafts[space + key];
      });
      const setups = { ...s.setups };
      const setup = mark.setups[levelId];
      if (setup) setups[space + levelId] = structuredClone(setup) as Setup;
      else delete setups[space + levelId];
      return { drafts, setups, selected: null };
    });
    persist();
  },
  setLadder: (ladder, ladderDown = null) => setState({ ladder, ladderDown }),
  setArena: (arenaId) => setState({ arenaId }),
  setLastMatch: (lastMatch) => setState({ lastMatch }),
  watchRanked: (run, ranked) =>
    setState({ run, ranked, runStars: null, runDays: null, tick: 0, playing: true }),
  setBusy: (busy) => setState({ busy }),
  setTick: (tick) => setState({ tick }),
  setPlaying: (playing) => setState({ playing }),
  setSpeed: (speed) => setState({ speed }),
  setResultsShut: (resultsShut) => setState({ resultsShut }),
  setMusicMuted: (musicMuted) => {
    setState({ musicMuted });
    persist();
  },
  openLesson: (id) => {
    setState({ lessonId: id, screen: 'academy', resume: { kind: 'lesson', id } });
    persist();
  },
  closeLesson: () => {
    setState((s) => ({ lessonId: null, resume: s.resume?.kind === 'lesson' ? null : s.resume }));
    persist();
  },
  recordExperiment: (lessonId, key, passed) => {
    setState((s) => {
      const prev = s.academy?.[lessonId] ?? { tried: [], passed: false };
      const tried = prev.tried.includes(key) ? prev.tried : [...prev.tried, key].slice(-60);
      return { academy: { ...s.academy, [lessonId]: { ...prev, tried, passed: prev.passed || passed } } };
    });
    persist();
  },
  setPrediction: (lessonId, choice) => {
    setState((s) => {
      const prev = s.academy?.[lessonId] ?? { tried: [], passed: false };
      return { academy: { ...s.academy, [lessonId]: { ...prev, predicted: choice } } };
    });
    persist();
  },
  setBoard: (patch) => {
    setState((s) => ({ board: { ...BOARD_DEFAULTS, ...s.board, ...patch } }));
    persist();
  },
  setOptions: (optionsOpen) => setState({ optionsOpen }),
  setPrefs: (patch) => {
    setState((s) => ({ prefs: { ...s.prefs, ...patch } }));
    persist();
  },
  skipTutorial: () => {
    setState({ tutorialSkipped: true });
    persist();
  },
  resetProgress: () => {
    setState({
      tutorialSkipped: false,
      drafts: {},
      versions: {},
      setups: {},
      ran: {},
      progress: {},
      academy: {},
      walk: null,
      walks: {},
      hintsAt: {},
      folds: {},
      myParts: [],
      resume: null,
      run: null,
      ranked: null,
      runStars: null,
      runDays: null,
      levelId: 'L1',
      bot: 0,
      deskOpen: false,
      lessonId: null,
      selected: null,
      tick: 0,
      playing: false,
    });
    persist();
  },
  saveVersion: (pb) => {
    setState((s) => {
      const key = slotKey(s.levelId, s.bot, spaceOf(s));
      const list = s.versions[key] ?? [];
      const last = list[list.length - 1];
      if (last && JSON.stringify(last) === JSON.stringify(pb)) return {};
      return { versions: { ...s.versions, [key]: [...list, clone(pb)].slice(-30) } };
    });
    persist();
  },
  saveFundVersions: () => {
    setState((s) => {
      const space = spaceOf(s);
      const versions = { ...s.versions };
      levelBots(levelOf(s.levelId)).forEach((slot, k) => {
        const key = slotKey(s.levelId, k, space);
        const pb = s.drafts[key] ?? slot.starter;
        const list = versions[key] ?? [];
        const last = list[list.length - 1];
        if (!last || JSON.stringify(last) !== JSON.stringify(pb))
          versions[key] = [...list, clone(pb)].slice(-30);
      });
      return { versions };
    });
    persist();
  },
  markRan: (loadout) => {
    setState((s) => ({ ran: { ...s.ran, [spaceOf(s) + s.levelId]: loadout } }));
    persist();
  },
  startWalk: (id, at, fromStep = 0) => {
    setState((s) => {
      const space = walkSpace(id);
      const levelId = at.levelId ?? s.levelId;
      const fresh = fromStep === 0;
      let drafts = fresh ? without(s.drafts, space) : s.drafts;
      let setups = fresh ? without(s.setups, space) : s.setups;
      if (fresh && at.fund) {
        drafts = { ...drafts };
        at.fund.bots.forEach((b, k) => {
          drafts[slotKey(levelId, k, space)] = clone(b.playbook);
        });
        setups = {
          ...setups,
          [space + levelId]: setupOf(at.fund),
        };
      }
      if (!fresh && at.mark) ({ drafts, setups } = withMark({ drafts, setups }, space, at.mark));
      const was = s.walks[id];
      return {
        walk: { id, step: fromStep, far: fromStep },
        walks: {
          ...s.walks,
          [id]: { step: Math.max(fromStep, fresh ? 0 : (was?.step ?? 0)), done: was?.done ?? false },
        },
        drafts,
        setups,
        versions: fresh ? without(s.versions, space) : s.versions,
        ran: fresh ? without(s.ran, space) : s.ran,
        folds: fresh ? without(s.folds, space) : s.folds,
        levelId,
        bot: 0,
        deskOpen: false,
        selected: null,
        screen: at.screen,
        optionsOpen: false,
        // A lesson's pit is its own: a run left over from before would pass for one of its steps, and a
        // day of a ranked match is never a lesson's run.
        ...(fresh || s.ranked
          ? { run: null, ranked: null, runStars: null, runDays: null, tick: 0, playing: false }
          : {}),
      };
    });
    persist();
  },
  setWalkStep: (step) => {
    setState((s) => {
      if (!s.walk) return {};
      const was = s.walks[s.walk.id];
      return {
        walk: { ...s.walk, step, far: Math.max(s.walk.far, step) },
        walks: {
          ...s.walks,
          [s.walk.id]: { step: Math.max(step, was?.step ?? 0), done: was?.done ?? false },
        },
      };
    });
    persist();
  },
  rewindWalk: (step) => {
    setState((s) => (s.walk ? { walk: { ...s.walk, step, far: step } } : {}));
    persist();
  },
  completeWalk: () => {
    setState((s) => {
      if (!s.walk || s.walk.over) return {};
      const { id } = s.walk;
      const was = s.walks[id] ?? { step: s.walk.step, done: false };
      return {
        walk: { ...s.walk, over: true },
        walks: { ...s.walks, [id]: { step: was.step, done: true } },
        ...handOver(s, id),
      };
    });
    persist();
  },
  endWalk: (done) => {
    setState((s) => {
      if (!s.walk) return {};
      const { id } = s.walk;
      const was = s.walks[id] ?? { step: s.walk.step, done: false };
      return {
        walk: null,
        walks: { ...s.walks, [id]: { step: was.step, done: was.done || done } },
        ...(done ? handOver(s, id) : {}),
        selected: null,
      };
    });
    persist();
  },
  setHintsAt: (levelId, patch) => {
    setState((s) => {
      const was = s.hintsAt[levelId] ?? { step: 0 };
      return { hintsAt: { ...s.hintsAt, [levelId]: { ...was, ...patch } } };
    });
    persist();
  },
  setHintStep: (step) => getState().setHintsAt(getState().levelId, { step: Math.max(0, step) }),
  toggleFold: (id) => {
    setState((s) => {
      const key = slotKey(s.levelId, s.bot, spaceOf(s));
      const was = s.folds[key] ?? [];
      const next = was.includes(id) ? was.filter((x) => x !== id) : [...was, id];
      return { folds: { ...s.folds, [key]: next } };
    });
    persist();
  },
  setFolds: (ids) => {
    setState((s) => ({ folds: { ...s.folds, [slotKey(s.levelId, s.bot, spaceOf(s))]: ids } }));
    persist();
  },
  saveMyPart: (name, cls, sub) => {
    const id = `p${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
    setState((s) => ({
      myParts: [...s.myParts, { id, name: name.trim().slice(0, 40) || 'My part', cls, sub }],
    }));
    persist();
    return id;
  },
  renameMyPart: (id, name) => {
    const text = name.trim().slice(0, 40);
    if (text === '') return;
    setState((s) => ({ myParts: s.myParts.map((p) => (p.id === id ? { ...p, name: text } : p)) }));
    persist();
  },
  removeMyPart: (id) => {
    setState((s) => ({ myParts: s.myParts.filter((p) => p.id !== id) }));
    persist();
  },
  dismissLoadNote: () => setState({ loadNote: null }),
}));

/**
 * What a finished lesson leaves behind: its bots, trade types and desk become the player's own for
 * that level, if they have nothing there yet. A fund the player already has is never replaced.
 */
function handOver(s: State, id: string): Pick<State, 'drafts' | 'setups'> {
  const lv = LEVEL_BY_ID.get(s.levelId);
  const space = walkSpace(id);
  const untouched =
    !!lv && !s.setups[s.levelId] && levelBots(lv).every((_, k) => !s.drafts[slotKey(s.levelId, k)]);
  if (!lv || !untouched) return { drafts: s.drafts, setups: s.setups };
  const drafts = { ...s.drafts };
  levelBots(lv).forEach((_, k) => {
    const built = s.drafts[slotKey(s.levelId, k, space)];
    if (built) drafts[slotKey(s.levelId, k)] = built;
  });
  const setup = s.setups[space + s.levelId];
  return { drafts, setups: setup ? { ...s.setups, [s.levelId]: setup } : s.setups };
}

/** The playbook of the bot on the board (its starter until the player edits it). */
export function useDraft(): Playbook {
  const { drafts, levelId, bot, walk } = useStore();
  const lv = levelOf(levelId);
  const k = botIn(lv, bot);
  return drafts[slotKey(levelId, k, spaceOf({ walk }))] ?? levelBots(lv)[k]!.starter;
}

/**
 * The player's whole fund for a level: every bot's playbook and trade type, and the news desk.
 * Whatever the player has not touched is the level's starter. A saved trade type the level no
 * longer offers falls back to the level's default.
 */
export function loadoutOf(
  s: { drafts: Record<string, Playbook>; setups: Record<string, Setup> },
  levelId: string,
  space = '',
): Loadout {
  const lv = levelOf(levelId);
  const base = starterLoadout(lv);
  const setup = s.setups[space + levelId];
  const slots = levelBots(lv);
  return {
    bots: base.bots.map((b, k) => {
      const account = setup?.accounts[k];
      const slot = slots[k]!;
      return {
        playbook: s.drafts[slotKey(levelId, k, space)] ?? b.playbook,
        account: account && slot.accounts.includes(account) ? account : b.account,
        // A bot that may trade a perpetual carries its settings, held to what the level allows.
        ...(slot.accounts.includes('perp') ? dialsOf(slot, setup?.dials?.[k]) : {}),
      };
    }),
    desk: setup?.desk ?? base.desk,
  };
}

/** A bot's perpetual settings as saved, held to its level: a stop of the leverage setting, under the level's ceiling. */
function dialsOf(slot: BotSlot, saved: AccountDials | undefined): Required<AccountDials> {
  const d = botDials(slot, saved ?? {});
  return {
    leverage: Math.min(leverageStop(d.leverage), maxLeverage(slot)),
    margin: d.margin === 'cross' ? 'cross' : 'isolated',
  };
}

/** What a fund is set up with beside its playbooks, as the save keeps it. */
export function setupOf(fund: Loadout): Setup {
  const dials = fund.bots.map((b) =>
    b.leverage === undefined && b.margin === undefined
      ? undefined
      : {
          ...(b.leverage === undefined ? {} : { leverage: b.leverage }),
          ...(b.margin ? { margin: b.margin } : {}),
        },
  );
  return {
    accounts: fund.bots.map((b) => b.account),
    ...(dials.some(Boolean) ? { dials } : {}),
    desk: fund.desk,
  };
}

/** The current level's fund. The same object comes back until something in it changes. */
export function useLoadout(): Loadout {
  const { drafts, setups, levelId, walk } = useStore();
  const space = spaceOf({ walk });
  return useMemo(() => loadoutOf({ drafts, setups }, levelId, space), [drafts, setups, levelId, space]);
}

/** A level is open when the previous level has at least one star. */
/** The versions saved for the bot on the board, oldest first. */
export function versionsOf(s: Pick<State, 'versions' | 'levelId' | 'bot' | 'walk'>): Playbook[] {
  return s.versions[slotKey(s.levelId, s.bot, spaceOf(s))] ?? [];
}

/** How many tickets each bot may have here: the workshop's limit, or a lesson's level's own. */
export function slotLimit(s: Pick<State, 'walk'>, budget: number): number {
  return s.walk === null ? WORKSHOP_SLOTS : budget;
}

export function isUnlocked(id: string, progress: Record<string, Stars>): boolean {
  const lv = LEVEL_BY_ID.get(id);
  // Each campaign opens level by level from its own first one.
  const before = lv && previousLevel(lv);
  if (!before) return true;
  return (progress[before.id] ?? []).some(Boolean);
}

/** The game as it is saved: what the browser keeps, and what a copy of the game in a file holds. */
export function savedNow(): Saved {
  const s = useStore.getState();
  return {
    drafts: s.drafts,
    versions: s.versions,
    setups: s.setups,
    ran: s.ran,
    progress: s.progress,
    tutorialSeen: s.tutorialSeen,
    tutorialSkipped: s.tutorialSkipped,
    musicMuted: s.musicMuted,
    academy: s.academy,
    walks: s.walks,
    hintsAt: s.hintsAt,
    folds: s.folds,
    myParts: s.myParts,
    board: s.board,
    prefs: s.prefs,
    resume: s.resume,
  };
}

/**
 * Writes the game to the browser's store a moment after each change, and at once when the page is
 * hidden or closed (save/keep.ts). A private window can refuse to store anything: the game still plays,
 * and `saving` says that it is not being saved.
 */
export const keeper = makeKeeper({ game: savedNow, report: (saving) => useStore.setState({ saving }) });

function persist(): void {
  keeper.touch();
}

/**
 * This window's game is the one to keep, though the browser holds a newer one from another tab or
 * window, or from a newer copy of the game. That one is put aside first, as it is.
 */
export async function keepThisGame(): Promise<void> {
  try {
    const there = await readKept();
    if (there !== undefined) await putAside(there, 'replaced');
  } catch {
    // The write below says what is wrong with the browser's store.
  }
  await keeper.takeOver();
}

/**
 * Load the saved game. The game opens on the page of its address, a first visit too: nothing opens by
 * itself, and the main menu's first button offers the tutorial. `_front` (whether the address was the
 * front page) is no longer read; main.tsx still passes it.
 */
export async function loadSaved(_front = true): Promise<void> {
  try {
    const kept = await readKept();
    // Every part of the save is checked before the game takes it (save/read.ts).
    let read: ReadSave | null = null;
    try {
      read = kept === undefined ? null : readSave(kept);
    } catch {
      read = { ok: false, why: 'unreadable' };
    }
    if (read && (!read.ok || read.dropped.length > 0)) {
      // Nothing is thrown away unseen: the save as it was found is kept under another key, and the
      // player is told. A save that was refused whole leaves the game to start empty.
      const aside = await putAside(kept, read.ok ? 'dropped' : read.why);
      useStore.setState({
        loadNote: { kind: read.ok ? 'dropped' : read.why, dropped: read.ok ? read.dropped : [], aside },
      });
      // Told once: with the old save put aside, what the game holds now takes its place. A save from
      // a newer copy of the game is left where it is: reloading the page may bring the copy that reads it.
      if (aside && !(!read.ok && read.why === 'newer')) persist();
    }
    keeper.opened(read?.ok ? read.rev : 0, read && !read.ok && read.why === 'newer' ? 'newer' : null);
    const saved = read?.ok ? read.saved : undefined;
    if (saved) {
      // A game saved while "Continue" could still resume a lesson: lessons are picked up from Tutorial now.
      const kept = saved.resume ?? null;
      const resume = kept?.kind === 'level' || kept?.kind === 'lesson' ? kept : null;
      useStore.setState({
        drafts: saved.drafts,
        versions: saved.versions,
        setups: saved.setups ?? {},
        ran: saved.ran ?? {},
        progress: saved.progress,
        tutorialSeen: saved.tutorialSeen ?? false,
        tutorialSkipped: saved.tutorialSkipped ?? false,
        musicMuted: saved.musicMuted ?? false,
        academy: saved.academy ?? {},
        walks: saved.walks ?? {},
        hintsAt: saved.hintsAt ?? {},
        folds: saved.folds ?? {},
        myParts: saved.myParts ?? [],
        board: { ...BOARD_DEFAULTS, ...saved.board },
        prefs: { ...PREF_DEFAULTS, ...saved.prefs },
        resume,
        ...(resume?.kind === 'level' && LEVEL_BY_ID.has(resume.id) ? { levelId: resume.id } : {}),
        ...(resume?.kind === 'lesson' ? { lessonId: resume.id } : {}),
      });
    }
  } catch (err) {
    // The browser will not open its store (a private window can refuse): the game starts fresh, plays
    // as usual, and says that it is not being saved.
    keeper.refused(err);
  }
  keeper.listen();
  // A game the player has just loaded from a file says so, once (save/copy.ts).
  if (takeTold() === 'copy' && useStore.getState().loadNote === null)
    useStore.setState({ loadNote: { kind: 'copy', dropped: [], aside: false } });
  useStore.setState({ ready: true, tutorialSeen: true });
  navigator.storage?.persist?.().catch(() => {});
}
