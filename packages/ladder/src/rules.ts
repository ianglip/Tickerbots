/**
 * The rules of ranked play: which pits are arenas, what may be entered, how a match is played and
 * scored, and what it does to the two ratings. The game's page and the competitive service both run
 * this file, so a match replayed in a player's browser is the match the service scored.
 */
import {
  ACCOUNTS,
  LEVEL_BY_ID,
  LEVELS,
  type LevelDef,
  type Loadout,
  RIVALS,
  runLevel,
  validateLoadout,
} from '@tb/content';
import { MAX_READERS, MODEL_IDS, SOURCES } from '@tb/desk';
import { results, UNITS_PER_DOLLAR } from '@tb/engine';
import { nodeCount, Playbook } from '@tb/playbook';
import { z } from 'zod';
import { HOUSE_NAMES } from './names.ts';
import type { MatchLeg } from './types.ts';

/** Every campaign level's pit is an arena. */
export const LADDER_LEVELS: readonly string[] = LEVELS.map((l) => l.id);

export function ladderLevel(id: unknown): LevelDef | null {
  return typeof id === 'string' && LADDER_LEVELS.includes(id) ? (LEVEL_BY_ID.get(id) ?? null) : null;
}

// ── What may be entered ──

const Words = z.array(z.string().max(40)).max(40);
const Reader = z.object({
  id: z.string().min(1).max(40),
  name: z.string().max(40),
  source: z.enum(Object.keys(SOURCES) as [string, ...string[]]),
  part: z.enum(['headline', 'full']),
  symbolOnly: z.boolean(),
  include: Words,
  exclude: Words,
  dedupe: z.number().int().min(0).max(100_000),
  model: z.enum(MODEL_IDS as [string, ...string[]]),
  words: z.object({ up: Words, down: Words }).optional(),
  minConf: z.number().int().min(0).max(100),
  minScore: z.number().int().min(0).max(100),
  channel: z.number().int().min(0).max(3),
});
const Fund = z.object({
  bots: z
    .array(
      z.object({
        playbook: Playbook,
        account: z.enum(ACCOUNTS.map((a) => a.id) as [string, ...string[]]),
        // A perpetual's own settings. The level's rules hold them to its stops and its ceiling.
        leverage: z.number().int().min(1).max(100).optional(),
        margin: z.enum(['isolated', 'cross']).optional(),
      }),
    )
    .min(1)
    .max(4),
  desk: z.object({ readers: z.array(Reader).max(MAX_READERS) }),
});

export type FundCheck = { fund: Loadout; problems: [] } | { fund: null; problems: string[] };

/**
 * Read a fund from untrusted JSON and hold it to the arena's rules, which are its level's. A fund that
 * passes comes back cleaned: only the fields the game knows. Ranked play keeps the level's own slot
 * limit, which the workshop lifts in free play: a ranked bot is a small one.
 */
export function checkFund(level: LevelDef, json: unknown): FundCheck {
  // A language model's answers cannot be replayed, so a match cannot be scored with a reader that asks one.
  const asksModel =
    typeof json === 'object' &&
    json !== null &&
    Array.isArray((json as { desk?: { readers?: unknown } }).desk?.readers) &&
    (json as { desk: { readers: { model?: unknown }[] } }).desk.readers.some((r) => r?.model === 'llm');
  if (asksModel) {
    return {
      fund: null,
      problems: [
        'A reader that uses a language model cannot be entered: ranked play replays every match itself, and a model’s answers cannot be replayed. Give that reader another model.',
      ],
    };
  }
  const parsed = Fund.safeParse(json);
  if (!parsed.success) {
    return {
      fund: null,
      problems: parsed.error.issues.slice(0, 8).map((i) => `${i.path.join('.') || 'fund'}: ${i.message}`),
    };
  }
  const fund = parsed.data as Loadout;
  const problems = validateLoadout(level, fund, level.budget).map((p) => {
    const bot = p.bot === undefined || fund.bots.length === 1 ? '' : `Bot ${p.bot + 1}: `;
    return `${bot}${p.msg}`;
  });
  return problems.length > 0 ? { fund: null, problems: problems.slice(0, 12) } : { fund, problems: [] };
}

/** Tickets on all of a fund's boards. */
export function ticketsOf(fund: Loadout): number {
  return fund.bots.reduce((a, b) => a + nodeCount(b.playbook), 0);
}

// ── A match ──

/** Practice days in a match. Each is run twice, once with either fund seated first. */
export const MATCH_DAYS = 3;
/**
 * Match days are practice days no other part of the game plays: the campaign's hidden days are 1 to
 * 20, and the analyst's are 101 to 120.
 */
const FIRST_MATCH_DAY = 70_000;
const MATCH_DAY_SPAN = 2_000_000;

/** The practice days of the service's `n`th match. */
export function matchDays(n: number): number[] {
  const first = FIRST_MATCH_DAY + ((Math.max(0, Math.trunc(n)) * MATCH_DAYS) % MATCH_DAY_SPAN);
  return Array.from({ length: MATCH_DAYS }, (_, k) => first + k);
}

export interface Side {
  name: string;
  fund: Loadout;
}

/** A played match from the first side's point of view. */
export interface Played {
  legs: MatchLeg[];
  /** Each side's score over every run, in whole dollars. */
  youUsd: number;
  themUsd: number;
  outcome: 'win' | 'loss' | 'draw';
}

/** One run: `home` is the player's fund, `away` trades the same pit as a guest. Scores in whole dollars. */
export function runLeg(level: LevelDef, home: Side, away: Side, variant: number): [number, number] {
  const { match } = runLevel(level, home.fund, variant, {
    guests: [{ name: away.name, loadout: away.fund }],
  });
  const funds = results(match);
  const usd = (id: number) => Math.round(funds.find((f) => f.id === id)!.score / UNITS_PER_DOLLAR) || 0;
  return [usd(0), usd(1)];
}

/**
 * Play a match: both funds in the arena's pit with its house traders, on each day in both seats. The
 * fund with the higher score over all the runs wins. The same funds on the same days always give the
 * same match.
 */
export function playMatch(level: LevelDef, you: Side, them: Side, variants: readonly number[]): Played {
  const legs: MatchLeg[] = [];
  for (const variant of variants) {
    const [a, b] = runLeg(level, you, them, variant);
    legs.push({ variant, home: true, youUsd: a, themUsd: b });
    const [c, d] = runLeg(level, them, you, variant);
    legs.push({ variant, home: false, youUsd: d, themUsd: c });
  }
  const youUsd = legs.reduce((s, l) => s + l.youUsd, 0);
  const themUsd = legs.reduce((s, l) => s + l.themUsd, 0);
  return { legs, youUsd, themUsd, outcome: youUsd > themUsd ? 'win' : youUsd < themUsd ? 'loss' : 'draw' };
}

// ── Ratings ──

/** Everyone starts here. */
export const START_RATING = 1200;
/** The most a rating can move in one match. */
export const K_FACTOR = 32;

/**
 * Elo: what a match does to the first side's rating. The other side's moves by the same amount the
 * other way. Beating a higher-rated bot is worth more than beating a lower-rated one.
 */
export function eloChange(rating: number, against: number, outcome: 'win' | 'loss' | 'draw'): number {
  const expected = 1 / (1 + 10 ** ((against - rating) / 400));
  const got = outcome === 'win' ? 1 : outcome === 'draw' ? 0.5 : 0;
  return Math.round(K_FACTOR * (got - expected)) || 0;
}

// ── Callsigns ──

export const NAME_MIN = 3;
export const NAME_MAX = 16;

/** How a callsign is compared: two that differ only in capitals or spacing are the same one. */
export function nameKey(name: string): string {
  return name.toLowerCase().replace(/[\s_-]+/g, '');
}

/** Names a player may not take: the game's own, its house traders', and its house bots'. */
const RESERVED = new Set(
  [
    'you',
    'the street',
    'street',
    'street sweep',
    'retail',
    'crowd',
    'admin',
    'tickerbots',
    'house',
    'anonymous',
  ]
    .concat(RIVALS.map((r) => r.name))
    .concat(HOUSE_NAMES)
    .map(nameKey),
);

/** A callsign as it will be kept, or what is wrong with it. */
export function cleanName(raw: unknown): { name: string } | { error: string } {
  if (typeof raw !== 'string') return { error: 'Type a callsign.' };
  const name = raw.trim().replace(/\s+/g, ' ');
  if (name.length < NAME_MIN || name.length > NAME_MAX)
    return { error: `A callsign has ${NAME_MIN} to ${NAME_MAX} characters.` };
  if (!/^[A-Za-z0-9][A-Za-z0-9 _-]*$/.test(name))
    return {
      error:
        'A callsign uses letters, digits, spaces, hyphens and underscores, and starts with a letter or a digit.',
    };
  if (RESERVED.has(nameKey(name))) return { error: 'That callsign is taken. Choose another.' };
  return { name };
}
