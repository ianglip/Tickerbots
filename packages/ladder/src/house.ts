/**
 * The house bots: funds the game enters in every arena itself, so that a new player always has
 * someone to play and a table is never empty. Each arena gets its level's starter fund, the fund the
 * level's lesson ends with (house.json, written by scripts/house.ts), and two more of that fund with
 * its numbers nudged. Their callsigns are made up (names.ts), and every table marks them as house bots.
 */
import { jitter, type LevelDef, type Loadout, starterLoadout } from '@tb/content';
import data from './house.json' with { type: 'json' };
import { HOUSE_NAMES } from './names.ts';
import { checkFund, LADDER_LEVELS } from './rules.ts';

export interface HouseBot {
  /** Its callsign. A callsign plays in several arenas, with a different fund in each. */
  name: string;
  levelId: string;
  fund: Loadout;
}

const FUNDS = data as unknown as Record<string, { lesson: string; fund: Loadout } | undefined>;
/** Callsigns that play as house bots. The rest of the names are for the pit behind the main menu. */
export const HOUSE_PLAYERS = 12;

/** The fund the level's lesson ends with: a bot that works there. */
export function lessonFund(levelId: string): Loadout | null {
  return FUNDS[levelId]?.fund ?? null;
}

/** The house bots of one arena. Each has passed the arena's own check, like a player's entry. */
export function houseBots(level: LevelDef): HouseBot[] {
  const at = Math.max(0, LADDER_LEVELS.indexOf(level.id));
  const built = lessonFund(level.id);
  const nudged = (seed: number): Loadout | null =>
    built && {
      ...built,
      bots: built.bots.map((b, k) => ({ ...b, playbook: jitter(b.playbook, seed * 7 + k) })),
    };
  const funds = [starterLoadout(level), built, nudged(at * 2 + 1), nudged(at * 2 + 2)];
  const out: HouseBot[] = [];
  funds.forEach((fund, j) => {
    if (!fund) return;
    const check = checkFund(level, JSON.parse(JSON.stringify(fund)));
    if (!check.fund) return;
    out.push({ name: HOUSE_NAMES[(at * 4 + j) % HOUSE_PLAYERS]!, levelId: level.id, fund: check.fund });
  });
  return out;
}
