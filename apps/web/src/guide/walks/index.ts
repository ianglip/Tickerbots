/**
 * Every hands-on lesson, in the order they are taught: the tutorial's four, then the hints of each
 * campaign level, then the tours of a screen. Pure data: the narrator's recorder imports this file too
 * (voice/lines.ts).
 */
import { HOSTED } from '../../hosted.ts';
import type { Step, Unit, Walk, Where } from '../types.ts';
import { walk as cascade } from './cascade.ts';
import { walk as cashCarry } from './cash-carry.ts';
import { walk as chanceMemory } from './chance-memory.ts';
import { walk as compete } from './compete.ts';
import { walk as editFaster } from './edit-faster.ts';
import { walk as firstBot } from './first-bot.ts';
import { walk as funding } from './funding.ts';
import { walk as goLive } from './go-live.ts';
import { walk as leverage } from './leverage.ts';
import { walk as neverCloses } from './never-closes.ts';
import { walk as ordersWait } from './orders-wait.ts';
import { walk as ownModel } from './own-model.ts';
import { walk as quoteSides } from './quote-sides.ts';
import { walk as readWire } from './read-wire.ts';
import { walk as secondOpinion } from './second-opinion.ts';
import { walk as shortIt } from './short-it.ts';
import { walk as staleQuotes } from './stale-quotes.ts';
import { walk as theExchange } from './the-exchange.ts';
import { walk as thePit } from './the-pit.ts';
import { walk as twoBots } from './two-bots.ts';
import { walk as yourBoard } from './your-board.ts';

/**
 * The units the lessons fall into. The first five carry the Academy's chapters of the same number: a
 * level's hints and the labs of its unit are about the same ideas.
 */
export const UNITS: Unit[] = [
  {
    n: 1,
    title: 'Foundations',
    blurb: 'Build your first bot, watch it trade, and learn your way around the board.',
  },
  {
    n: 2,
    title: 'Making markets',
    blurb: 'Earn the spread instead of paying it: orders that wait, and quotes on both sides.',
  },
  {
    n: 3,
    title: 'Signals and edge',
    blurb: 'Find the trades that beat their costs, and take only those.',
  },
  {
    n: 4,
    title: 'Risk, skill and the game',
    blurb: 'Chance, memory, and rules that weigh one reading against another.',
  },
  {
    n: 5,
    title: 'News, borrowing and teamwork',
    blurb:
      'A news desk that reads for your bots, trade types that borrow and sell short, and bots that talk.',
  },
  {
    n: 6,
    title: 'Live and competitive',
    blurb: 'Enter a bot for the real session, and play other players’ bots for rating.',
  },
];

/**
 * What the hosted build leaves out (hosted.ts): level 10's hints, about a news reader's language model,
 * and the tour of the Test arena.
 */
const NEEDS_SERVER: ReadonlySet<string> = new Set(['own-model', 'go-live']);

/**
 * In the order they are taught. A lesson that is not written yet (no steps) is left out, and so, on the
 * hosted build, is one that needs the game server.
 */
export const WALKS: Walk[] = [
  firstBot,
  thePit,
  editFaster,
  yourBoard,
  ordersWait,
  quoteSides,
  staleQuotes,
  chanceMemory,
  readWire,
  shortIt,
  secondOpinion,
  twoBots,
  ownModel,
  neverCloses,
  leverage,
  funding,
  cashCarry,
  cascade,
  theExchange,
  goLive,
  compete,
].filter((w) => w.steps.length > 0 && !(HOSTED && NEEDS_SERVER.has(w.id)));

export const WALK_BY_ID: ReadonlyMap<string, Walk> = new Map(WALKS.map((w) => [w.id, w]));

/** Every step of every lesson, by id: the narrator's lines are keyed the same way. */
export const STEP_BY_ID: ReadonlyMap<string, Step> = new Map(
  WALKS.flatMap((w) => w.steps.map((s) => [s.id, s] as const)),
);

/** The tutorial: the lessons the main menu lists, in order. */
export const TUTORIAL: Walk[] = WALKS.filter((w) => w.kind === 'tutorial');

/** The tours of a screen, each offered on the screen it is about. */
export const TOURS: Walk[] = WALKS.filter((w) => w.kind === 'tour');

const HINTS: ReadonlyMap<string, Walk> = new Map(
  WALKS.filter((w) => w.kind === 'hints' && w.levelId !== null).map((w) => [w.levelId!, w]),
);

/** The hints of a campaign level, or null when it has none. */
export function hintsOf(levelId: string): Walk | null {
  return HINTS.get(levelId) ?? null;
}

/** A lesson that names no place starts in the workshop when it has a level. Every tour names its own. */
function home(walk: Walk): Where {
  return walk.levelId ? { screen: 'workshop', view: 'bot', bot: 0 } : { screen: 'home' };
}

/** Where step `k` happens: the last place named at or before it. */
export function whereOf(walk: Walk, k: number): Where {
  for (let i = Math.min(k, walk.steps.length - 1); i >= 0; i--) {
    const w = walk.steps[i]?.where;
    if (w) return w;
  }
  return home(walk);
}

/** The tutorial lesson after this one: null after the last, and for anything that is not one. */
export function nextWalk(id: string): Walk | null {
  const k = TUTORIAL.findIndex((w) => w.id === id);
  return k >= 0 ? (TUTORIAL[k + 1] ?? null) : null;
}
