/**
 * Hands-on lessons. A lesson (a "walk" in the code, to keep it apart from the Academy's labs) is a list
 * of steps played on the real screens: the workshop, the pit, the Test arena, the options. The coach
 * (Coach.tsx) shows one step at a time, rings the control it is about, and moves on when the player has
 * done it.
 *
 * There are three kinds (`Walk.kind`). The tutorial's lessons and the tours of a screen are locked:
 * while a step is open the rest of the game does not answer (lock.ts), and what is built is kept in a
 * save space of the lesson's own. A campaign level's hints are the same steps on the same strip with
 * nothing locked, played on the player's own bot for that level (hints.ts).
 *
 * Steps are data. A step says where it happens, what to ring, what must be true for it to count as
 * done, and how the ghost would do it when the player asks to be shown. Its words are also what the
 * narrator reads aloud, as they are written.
 */
import type { LevelDef, Loadout } from '@tb/content';
import type { Playbook } from '@tb/playbook';
import type { Screen, useStore } from '../store.ts';
import type { CoverKey } from './coverage.ts';

export type AppState = ReturnType<typeof useStore.getState>;

/** Where a step happens. The coach takes the player there when the step begins. */
export interface Where {
  screen: Screen;
  /** In the workshop: a bot's board, or the news desk. */
  view?: 'bot' | 'desk';
  /** In the workshop: which bot's board. */
  bot?: number;
}

/** What a check can look at. */
export interface Ctx {
  s: AppState;
  lv: LevelDef;
  /** The playbook on the board. */
  pb: Playbook;
  /** The lesson's whole fund on its level. */
  fund: Loadout;
  /** The first element a locator finds, or null (see find.ts for locators). */
  el(at: string): Element | null;
  /** The step began with the state as it was then: for "something changed" checks. */
  was: AppState;
}

/** One thing that must be true for a step to count as done. Shown to the player as a tick list. */
export interface Check {
  label: string;
  ok(c: Ctx): boolean;
  /** Counts once it has been seen true, even if it stops being true (a menu that opened and closed). */
  once?: boolean;
}

/** One move of the ghost. Locators are the ones find.ts reads. */
type Move =
  | { do: 'click'; at: string }
  /** Rest the pointer on something for a moment, the way a player reads a word's card. */
  | { do: 'hover'; at: string }
  /** Choose an option of a list, by its value. */
  | { do: 'pick'; at: string; value: string }
  /** Type into a field, replacing what is there. */
  | { do: 'type'; at: string; text: string }
  /** Tick or clear a checkbox. */
  | { do: 'check'; at: string; on: boolean }
  /** Right-click, then choose from the menu. "Add a part under this > Close" names two pages. */
  | { do: 'menu'; at: string; item: string }
  | { do: 'key'; key: string; ctrl?: boolean; shift?: boolean; alt?: boolean; at?: string }
  /** Carry a ticket or a part: onto a branch ticket (`into`), or to the slot before or after a ticket. */
  | { do: 'drag'; at: string; to: string; side: 'before' | 'after' | 'into' }
  | { do: 'wait'; ms: number }
  /** Wait until something on the page is there (or, with `gone`, is not). */
  | { do: 'until'; at: string; gone?: boolean }
  | { do: 'run'; fn: (c: Ctx) => void };

/** What the ghost does when the player asks to be shown. */
export type Auto = Move & {
  /** The move is skipped unless this holds when its turn comes. */
  when?(c: Ctx): boolean;
};

/**
 * What a step in the pit wants of the session. The coach sets it as the step begins, and again when the
 * step is started again, so the session never runs out under a step that is about something else. The
 * transport stays the player's (lock.ts): they may still play, scrub or run to the bell at any step.
 */
export interface PitScene {
  /**
   * The clock as the step begins. `hold` stops it (when nothing is said). `run` starts it, from the
   * opening bell if the session had run out. `keep` leaves it as the player has it.
   */
  clock?: 'hold' | 'run' | 'keep';
  /** The tick the step begins at: a number, or worked out from the run. Left out, the session stays where it is. */
  at?: number | ((c: Ctx) => number | null);
  /**
   * The results. `shut` keeps them away, even at the closing bell (when nothing is said). `auto` leaves
   * them as they are outside a lesson: they open at the bell, and stay away once the player has closed
   * them. `open` is for a step about the results: the session is put at its bell and they stay open
   * whatever the transport does.
   */
  results?: 'shut' | 'auto' | 'open';
}

export interface Step {
  /** Unique across every lesson: the narrator's line is keyed by it. */
  id: string;
  title: string;
  /** One or two plain sentences. Market words in it explain themselves. */
  body: string;
  /**
   * What the narrator says, where that is not the step as written. Left out, as it nearly always is,
   * the narrator reads the title and the words, with their signs said aloud (voice/speak.ts). A line
   * given here has to stay the step's own words but for a few (test/voice.test.ts). A `|` is a pause.
   */
  say?: string;
  /**
   * scene: a full-screen card, for the opening of a lesson.
   * look: something to notice; the player presses Next.
   * do: something to do; the step moves on when its checks hold.
   */
  kind: 'scene' | 'look' | 'do';
  /** Where the step happens. Left out, it stays where the step before it was. */
  where?: Where;
  /** What to ring: a locator, or (for a step with several moves) the one for the move that is next. */
  target?: string | ((c: Ctx) => string | null);
  /** A word or two on the ring: "Click this". */
  tag?: string | ((c: Ctx) => string | null);
  checks?: Check[];
  /** How the ghost does it. A `do` step without one cannot be shown. */
  auto?: Auto[];
  /**
   * While a step is open only its ringed control answers the player (lock.ts). These answer as well:
   * locators of other controls the step's words offer, `key:Ctrl+Z` for a key that works wherever the
   * pointer is, `menu:<locator>` for something that may be right-clicked, `drag:<locator>` for
   * something that may be carried.
   */
  also?: string[];
  /**
   * What the step's words send the eye to besides its ring: "the three stars should each show a tick",
   * "read the meter on the first ticket". These keep their full strength while the rest of the game is
   * dimmed (dim.ts). They do not answer: what answers is the ring and `also`.
   */
  read?: string[];
  /** The Next button's word on a scene or a look step. */
  next?: string;
  /** In the pit: the clock, the tick and the results as the step begins. Left out, the session is held and the results kept away. */
  pit?: PitScene;
  /** Runs once when the step begins, before anything is measured: sets the scene (selects a ticket, say). */
  enter?(c: Ctx): void;
  /**
   * The step is passed over when this holds as the player arrives at it: a step that needs the game
   * server while it is off, or one that explains what to do about that while it is on.
   */
  skip?(c: Ctx): boolean;
}

/**
 * tutorial: one of the lessons the main menu's Tutorial lists, locked step by step.
 * hints: a campaign level's hints, switched on in that level's workshop. Nothing is locked.
 * tour: a locked lesson about one screen, offered on that screen.
 */
export type WalkKind = 'tutorial' | 'hints' | 'tour';

export interface Walk {
  id: string;
  kind: WalkKind;
  /** The chapter of the Academy's labs that go deeper into the same ideas (UNITS). */
  unit: number;
  title: string;
  /** One sentence: what the player will have done by the end. */
  blurb: string;
  minutes: number;
  /** The campaign level it is played on; null for a tour that never opens the workshop. */
  levelId: string | null;
  /** The fund it starts from, when that is not the level's starter. */
  start?(lv: LevelDef): Loadout;
  /** The settings and screens it teaches (see coverage.ts). */
  covers: CoverKey[];
  steps: Step[];
}

export interface Unit {
  n: number;
  title: string;
  blurb: string;
}
