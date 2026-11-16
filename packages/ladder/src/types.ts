/**
 * What the competitive service says to the game: the shapes of its answers. The web client reads
 * these, and the service (service.ts) writes them.
 *
 * Every route is under /api/ladder and answers JSON. A refusal is `{ error, problems? }` with a status
 * of 400 or more, where `error` is a sentence fit to show the player.
 *
 *   GET  /state                      LadderState: who you are, every arena's table, your last matches
 *   POST /join    { name }           JoinResult: takes the callsign and signs this browser in
 *   POST /signin  { code }           { player }: signs this browser in with a sign-in code
 *   POST /signout                    { ok: true }
 *   POST /code                       { code }: a new sign-in code; the old one stops working
 *   POST /enter   { levelId, fund }  { arena }: the fund becomes the player's bot in that arena
 *   POST /withdraw { levelId }       { arena }: the player's bot leaves that arena, with its rating and record
 *   POST /delete  { name }           { ok: true }: the signed-in callsign, named, and everything under it is deleted
 *   POST /play    { levelId }        MatchResult: a ranked match against another player's bot
 */
import type { Loadout } from '@tb/content';

/**
 * How long a browser stays signed in: the life of the service's cookie, in days. The page says it in
 * its note on what competitive play keeps.
 */
export const SESSION_DAYS = 180;

export interface Player {
  id: string;
  /** The callsign, as the player typed it. */
  name: string;
}

/** One line of an arena's table. */
export interface ArenaRow {
  /** 1 is the top. */
  rank: number;
  name: string;
  /** This row is the signed-in player's. */
  you: boolean;
  /** A bot the game entered itself, so that an arena always has someone to play. */
  house: boolean;
  rating: number;
  played: number;
  won: number;
  lost: number;
  drawn: number;
}

/** The signed-in player's standing in one arena. */
export interface MyArena {
  rating: number;
  rank: number;
  played: number;
  won: number;
  lost: number;
  drawn: number;
  /** Tickets on the fund they entered, and when they entered it (epoch milliseconds). */
  tickets: number;
  enteredAt: number;
}

/** An arena: one campaign level's pit, with the table of everyone who has a bot in it. */
export interface ArenaBoard {
  levelId: string;
  /** Everyone with a bot here, house bots included, which can be more than `rows` lists. */
  entrants: number;
  /** The top of the table by rating, and the signed-in player's own row last if it is below that. */
  rows: ArenaRow[];
  /** Null until the signed-in player has entered a bot here. */
  mine: MyArena | null;
}

/** A player's place over every arena. House bots are not listed. */
export interface OverallRow {
  rank: number;
  name: string;
  you: boolean;
  /** Rating gained over the starting rating, added up over the arenas where it is a gain. */
  points: number;
  /** Arenas the player has a bot in. */
  arenas: number;
  /** Their highest rating in any arena. */
  best: number;
}

export interface MatchSide {
  name: string;
  house: boolean;
  /**
   * The side's bot has been withdrawn since, or its player has deleted their callsign: the match is
   * kept for the other side, and `name` says "a withdrawn bot" in place of a callsign.
   */
  withdrawn?: boolean;
  /** The side's score in dollars, added up over every run of the match. */
  scoreUsd: number;
  /** Rating before the match and after it. */
  before: number;
  after: number;
}

/** A match as one of its two players sees it. */
export interface MatchSummary {
  id: string;
  levelId: string;
  /** Epoch milliseconds. */
  at: number;
  you: MatchSide;
  them: MatchSide;
  outcome: 'win' | 'loss' | 'draw';
  /** You asked for this match. Otherwise another player was matched against your bot. */
  challenger: boolean;
}

/** One run of a match: a practice day with both funds in the pit. Every day is run in both seats. */
export interface MatchLeg {
  /** The practice day (levelDay's `variant`). */
  variant: number;
  /** Your fund sat first. Replaying the day with your fund as the player and theirs as the guest gives this run. */
  home: boolean;
  youUsd: number;
  themUsd: number;
}

export interface MatchResult extends MatchSummary {
  legs: MatchLeg[];
  /** Both funds as they played, so the game can replay any day of the match in the pit. */
  replay: { you: Loadout; them: Loadout };
}

export interface LadderState {
  me: Player | null;
  /** One per campaign level, in the campaign's order. */
  arenas: ArenaBoard[];
  overall: OverallRow[];
  /** The signed-in player's latest matches, newest first: the ones they asked for and the ones others played against their bot. */
  recent: MatchSummary[];
}

export interface JoinResult {
  player: Player;
  /** Shown once. The only way to use this callsign in another browser. */
  code: string;
}

/** What a refusal carries. */
export interface LadderError {
  error: string;
  /** What is wrong with the fund, a sentence each. */
  problems?: string[];
}
