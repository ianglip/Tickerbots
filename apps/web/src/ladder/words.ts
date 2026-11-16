/**
 * Competitive play in plain words, and the small sums the screen needs: who won, what a rating did,
 * a match cut into its days, a fund's bots against an arena's slot limit. Nothing here touches the
 * page or the service, so all of it is tested in Node.
 */
import { type LevelDef, type Loadout, levelBots } from '@tb/content';
import type { ArenaBoard, ArenaRow, MatchLeg, MatchSide, MatchSummary } from '@tb/ladder';
import { nodeCount } from '@tb/playbook';
import { botsWords } from '../ui/format.ts';

const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** A rating or a count, with thousands separated: 1,200. */
export function whole(n: number): string {
  return nf.format(Math.round(n));
}

/** A change, signed with a true minus: +12, −8, 0. */
export function change(n: number): string {
  const r = Math.round(n);
  if (r === 0) return '0';
  return `${r > 0 ? '+' : '−'}${nf.format(Math.abs(r))}`;
}

/** 1st, 2nd, 3rd, 11th. */
export function nth(n: number): string {
  const tens = n % 100;
  const last = n % 10;
  const end =
    tens >= 11 && tens <= 13 ? 'th' : last === 1 ? 'st' : last === 2 ? 'nd' : last === 3 ? 'rd' : 'th';
  return `${n}${end}`;
}

/** What a match did to one side's rating. */
export function ratingChange(side: MatchSide): number {
  return side.after - side.before;
}

/**
 * The other side as a sentence names it: its callsign, or "a withdrawn bot" once its bot has left the
 * arena or its player has deleted their callsign. `first` is for the start of a sentence.
 */
export function themOf(side: MatchSide, first = false): string {
  return side.withdrawn ? `${first ? 'A' : 'a'} withdrawn bot` : side.name;
}

/** Who won, as a headline: "You beat mara_k". */
export function outcomeWords(m: Pick<MatchSummary, 'outcome' | 'them'>): string {
  return m.outcome === 'win'
    ? `You beat ${themOf(m.them)}`
    : m.outcome === 'loss'
      ? `${themOf(m.them, true)} beat you`
      : `A draw with ${themOf(m.them)}`;
}

/** The same, inside a sentence: "you won". */
export function outcomeShort(outcome: MatchSummary['outcome']): string {
  return outcome === 'win' ? 'you won' : outcome === 'loss' ? 'you lost' : 'a draw';
}

/**
 * One of the player's latest matches as a line: "You played mara_k in Sniper: you won, +12", or
 * "mara_k played your bot in Sniper: you lost, −9" for a match another player started.
 */
export function recentWords(m: MatchSummary, arena: string): string {
  const who = m.challenger ? `You played ${themOf(m.them)}` : `${themOf(m.them, true)} played your bot`;
  return `${who} in ${arena}: ${outcomeShort(m.outcome)}, ${change(ratingChange(m.you))}`;
}

/** One practice day of a match, with its two runs. */
export interface MatchDay {
  /** 1 for the first day. */
  n: number;
  /** The practice day both runs were played on. */
  variant: number;
  /** The run with the player's fund seated first: the one the pit can replay. */
  home: MatchLeg | null;
  /** The run with the other fund seated first. */
  away: MatchLeg | null;
}

/** A match's runs gathered into its days, in the order they were played. */
export function daysOf(legs: readonly MatchLeg[]): MatchDay[] {
  const days: MatchDay[] = [];
  for (const leg of legs) {
    let day = days.find((d) => d.variant === leg.variant);
    if (!day) {
      day = { n: days.length + 1, variant: leg.variant, home: null, away: null };
      days.push(day);
    }
    if (leg.home) day.home ??= leg;
    else day.away ??= leg;
  }
  return days;
}

/** One bot of a fund, as the entry panel lists it. */
export interface BotLine {
  /** What the level calls the seat it fills: "Scalper", "Maker". */
  seat: string;
  /** The playbook's own name. */
  name: string;
  cls: string;
  /** Tickets on its board, and how many the arena allows each bot. */
  tickets: number;
  limit: number;
  over: boolean;
}

/** A fund's bots held against an arena's slot limit, which is its level's own. */
export function botLines(level: LevelDef, fund: Loadout): BotLine[] {
  const seats = levelBots(level);
  return fund.bots.map((b, k) => {
    const tickets = nodeCount(b.playbook);
    return {
      seat: seats[k]?.name ?? `Bot ${k + 1}`,
      name: b.playbook.name,
      cls: b.playbook.cls,
      tickets,
      limit: level.budget,
      over: tickets > level.budget,
    };
  });
}

/** "Scalper", "Scalper and maker" or "Two scalpers": the classes of bot an arena takes. */
export function classesOf(level: LevelDef): string {
  const text = botsWords(level);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * A reason a fund cannot be entered, as a sentence. The rules name a bot by its number and count
 * "nodes" against a "budget"; the player knows the bot by its seat, and counts tickets in slots.
 */
export function plainProblem(msg: string, level: LevelDef): string {
  const seats = levelBots(level);
  let text = msg.trim();
  let who = '';
  const bot = /^Bot (\d+): /.exec(text);
  if (bot) {
    who = seats[Number(bot[1]) - 1]?.name ?? `Bot ${bot[1]}`;
    text = text.slice(bot[0].length);
  }
  const over = /^(\d+) nodes is over this format's budget of (\d+)$/.exec(text);
  if (over) {
    const subject = who === '' ? (seats.length === 1 ? 'This bot' : 'A bot') : who;
    return `${subject} uses ${over[1]} slots. This arena allows ${over[2]} for each bot.`;
  }
  const sentence = /[.!?]$/.test(text) ? text : `${text}.`;
  const body = who === '' ? sentence : `${who}: ${sentence}`;
  return body.charAt(0).toUpperCase() + body.slice(1);
}

/** Every reason, as a sentence, once each. */
export function plainProblems(msgs: readonly string[], level: LevelDef): string[] {
  return [...new Set(msgs.map((m) => plainProblem(m, level)))];
}

/** The top of an arena's table. */
export function leaderOf(board: ArenaBoard | undefined): ArenaRow | null {
  return board?.rows.find((r) => r.rank === 1) ?? board?.rows[0] ?? null;
}

/**
 * A short mark of a fund: the same fund always gives the same mark, and a changed one almost surely
 * another. It is how the screen tells that the board has moved on from what was entered.
 */
export function fundMark(fund: Loadout): string {
  const text = JSON.stringify(fund);
  // FNV-1a, 32 bits, with the length beside it.
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${h.toString(36)}.${text.length.toString(36)}`;
}

/** How long ago, in a few words; a date once it is more than a week. */
export function ago(at: number, now: number): string {
  const mins = Math.floor(Math.max(0, now - at) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  if (days <= 7) return `${days} day${days === 1 ? '' : 's'} ago`;
  return new Date(at).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
}
