/**
 * Match formats for the first slice. A format fixes the roster (Gladiabots'
 * lesson: composition must not outweigh AI quality), the rival field, the node
 * budget and the scoring rules; it turns frames + playbooks into a MatchConfig.
 *
 * Two kinds of contest:
 *   field  every entry trades in one pit, so players meet and prey on each
 *          other (Pit Fight). Balance means no dominant strategy.
 *   house  a skill contest against the house. Each entry trades its own copy
 *          of the market against the same house cast, on the same prices and
 *          retail draws, so players never meet and scores compare like golf
 *          scores. A card is several rounds on different days, each the mean
 *          of a few parallel runs, so a bot built for one kind of day cannot
 *          win on that day's luck (Maker Cup).
 */
import { type DeskSpec, type LlmReadings, type NewsItem, runDesk } from '@tb/desk';
import {
  type Controller,
  type FrameSeries,
  type FundConfig,
  type MatchConfig,
  type ParamOverrides,
  UNITS_PER_DOLLAR,
  type UnitClass,
  withOverrides,
} from '@tb/engine';
import { compile, controllerFor, type Playbook } from '@tb/playbook';
import { type AccountId, accountSpec } from './accounts.ts';
import { jitter, type NewsDay, RIVAL_BY_ID, rivalFund } from './rivals.ts';

export interface FormatDef {
  id: string;
  name: string;
  blurb: string;
  /** Classes of the player's units, in order. */
  roster: UnitClass[];
  /** Capital per unit, dollars. */
  capitalUsd: number;
  /** Rival funds: each is one NPC personality fielding one unit. */
  rivals: string[];
  budget: number;
  /** Rule overrides for this format (engine param paths), applied to every match it builds. */
  params?: ParamOverrides;
  contest: 'field' | 'house';
  /**
   * House contests: a card of `rounds` windows on different days whose scores
   * add up, each round the mean of `runs` parallel runs (different retail
   * draws and house jitter). Run 0 is the one broadcast.
   */
  card?: { rounds: number; runs: number };
}

export const FORMATS: FormatDef[] = [
  {
    id: 'maker-cup',
    name: 'Maker Cup',
    blurb:
      'A skill contest against the house. Your maker gets its own copy of the market against Larry, Maya, Wade, Penny Pete and Quick Quinn; everyone faces the same prices, and four rounds on four different days decide the cup.',
    roster: ['maker'],
    capitalUsd: 1_000_000,
    rivals: ['larry', 'maya', 'wade', 'pete', 'quinn'],
    budget: 24,
    contest: 'house',
    card: { rounds: 4, runs: 4 },
    // A makers' contest: a wider Street and three times the retail flow make spread-earning viable,
    // and the quoting obligation is enforced ($200 per percentage point short of 70%).
    params: {
      'street.kSigmaQ16': 81_920,
      'retail.participationPpm': 60_000,
      'rules.obligationPenaltyPerPt': 2_000_000,
    },
  },
  {
    id: 'pit-fight',
    name: 'Pit Fight',
    blurb: 'One pit, every style. Your Scalper and Maker against the whole cast.',
    roster: ['scalper', 'maker'],
    capitalUsd: 1_000_000,
    rivals: ['larry', 'quinn', 'pam', 'maya', 'pete', 'sam', 'ned', 'mo'],
    budget: 32,
    contest: 'field',
  },
];

export const FORMAT_BY_ID = new Map(FORMATS.map((f) => [f.id, f]));

export interface EntryFund {
  name: string;
  /** One playbook per roster slot, matching the format's classes. */
  playbooks: Playbook[];
  /** Override controllers (e.g. scripted bots in the lab); defaults to compiled playbooks. */
  controllers?: Controller[];
  /** Trade type of each roster slot (default: the pit account). */
  accounts?: AccountId[];
  /** The fund's news desk. It only works when the build options carry the day's news. */
  desk?: DeskSpec;
  /** Language-model answers for the desk's readers, fetched before the match. */
  readings?: LlmReadings;
}

export interface BuildOptions {
  seed: number;
  /** Seed for rival jitter; omit to use the canonical rivals. */
  jitterSeed?: number;
  record?: boolean;
  /** Replace the format's rival field. */
  rivals?: string[];
  /** The day's news, for funds and rivals that run a desk. */
  news?: readonly NewsItem[];
}

export function buildMatch(
  format: FormatDef,
  series: FrameSeries,
  symbol: string,
  entries: EntryFund[],
  opts: BuildOptions,
): MatchConfig {
  const capital = format.capitalUsd * UNITS_PER_DOLLAR;
  const day: NewsDay | undefined = opts.news && { news: opts.news, symbol, ticks: series.ticks };
  const funds: FundConfig[] = entries.map((e) => {
    if (e.playbooks.length !== format.roster.length && !e.controllers) {
      throw new Error(`${e.name}: ${format.name} needs ${format.roster.length} playbook(s)`);
    }
    return {
      name: e.name,
      units: format.roster.map((cls, k) => ({
        name: `${e.name} ${cls}`,
        cls,
        pit: 0,
        capital,
        controller: e.controllers?.[k] ?? controllerFor(compile(e.playbooks[k]!)),
        account: accountSpec(e.accounts?.[k] ?? 'classic'),
      })),
      signals:
        e.desk && day
          ? runDesk(e.desk, day.news, { symbol, ticks: day.ticks, readings: e.readings }).signals
          : undefined,
    };
  });
  (opts.rivals ?? format.rivals).forEach((id, k) => {
    const rival = RIVAL_BY_ID.get(id);
    if (!rival) throw new Error(`unknown rival ${id}`);
    const pb =
      opts.jitterSeed === undefined ? rival.playbook : jitter(rival.playbook, opts.jitterSeed * 131 + k);
    funds.push(rivalFund(rival, pb, capital, day));
  });
  return {
    seed: opts.seed,
    series,
    pits: [{ symbol }],
    funds,
    params: withOverrides(format.params),
    record: opts.record ?? false,
  };
}

/** Seed of run `r` of a house-contest round. Run 0 keeps the round's own seed (it is the one broadcast). */
export function runSeed(seed: number, r: number): number {
  if (r === 0) return seed >>> 0;
  let h = Math.imul((seed ^ Math.imul(r, 0x9e3779b9)) >>> 0, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * One round of a house contest: every entry gets its own lanes, one per run,
 * against the house cast. Lanes of the same run share the seed and the house
 * jitter across entries (common random numbers), so entries differ only by
 * their bots. Returns configs[entry][run]; only run 0 is recorded.
 */
export function buildLanes(
  format: FormatDef,
  series: FrameSeries,
  symbol: string,
  entries: EntryFund[],
  opts: BuildOptions,
): MatchConfig[][] {
  if (format.contest !== 'house') throw new Error(`${format.name} is not a house contest`);
  const runs = format.card?.runs ?? 1;
  return entries.map((e) =>
    Array.from({ length: runs }, (_, r) =>
      buildMatch(format, series, symbol, [e], {
        ...opts,
        seed: runSeed(opts.seed, r),
        jitterSeed: runSeed(opts.jitterSeed ?? opts.seed, r),
        record: (opts.record ?? false) && r === 0,
      }),
    ),
  );
}

/** A house-contest card score: each round's runs averaged, rounds added up (same units as the scores). */
export function cardScore(rounds: readonly (readonly number[])[]): number {
  let total = 0;
  for (const runs of rounds) {
    if (runs.length === 0) continue;
    let s = 0;
    for (const v of runs) s += v;
    total += s / runs.length;
  }
  return total;
}
