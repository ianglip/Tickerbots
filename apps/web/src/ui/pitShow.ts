/**
 * What the pit behind the main menu plays (ui/Backdrop.tsx): real sessions of the levels of the campaign the
 * game is on, each with the bot its lesson ends with, one after another.
 *
 *   showLevels which levels of a campaign it plays
 *   playlist   which level comes next, on which practice day, and who else is seated
 *   castOf     the funds of a session, and a player's name for every fund in its pit
 *   stage      asks the simulation worker for the session and gives it those names
 *
 * Nothing here is random from run to run: a seed fixes the whole order. The bots shown are the house
 * bots of ranked play (the fund a level's lesson ends with, and copies of it with their numbers nudged)
 * under their made-up callsigns. The level's house traders get callsigns too, so nobody in the menu's
 * pit is "You", "Lazy Larry" or a run from before.
 */
import {
  type Guest,
  LEVEL_BY_ID,
  type LevelDef,
  type Loadout,
  levelsOf,
  type Market,
  starterLoadout,
} from '@tb/content';
import { HOUSE_NAMES, HOUSE_PLAYERS, type HouseBot, houseBots, lessonFund } from '@tb/ladder';
import type { RunView } from '../sim/types.ts';

/** The menu's pit plays at 180 times real time. */
export const SHOW_SPEED = 180;
/** Practice days 80,000 to 89,999 are the menu's own: nothing else in the game plays them. */
export const SHOW_FIRST_DAY = 80_000;
export const SHOW_DAYS = 10_000;
/** How many days in a row a session may try before it settles for the best of them. */
const TRIES = 12;
/** House traders in a level's pit from which there is no room for a second player. */
const FULL_PIT = 6;
/**
 * The first names of HOUSE_NAMES are the house bots' callsigns on the arenas' tables (ladder/house.ts).
 * The rest are kept for this pit: they name the house traders here.
 */
export const HOUSE_CALLSIGNS = HOUSE_PLAYERS;

export interface Show {
  levelId: string;
  /**
   * Practice days to try, in order. The one played is the first on which the fund in focus ends in
   * profit and ahead of every house trader: the menu shows bots that work, on days they do.
   */
  days: number[];
  /** Which copy of the lesson's fund trades beside it as a second player; null when it plays alone. */
  guest: number | null;
  /** Which of the fund's bots the panels follow. */
  focus: number;
  /** Seeds who the level's house traders are called. */
  names: number;
}

/** A small repeatable generator of whole numbers below `n` (mulberry32). */
export function dice(seed: number): (n: number) => number {
  let a = seed >>> 0;
  return (n) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}

function shuffled<T>(list: readonly T[], roll: (n: number) => number): T[] {
  const out = [...list];
  for (let k = out.length - 1; k > 0; k--) {
    const j = roll(k + 1);
    [out[k], out[j]] = [out[j]!, out[k]!];
  }
  return out;
}

/**
 * The levels of a campaign the menu's pit plays: those with a fund their lesson ends with (the house
 * bots' fund, packages/ladder/src/house.json). A level waits for its fund before it is shown, so the
 * menu shows bots that work. While a campaign has no such fund at all, its levels are played with
 * their starter funds instead, on the best of the days a session tries.
 */
export function showLevels(market: Market): LevelDef[] {
  const all = levelsOf(market);
  const built = all.filter((l) => lessonFund(l.id) !== null);
  return built.length > 0 ? built : all;
}

/**
 * The sessions to play, one per call, without end. Every level of the campaign comes up once before any
 * comes up again, in an order shuffled afresh each round, and never the same level twice running.
 */
export function playlist(seed: number, market: Market = 'stocks'): () => Show {
  const levels = showLevels(market);
  const roll = dice(seed);
  let round: LevelDef[] = [];
  let last: string | null = null;
  return () => {
    if (round.length === 0) {
      round = shuffled(levels, roll);
      // A new round may not open with the level the last one closed on.
      if (round.length > 1 && round[0]!.id === last) {
        const j = 1 + roll(round.length - 1);
        [round[0], round[j]] = [round[j]!, round[0]!];
      }
    }
    const level = round.shift()!;
    last = level.id;
    const first = roll(SHOW_DAYS);
    const seated = roll(2) === 0;
    const copy = roll(2);
    return {
      levelId: level.id,
      days: Array.from({ length: TRIES }, (_, k) => SHOW_FIRST_DAY + ((first + k) % SHOW_DAYS)),
      // A level with no house traders would be one lane on its own: it always gets a second player.
      // One whose pit is full of them already never does: an eighth lane is one too many to read.
      guest: level.rivals.length < FULL_PIT && (seated || level.rivals.length === 0) ? copy : null,
      focus: roll(level.bots?.length ?? 1),
      names: roll(1_000_000),
    };
  };
}

/** The one session the still picture is taken from: two snipers and two house traders. */
export const STILL_SHOW: Show = {
  levelId: 'L4',
  days: Array.from({ length: TRIES }, (_, k) => SHOW_FIRST_DAY + k),
  guest: 0,
  focus: 0,
  names: 4,
};

/** The still picture of a campaign: the stock one's, or a coin level with a wave of forced closes in it. */
export function stillShow(market: Market): Show {
  if (market === 'stocks') return STILL_SHOW;
  const levels = showLevels(market);
  const level = levels.find((l) => l.id === 'C5') ?? levels[0]!;
  return { ...STILL_SHOW, levelId: level.id, guest: null };
}

/** Who plays a session. */
export interface Cast {
  /** The fund in focus: the one the level's lesson ends with. */
  fund: Loadout;
  /** A second player's fund, when one is seated. */
  guests: Guest[];
  /** A player's name for every fund in the pit, by fund: the one in focus, the guests, then the house traders. */
  names: string[];
}

const HOUSE = new Map<string, HouseBot[]>();

/** A level's house bots, worked out once: each is checked against the arena's rules, which takes a moment. */
function houseOf(level: LevelDef): HouseBot[] {
  let hit = HOUSE.get(level.id);
  if (!hit) {
    hit = houseBots(level);
    HOUSE.set(level.id, hit);
  }
  return hit;
}

export function castOf(show: Show): Cast {
  const level = LEVEL_BY_ID.get(show.levelId);
  if (!level) throw new Error(`no level ${show.levelId}`);
  // The house bots of a level's arena, in order: its starter, the lesson's fund, then nudged copies of it.
  const house = houseOf(level);
  const lead = house[1] ?? house[0];
  const copies = house.slice(2);
  const second = show.guest === null ? undefined : copies[show.guest % Math.max(1, copies.length)];
  const guests = second ? [{ name: second.name, loadout: second.fund }] : [];
  // The house traders (Lazy Larry and the rest) go by callsigns no house bot plays under in any arena.
  const playing = new Set(house.map((h) => h.name));
  const spare = shuffled(
    HOUSE_NAMES.slice(HOUSE_CALLSIGNS).filter((n) => !playing.has(n)),
    dice(show.names),
  );
  return {
    fund: lessonFund(level.id) ?? starterLoadout(level),
    guests,
    names: [
      lead?.name ?? spare.pop()!,
      ...guests.map((g) => g.name),
      ...level.rivals.map((_, k) => spare[k % spare.length]!),
    ],
  };
}

/** A three-letter badge for a name, as on a trading jacket, that nobody in the pit wears yet. */
function badgeFor(name: string, used: Set<string>): string {
  const letters = name.replace(/[^A-Za-z]/g, '').toUpperCase() || 'BOT';
  const tries = [letters.slice(0, 3), `${letters[0]}${letters.slice(-2)}`, `${letters.slice(0, 2)}X`];
  for (let k = 0; k < 26; k++) tries.push(`${letters[0]}${String.fromCharCode(65 + k)}X`);
  const pick = tries.find((c) => c.length === 3 && !used.has(c)) ?? letters.slice(0, 3).padEnd(3, 'X');
  used.add(pick);
  return pick;
}

/**
 * A copy of a run in which every fund goes by a player's name, `names[fund]`. The fund in focus is no
 * longer "You" (`owner` names it), the house traders lose their own names, and no run is raced beside it.
 */
export function recast(run: RunView, names: readonly string[]): RunView {
  const mine = run.units[run.player]?.fund ?? 0;
  const nameOf = (fund: number, fallback: string) => names[fund] ?? fallback;
  const used = new Set<string>();
  const units = run.units.map((u) => {
    // Every bot of a fund goes by its player's name: the lanes and the standings are named after the
    // first of them, and the tape says whose trade it was.
    const who = nameOf(u.fund, u.name);
    return {
      ...u,
      name: who,
      badge: badgeFor(who, used),
      // The panels take every fund that is not a house trader's for the player's own. Here only the
      // fund in focus is: a second player's fund keeps its own lane, under its own name.
      npc: u.fund !== mine,
    };
  });
  const unitName = new Map(units.map((u) => [u.id, u.name]));
  const was = new Map(run.results.map((f) => [f.name, nameOf(f.id, f.name)]));
  const { pace: _raced, ...rest } = run;
  return {
    ...rest,
    owner: nameOf(mine, 'Player'),
    units,
    results: run.results.map((f) => ({
      ...f,
      name: nameOf(f.id, f.name),
      units: f.units.map((u) => ({ ...u, name: unitName.get(u.id) ?? u.name })),
    })),
    day: run.day && {
      ...run.day,
      pickedBy: Object.fromEntries(Object.entries(run.day.pickedBy).map(([k, v]) => [was.get(k) ?? k, v])),
    },
  };
}

/** The simulation worker's `pit`: a practice day of a level, with guests seated. */
export type Pit = (
  levelId: string,
  fund: Loadout,
  variant: number,
  guests: Guest[],
  focus: number,
) => Promise<RunView> | RunView;

/** What the fund in focus made on a run, in dollars. */
export function focusPnl(run: RunView): number {
  const fund = run.units[run.player]?.fund ?? 0;
  return (run.results.find((f) => f.id === fund)?.pnl ?? 0) / 10_000;
}

/**
 * How well a day shows the bot off: 2 when its fund ends in profit and ahead of every house trader
 * (a second player's copy of it may still beat it), 1 when it only ends in profit, 0 when it loses.
 */
export function showing(run: RunView): 0 | 1 | 2 {
  const mine = focusPnl(run);
  if (mine < 1) return 0;
  return run.results.every((f) => !f.npc || f.pnl / 10_000 < mine) ? 2 : 1;
}

/**
 * A session ready to play, under the cast's names: the first of the show's days that shows the bot
 * off at its best, or failing that the best of them. Null when `gone` says nobody is waiting.
 */
export async function stage(
  show: Show,
  pit: Pit,
  gone: () => boolean = () => false,
): Promise<RunView | null> {
  const cast = castOf(show);
  let best: RunView | null = null;
  for (const day of show.days) {
    if (gone()) return null;
    const run = await pit(show.levelId, cast.fund, day, cast.guests, show.focus);
    const better = best === null || showing(run) > showing(best);
    if (better || (showing(run) === showing(best!) && focusPnl(run) > focusPnl(best!))) best = run;
    if (showing(run) === 2) break;
  }
  return best && !gone() ? recast(best, cast.names) : null;
}
