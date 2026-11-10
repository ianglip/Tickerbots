/** App state: screens, drafts and versions per level, campaign progress, and the current run. */
import {
  type AccountId,
  LEVEL_BY_ID,
  LEVELS,
  type LevelDef,
  type Loadout,
  levelBots,
  type StarResult,
  starterLoadout,
} from '@tb/content';
import type { DeskSpec } from '@tb/desk';
import type { Playbook } from '@tb/playbook';
import { get, set } from 'idb-keyval';
import { useMemo } from 'react';
import { create } from 'zustand';
import { clone } from './editor/ops.ts';
import type { DayStats, RunView } from './sim/types.ts';

export type Screen = 'home' | 'academy' | 'workshop' | 'arena' | 'live';
/** The narrated tours: the first-visit one, and the one that opens with chapter 2. */
export type Tour = 'basics' | 'wire';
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
  /** Market words in lessons and the tour explain themselves when pointed at. */
  hints: boolean;
}

export const PREF_DEFAULTS: Prefs = { backdrop: 'animated', hints: true };

/** Where "Continue" on the main menu goes back to. */
export interface Resume {
  kind: 'lesson' | 'level';
  id: string;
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
  /** Absent until the player changes the level's starter desk. */
  desk?: DeskSpec;
}

interface Saved {
  /** Playbooks by slot (see slotKey): one per bot of every level the player has edited. */
  drafts: Record<string, Playbook>;
  /** Saved versions, by the same slots. */
  versions: Record<string, Playbook[]>;
  /** Trade types and news desks, by level. */
  setups?: Record<string, Setup>;
  /** The fund as it last ran, by level: what the analyst compares the draft with. */
  ran?: Record<string, Loadout>;
  progress: Record<string, Stars>;
  /** The tutorial has been finished or skipped once; it no longer opens by itself. */
  tutorialSeen?: boolean;
  /** The same for the tour of the news desk, trade types and the radio. */
  wireTourSeen?: boolean;
  musicMuted?: boolean;
  academy?: Record<string, LessonProgress>;
  board?: BoardPrefs;
  prefs?: Prefs;
  resume?: Resume | null;
}

interface State extends Saved {
  setups: Record<string, Setup>;
  ran: Record<string, Loadout>;
  prefs: Prefs;
  resume: Resume | null;
  ready: boolean;
  screen: Screen;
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
  busy: string | null;
  tutorialOpen: boolean;
  /** Which tour is open, or was last. */
  tour: Tour;
  /** The screen the tour was opened from: skipping it goes back there. */
  tourFrom: Screen;
  optionsOpen: boolean;
  /** The Academy lesson open in the lab. */
  lessonId: string | null;
  tick: number;
  playing: boolean;
  speed: number;
  go(screen: Screen): void;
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
  /** Replace the level's news desk; null puts the starter desk back. */
  setDesk(desk: DeskSpec | null): void;
  /** Replace the level's whole fund: every bot's playbook and trade type, and the desk. */
  setFund(fund: Loadout): void;
  select(id: string | null): void;
  setRun(run: RunView | null): void;
  setRunStars(stars: StarResult[], days?: DayStats[]): void;
  setBusy(b: string | null): void;
  setTick(t: number): void;
  setPlaying(p: boolean): void;
  setSpeed(s: number): void;
  /** Keep a copy of the playbook of the bot on the board. */
  saveVersion(pb: Playbook): void;
  /** Remember the fund a session was just run with. */
  markRan(loadout: Loadout): void;
  openTutorial(tour?: Tour): void;
  closeTutorial(): void;
  setMusicMuted(muted: boolean): void;
  openLesson(id: string): void;
  /** Count a tried setting (deduplicated) and whether that run passed the lesson. */
  recordExperiment(lessonId: string, key: string, passed: boolean): void;
  setPrediction(lessonId: string, choice: number): void;
  setBoard(patch: Partial<BoardPrefs>): void;
  setOptions(open: boolean): void;
  setPrefs(patch: Partial<Prefs>): void;
  /** Wipe bots, stars and lessons. Sound, display and board settings stay. */
  resetProgress(): void;
}

const KEY = 'tickerbots/v1';

/** Where a bot's playbook is kept: under the level's id for its first bot, "L9#1" for its second. */
export function slotKey(levelId: string, bot: number): string {
  return bot === 0 ? levelId : `${levelId}#${bot}`;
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
  screen: 'home',
  levelId: 'L1',
  bot: 0,
  deskOpen: false,
  selected: null,
  run: null,
  runStars: null,
  runDays: null,
  busy: null,
  tutorialOpen: false,
  tour: 'basics',
  tourFrom: 'home',
  optionsOpen: false,
  tutorialSeen: false,
  wireTourSeen: false,
  musicMuted: false,
  academy: {},
  board: BOARD_DEFAULTS,
  prefs: PREF_DEFAULTS,
  resume: null,
  lessonId: null,
  tick: 0,
  playing: false,
  speed: 60,
  drafts: {},
  versions: {},
  setups: {},
  ran: {},
  progress: {},
  go: (screen) => {
    // Visiting the workshop or an open lesson is what "Continue" comes back to.
    const { levelId, lessonId, tutorialOpen } = getState();
    const resume: Resume | null = tutorialOpen
      ? null
      : screen === 'workshop'
        ? { kind: 'level', id: levelId }
        : screen === 'academy' && lessonId
          ? { kind: 'lesson', id: lessonId }
          : null;
    setState(resume ? { screen, resume } : { screen });
    if (resume) persist();
  },
  openLevel: (id) => {
    setState({
      levelId: id,
      bot: 0,
      deskOpen: false,
      screen: 'workshop',
      selected: null,
      resume: { kind: 'level', id },
    });
    persist();
    // The first level with a news desk opens with a tour of what is new.
    const s = getState();
    if (hasFund(levelOf(id)) && s.tutorialSeen && !s.wireTourSeen && !s.tutorialOpen) s.openTutorial('wire');
  },
  setBot: (bot) =>
    setState((s) => ({ bot: botIn(levelOf(s.levelId), bot), deskOpen: false, selected: null })),
  setDeskOpen: (deskOpen) => setState({ deskOpen }),
  setDraft: (pb) => {
    setState((s) => ({ drafts: { ...s.drafts, [slotKey(s.levelId, s.bot)]: pb } }));
    persist();
  },
  resetDraft: () => {
    const { levelId, bot } = getState();
    getState().setDraft(clone(levelBots(levelOf(levelId))[bot]!.starter));
  },
  setAccount: (bot, account) => {
    setState((s) => {
      const lv = levelOf(s.levelId);
      const prev = s.setups[s.levelId];
      const accounts = levelBots(lv).map((slot, k) =>
        k === bot ? account : (prev?.accounts[k] ?? slot.accounts[0]!),
      );
      return { setups: { ...s.setups, [s.levelId]: { ...prev, accounts } } };
    });
    persist();
  },
  setDesk: (desk) => {
    setState((s) => {
      const prev = s.setups[s.levelId] ?? { accounts: [] };
      return { setups: { ...s.setups, [s.levelId]: { accounts: prev.accounts, ...(desk ? { desk } : {}) } } };
    });
    persist();
  },
  select: (id) => setState({ selected: id }),
  setRun: (run) => setState({ run, runStars: null, runDays: null, tick: 0, playing: run !== null }),
  setRunStars: (stars, days) => {
    // Credit the level that was run, even if the player has opened another one since.
    const { run, progress } = getState();
    const levelId = run?.levelId ?? getState().levelId;
    const prev = progress[levelId] ?? [false, false, false];
    const next = prev.map((p, k) => p || stars[k]!.earned) as Stars;
    setState({ runStars: stars, runDays: days ?? null, progress: { ...progress, [levelId]: next } });
    persist();
  },
  setFund: (fund) => {
    setState((s) => {
      const drafts = { ...s.drafts };
      fund.bots.forEach((b, k) => {
        drafts[slotKey(s.levelId, k)] = clone(b.playbook);
      });
      const setup: Setup = { accounts: fund.bots.map((b) => b.account), desk: fund.desk };
      return { drafts, setups: { ...s.setups, [s.levelId]: setup }, selected: null };
    });
    persist();
  },
  setBusy: (busy) => setState({ busy }),
  setTick: (tick) => setState({ tick }),
  setPlaying: (playing) => setState({ playing }),
  setSpeed: (speed) => setState({ speed }),
  openTutorial: (which) =>
    setState((s) => {
      // A click handler may hand this its event: anything that is not the wire tour is the basics.
      const tour: Tour = which === 'wire' ? 'wire' : 'basics';
      return {
        tutorialOpen: true,
        tour,
        tourFrom: s.screen,
        screen: 'workshop',
        optionsOpen: false,
        // The basics are shown on a board, not on a news desk.
        deskOpen: tour === 'wire' ? s.deskOpen : false,
      };
    }),
  closeTutorial: () => {
    setState((s) =>
      s.tour === 'wire'
        ? { tutorialOpen: false, wireTourSeen: true, deskOpen: false }
        : { tutorialOpen: false, tutorialSeen: true },
    );
    persist();
  },
  setMusicMuted: (musicMuted) => {
    setState({ musicMuted });
    persist();
  },
  openLesson: (id) => {
    setState({ lessonId: id, screen: 'academy', resume: { kind: 'lesson', id } });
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
  resetProgress: () => {
    setState({
      drafts: {},
      versions: {},
      setups: {},
      ran: {},
      progress: {},
      academy: {},
      resume: null,
      run: null,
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
      const key = slotKey(s.levelId, s.bot);
      const list = s.versions[key] ?? [];
      const last = list[list.length - 1];
      if (last && JSON.stringify(last) === JSON.stringify(pb)) return {};
      return { versions: { ...s.versions, [key]: [...list, clone(pb)].slice(-30) } };
    });
    persist();
  },
  markRan: (loadout) => {
    setState((s) => ({ ran: { ...s.ran, [s.levelId]: loadout } }));
    persist();
  },
}));

/** The playbook of the bot on the board (its starter until the player edits it). */
export function useDraft(): Playbook {
  const { drafts, levelId, bot } = useStore();
  const lv = levelOf(levelId);
  const k = botIn(lv, bot);
  return drafts[slotKey(levelId, k)] ?? levelBots(lv)[k]!.starter;
}

/**
 * The player's whole fund for a level: every bot's playbook and trade type, and the news desk.
 * Whatever the player has not touched is the level's starter. A saved trade type the level no
 * longer offers falls back to the level's default.
 */
export function loadoutOf(
  s: { drafts: Record<string, Playbook>; setups: Record<string, Setup> },
  levelId: string,
): Loadout {
  const lv = levelOf(levelId);
  const base = starterLoadout(lv);
  const setup = s.setups[levelId];
  const slots = levelBots(lv);
  return {
    bots: base.bots.map((b, k) => {
      const account = setup?.accounts[k];
      return {
        playbook: s.drafts[slotKey(levelId, k)] ?? b.playbook,
        account: account && slots[k]!.accounts.includes(account) ? account : b.account,
      };
    }),
    desk: setup?.desk ?? base.desk,
  };
}

/** The current level's fund. The same object comes back until something in it changes. */
export function useLoadout(): Loadout {
  const { drafts, setups, levelId } = useStore();
  return useMemo(() => loadoutOf({ drafts, setups }, levelId), [drafts, setups, levelId]);
}

/** The first level played with a fund: where the second tour is shown when no such level is open. */
export const FIRST_FUND_LEVEL = LEVELS.find(hasFund)?.id ?? null;

/** Open the tour of the news desk, trade types and the radio, on a level that has them. */
export function openWireTour(): void {
  const s = useStore.getState();
  if (!hasFund(levelOf(s.levelId))) {
    if (!FIRST_FUND_LEVEL) return;
    useStore.setState({ levelId: FIRST_FUND_LEVEL, bot: 0, deskOpen: false, selected: null });
  }
  useStore.getState().openTutorial('wire');
}

/** A level is open when the previous level has at least one star. */
export function isUnlocked(id: string, progress: Record<string, Stars>): boolean {
  const k = LEVELS.findIndex((l) => l.id === id);
  if (k <= 0) return true;
  return (progress[LEVELS[k - 1]!.id] ?? []).some(Boolean);
}

let timer: ReturnType<typeof setTimeout> | null = null;
function persist(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    const s = useStore.getState();
    const saved: Saved = {
      drafts: s.drafts,
      versions: s.versions,
      setups: s.setups,
      ran: s.ran,
      progress: s.progress,
      tutorialSeen: s.tutorialSeen,
      wireTourSeen: s.wireTourSeen,
      musicMuted: s.musicMuted,
      academy: s.academy,
      board: s.board,
      prefs: s.prefs,
      resume: s.resume,
    };
    set(KEY, saved).catch(() => {
      // Private windows can refuse storage; the game still works for this session.
    });
  }, 250);
}

export async function loadSaved(): Promise<void> {
  try {
    const saved = (await get(KEY)) as Saved | undefined;
    if (saved) {
      const resume = saved.resume ?? null;
      useStore.setState({
        drafts: saved.drafts,
        versions: saved.versions,
        setups: saved.setups ?? {},
        ran: saved.ran ?? {},
        progress: saved.progress,
        tutorialSeen: saved.tutorialSeen ?? false,
        wireTourSeen: saved.wireTourSeen ?? false,
        musicMuted: saved.musicMuted ?? false,
        academy: saved.academy ?? {},
        board: { ...BOARD_DEFAULTS, ...saved.board },
        prefs: { ...PREF_DEFAULTS, ...saved.prefs },
        resume,
        ...(resume?.kind === 'level' && LEVEL_BY_ID.has(resume.id) ? { levelId: resume.id } : {}),
        ...(resume?.kind === 'lesson' ? { lessonId: resume.id } : {}),
      });
    }
  } catch {
    // Storage unavailable: start fresh.
  }
  // First visit: the tutorial opens by itself, over the workshop it walks through.
  // After that the game opens on the main menu.
  useStore.setState((s) =>
    s.tutorialSeen
      ? { ready: true }
      : { ready: true, tutorialOpen: true, tourFrom: 'home', screen: 'workshop' },
  );
  navigator.storage?.persist?.().catch(() => {});
}
