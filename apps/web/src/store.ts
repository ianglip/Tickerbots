/** App state: screens, drafts and versions per level, campaign progress, and the current run. */
import { LEVEL_BY_ID, LEVELS, type StarResult } from '@tb/content';
import type { Playbook } from '@tb/playbook';
import { get, set } from 'idb-keyval';
import { create } from 'zustand';
import { clone } from './editor/ops.ts';
import type { DayStats, RunView } from './sim/types.ts';

export type Screen = 'campaign' | 'workshop' | 'arena' | 'live';
export type Stars = [boolean, boolean, boolean];

interface Saved {
  drafts: Record<string, Playbook>;
  versions: Record<string, Playbook[]>;
  progress: Record<string, Stars>;
}

interface State extends Saved {
  ready: boolean;
  screen: Screen;
  levelId: string;
  selected: string | null;
  run: RunView | null;
  runStars: StarResult[] | null;
  /** The run's hidden star days, measured with the stars (null until they finish). */
  runDays: DayStats[] | null;
  busy: string | null;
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
}

const KEY = 'tickerbots/v1';

export const useStore = create<State>((setState, getState) => ({
  ready: false,
  screen: 'campaign',
  levelId: 'L1',
  selected: null,
  run: null,
  runStars: null,
  runDays: null,
  busy: null,
  tick: 0,
  playing: false,
  speed: 60,
  drafts: {},
  versions: {},
  progress: {},
  go: (screen) => setState({ screen }),
  openLevel: (id) => setState({ levelId: id, screen: 'workshop', selected: null }),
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
    const { drafts, versions, progress } = useStore.getState();
    set(KEY, { drafts, versions, progress } satisfies Saved).catch(() => {
      // Private windows can refuse storage; the game still works for this session.
    });
  }, 250);
}

export async function loadSaved(): Promise<void> {
  try {
    const saved = (await get(KEY)) as Saved | undefined;
    if (saved)
      useStore.setState({ drafts: saved.drafts, versions: saved.versions, progress: saved.progress });
  } catch {
    // Storage unavailable: start fresh.
  }
  useStore.setState({ ready: true });
  navigator.storage?.persist?.().catch(() => {});
}
