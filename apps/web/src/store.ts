/** App state: screens, drafts and versions per level, campaign progress, and the current run. */
import { LEVEL_BY_ID, LEVELS, type StarResult } from '@tb/content';
import type { Playbook } from '@tb/playbook';
import { get, set } from 'idb-keyval';
import { create } from 'zustand';
import { clone } from './editor/ops.ts';
import type { DayStats, RunView } from './sim/types.ts';

export type Screen = 'home' | 'academy' | 'workshop' | 'arena' | 'live';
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

interface Saved {
  drafts: Record<string, Playbook>;
  versions: Record<string, Playbook[]>;
  progress: Record<string, Stars>;
  /** The tutorial has been finished or skipped once; it no longer opens by itself. */
  tutorialSeen?: boolean;
  musicMuted?: boolean;
  academy?: Record<string, LessonProgress>;
  board?: BoardPrefs;
  prefs?: Prefs;
  resume?: Resume | null;
}

interface State extends Saved {
  prefs: Prefs;
  resume: Resume | null;
  ready: boolean;
  screen: Screen;
  levelId: string;
  selected: string | null;
  run: RunView | null;
  runStars: StarResult[] | null;
  /** The run's hidden star days, measured with the stars (null until they finish). */
  runDays: DayStats[] | null;
  busy: string | null;
  tutorialOpen: boolean;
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
  setDraft(pb: Playbook): void;
  resetDraft(): void;
  select(id: string | null): void;
  setRun(run: RunView | null): void;
  setRunStars(stars: StarResult[], days?: DayStats[]): void;
  setBusy(b: string | null): void;
  setTick(t: number): void;
  setPlaying(p: boolean): void;
  setSpeed(s: number): void;
  saveVersion(pb: Playbook): void;
  openTutorial(): void;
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

export const useStore = create<State>((setState, getState) => ({
  ready: false,
  screen: 'home',
  levelId: 'L1',
  selected: null,
  run: null,
  runStars: null,
  runDays: null,
  busy: null,
  tutorialOpen: false,
  tourFrom: 'home',
  optionsOpen: false,
  tutorialSeen: false,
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
    setState({ levelId: id, screen: 'workshop', selected: null, resume: { kind: 'level', id } });
    persist();
  },
  setDraft: (pb) => {
    setState((s) => ({ drafts: { ...s.drafts, [s.levelId]: pb } }));
    persist();
  },
  resetDraft: () => {
    const lv = LEVEL_BY_ID.get(getState().levelId)!;
    getState().setDraft(clone(lv.starter));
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
  setBusy: (busy) => setState({ busy }),
  setTick: (tick) => setState({ tick }),
  setPlaying: (playing) => setState({ playing }),
  setSpeed: (speed) => setState({ speed }),
  openTutorial: () =>
    setState((s) => ({ tutorialOpen: true, tourFrom: s.screen, screen: 'workshop', optionsOpen: false })),
  closeTutorial: () => {
    setState({ tutorialOpen: false, tutorialSeen: true });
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
      progress: {},
      academy: {},
      resume: null,
      run: null,
      runStars: null,
      runDays: null,
      levelId: 'L1',
      lessonId: null,
      selected: null,
      tick: 0,
      playing: false,
    });
    persist();
  },
  saveVersion: (pb) => {
    setState((s) => {
      const list = s.versions[s.levelId] ?? [];
      const last = list[list.length - 1];
      if (last && JSON.stringify(last) === JSON.stringify(pb)) return {};
      return { versions: { ...s.versions, [s.levelId]: [...list, clone(pb)].slice(-30) } };
    });
    persist();
  },
}));

/** The draft for the current level (the level's starter until the player edits it). */
export function useDraft(): Playbook {
  const { drafts, levelId } = useStore();
  return drafts[levelId] ?? LEVEL_BY_ID.get(levelId)!.starter;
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
      progress: s.progress,
      tutorialSeen: s.tutorialSeen,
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
        progress: saved.progress,
        tutorialSeen: saved.tutorialSeen ?? false,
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
