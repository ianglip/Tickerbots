/**
 * Campaign chapter 1, "First Bell": five levels that each teach one idea.
 *
 * Every level runs on a practice market modelled on a real session (the real
 * replay takes over once the data feed is connected). Stars: ★ the objective on
 * the shown window, ★★ a craft goal, ★★★ robustness on hidden windows the
 * player never sees — the anti-overfitting lesson every quant learns.
 *
 * Chapter 2, "The Wire" (`chapter2.ts`), adds a news desk, trade types and a second bot. Its levels
 * are played with a loadout: a playbook and a trade type for every bot, and the desk.
 */
import {
  COMPANIES,
  type DeskRun,
  type DeskSpec,
  EMPTY_DESK,
  gradeDesk,
  type LlmReadings,
  MAX_READERS,
  type ModelId,
  type NewsItem,
  type NewsSource,
  type ReaderGrade,
  runDesk,
  synthWire,
  type WireSpec,
} from '@tb/desk';
import {
  FillKind,
  type FrameSeries,
  type FundConfig,
  Match,
  type MatchConfig,
  mulDiv,
  type ParamOverrides,
  RETAIL,
  results,
  type SynthSymbol,
  synthSeries,
  UNITS_PER_DOLLAR,
  type UnitClass,
  withOverrides,
} from '@tb/engine';
import {
  act,
  compile,
  controllerFor,
  nodeCount,
  type Playbook,
  type Problem,
  playbook,
  type SensorGroup,
  s,
  validate,
  when,
} from '@tb/playbook';
import {
  ACCOUNT_BY_ID,
  type AccountDials,
  type AccountId,
  accountSpec,
  DEFAULT_LEVERAGE,
  DEFAULT_MARGIN,
  LEVERAGE_STOPS,
  type MarginMode,
} from './accounts.ts';
import { CHAPTER_2 } from './chapter2.ts';
import { type CoinMarket, CRYPTO_CHAPTERS } from './crypto.ts';
import { jitter, type NewsDay, RIVAL_BY_ID, rivalFund } from './rivals.ts';

export interface RealWindow {
  date: string;
  symbol: string;
  /** America/New_York, "HH:MM". */
  start: string;
  minutes: number;
}

export interface ScenarioDef {
  /** What the practice market is modelled on. */
  modelledOn: string;
  /** The real session it stands in for. A made-up company has none. */
  real?: RealWindow;
  ticks: number;
  synth: SynthSymbol;
  /** Hidden windows randomise these so one memorised path cannot pass ★★★. */
  hidden: { flipEvents: boolean; driftRangePpm: number };
}

export type StarKind =
  | 'profit'
  | 'pnlAtLeast'
  | 'nodesAtMost'
  | 'passiveAtLeastPct'
  | 'inventoryWithin'
  | 'noLosingSnipes'
  | 'snipedAtMost'
  | 'hiddenMinPnlUsd'
  | 'hiddenMeanAtLeast'
  | 'hiddenWinsAtLeast'
  | 'cleanPnlAtLeast'
  | 'deskCleanCalls'
  | 'everyBotProfits'
  | 'hiddenEveryBotWinsAtLeast'
  | 'fundingAtLeast'
  | 'hiddenNoForcedClose';

export interface StarDef {
  kind: StarKind;
  value: number;
  label: string;
}

/** One of the player's bots in a level. */
export interface BotSlot {
  /** What the board calls it, e.g. "Scalper". */
  name: string;
  cls: UnitClass;
  starter: Playbook;
  /** Trade types the player may pick for this bot. The first is the one it starts with. */
  accounts: AccountId[];
  /** Sensor groups this bot cannot read in this level. */
  deny?: SensorGroup[];
  /**
   * On a perpetual: the highest leverage setting the level allows this bot, and the setting and margin
   * mode it starts with. Left out, a perpetual goes up to 20×, and starts at 5× on isolated margin.
   */
  perp?: { max?: number; leverage?: number; margin?: MarginMode };
}

/** The highest leverage setting a bot may choose on a perpetual in its level. */
export function maxLeverage(slot: BotSlot): number {
  return slot.perp?.max ?? 20;
}

/** What the player may put on the news desk in a level. */
export interface DeskRules {
  starter: DeskSpec;
  models: ModelId[];
  sources: NewsSource[];
  maxReaders: number;
}

/** A made-up company's news for the day. The news also moves the price. */
export interface LevelNews {
  seed: number;
  spec: WireSpec;
}

export interface LevelDef {
  id: string;
  title: string;
  lesson: string;
  brief: string;
  /** Class of the first bot. */
  cls: UnitClass;
  tier: number;
  /** Nodes each bot may use. */
  budget: number;
  /** Money each bot starts with. */
  capitalUsd: number;
  rivals: string[];
  scenario: ScenarioDef;
  /** Playbook the first bot starts with. */
  starter: Playbook;
  stars: [StarDef, StarDef, StarDef];
  hiddenWindows: number;
  /** The level's bots, when there are two or the trade type is a choice. Default: one bot on the pit account. */
  bots?: BotSlot[];
  /** The stock is a made-up company with news. `scenario.synth.symbol` names it. */
  news?: LevelNews;
  desk?: DeskRules;
  /** A finished fund the player may load and take apart, once the level has a star. */
  example?: LevelExample;
  /** The level is played on a coin market: what trades there, and in what sizes. A stock level has none. */
  coin?: CoinMarket;
  /** The pit's rules, where they differ from the stock pit's (engine param paths). */
  params?: ParamOverrides;
}

export interface BotLoadout extends AccountDials {
  playbook: Playbook;
  account: AccountId;
}

/** Everything the player brings to a level: every bot's playbook and trade type, and the news desk. */
export interface Loadout {
  bots: BotLoadout[];
  desk: DeskSpec;
}

/** A house fund shown as a worked example. */
export interface LevelExample {
  name: string;
  /** What it does, in two or three plain sentences. */
  blurb: string;
  loadout: Loadout;
}

export interface RunMetrics {
  /** The fund's profit: every bot, after every cost. */
  pnlUsd: number;
  /** Each bot's own profit, in board order. */
  botPnlUsd: number[];
  scoreUsd: number;
  /** Nodes used, over all bots. */
  nodes: number;
  passivePct: number;
  /** The largest position any one bot held. */
  maxAbsPos: number;
  sniped: number;
  losingSnipes: number;
  fills: number;
  /** Borrow fees and interest paid. */
  carryUsd: number;
  /** Funding on perpetuals: what the fund was paid, less what it paid. */
  fundingUsd: number;
  /** The news desk's bill. */
  deskUsd: number;
  /** Times a bot's account closed its position by force. */
  liquidations: number;
  /** Readings the desk handed to the bots. */
  signals: number;
  /** Desk calls that pointed the way the price then went. */
  rightCalls: number;
  /** Desk calls that pointed the wrong way. */
  wrongCalls: number;
  /** Desk calls on news that moved nothing. */
  falseAlarms: number;
  /** Items a language model should have read and did not. */
  unread: number;
}

const CHAPTER_1: LevelDef[] = [
  {
    id: 'L1',
    title: 'Ring the Bell',
    lesson: 'Your bot acts on rules, not hunches. Positions win or lose with the real price.',
    brief:
      'A headline is due, and on this day the price rises sharply after it. Your starter bot buys once and holds. Run it, then add a rule that limits the loss on days when the news goes the other way.',
    cls: 'scalper',
    tier: 0,
    budget: 6,
    capitalUsd: 1_000_000,
    rivals: [],
    scenario: {
      modelledOn: 'SPY on 9 April 2025, 13:00–13:40 ET, around the tariff-pause headline',
      real: { date: '2025-04-09', symbol: 'SPY', start: '13:00', minutes: 40 },
      ticks: 480,
      synth: {
        symbol: 'SPY',
        price: 5_200_000,
        volumePerTick: 30_000,
        sigmaPpm: 180,
        events: [{ at: 216, movePpm: 18_000, sigmaMult: 3, ticks: 120 }],
        driftPpm: 8,
      },
      hidden: { flipEvents: true, driftRangePpm: 20 },
    },
    starter: playbook('l1-starter', 'Buy and hold', 'scalper', [
      when(s('position'), '==', '0', [act('take', { side: 'buy', size: '25' })], { note: 'if flat, buy' }),
    ]),
    stars: [
      { kind: 'profit', value: 0, label: 'Finish with a profit' },
      { kind: 'nodesAtMost', value: 4, label: 'Use at most 4 tickets' },
      { kind: 'hiddenMinPnlUsd', value: -1_500, label: 'Lose no more than $1,500 on any hidden day' },
    ],
    hiddenWindows: 10,
  },
  {
    id: 'L2',
    title: 'Spread Bites',
    lesson: 'Taking liquidity costs the spread every time. Posting lets others pay it to you.',
    brief:
      'A quiet midday. The starter bot buys and sells by taking, so it pays the spread on every trade and loses money all day. Get your fills by posting orders that wait instead.',
    cls: 'scalper',
    tier: 1,
    budget: 8,
    capitalUsd: 1_000_000,
    rivals: ['ned'],
    scenario: {
      modelledOn: 'AAPL on a quiet afternoon',
      real: { date: '2025-06-18', symbol: 'AAPL', start: '12:30', minutes: 20 },
      ticks: 240,
      synth: { symbol: 'AAPL', price: 2_300_000, volumePerTick: 9_000, sigmaPpm: 110 },
      hidden: { flipEvents: false, driftRangePpm: 6 },
    },
    starter: playbook('l2-starter', 'Churn', 'scalper', [
      when(s('position'), '<=', '0', [act('take', { side: 'buy', size: '20' })]),
      act('take', { side: 'sell', size: '20' }),
    ]),
    stars: [
      {
        kind: 'pnlAtLeast',
        value: -2_000,
        label: 'Lose less than $2,000 (the churn bot loses about $13,700)',
      },
      { kind: 'passiveAtLeastPct', value: 60, label: 'Get at least 60% of your fills passively' },
      { kind: 'hiddenMeanAtLeast', value: -1_000, label: 'Average a loss under $1,000 on hidden days' },
    ],
    hiddenWindows: 10,
  },
  {
    id: 'L3',
    title: 'Quote Machine',
    lesson:
      'A market maker earns the spread but carries inventory. Width and skew are the settings that control both.',
    brief:
      'You are a Maker now: quote both sides, and earn the spread from the traders who fill you. Halfway through, volatility triples. Keep earning without building up a big position.',
    cls: 'maker',
    tier: 2,
    budget: 10,
    capitalUsd: 1_000_000,
    rivals: ['wade', 'ned'],
    scenario: {
      modelledOn: 'MSFT through a 30-minute volatility burst',
      real: { date: '2025-04-30', symbol: 'MSFT', start: '15:30', minutes: 30 },
      ticks: 360,
      synth: {
        symbol: 'MSFT',
        price: 4_200_000,
        volumePerTick: 6_000,
        sigmaPpm: 140,
        events: [{ at: 180, movePpm: 0, sigmaMult: 3, ticks: 90 }],
      },
      hidden: { flipEvents: false, driftRangePpm: 10 },
    },
    starter: playbook('l3-starter', 'Street-width quotes', 'maker', [
      act('quote', { width: '1', skew: '0', size: '20' }),
    ]),
    stars: [
      { kind: 'profit', value: 0, label: 'Finish with a profit' },
      { kind: 'inventoryWithin', value: 300, label: 'Never hold more than 300 shares either way' },
      { kind: 'hiddenWinsAtLeast', value: 7, label: 'Profit on at least 7 of 10 hidden days' },
    ],
    hiddenWindows: 10,
  },
  {
    id: 'L4',
    title: 'Sniper',
    lesson:
      'Quotes that are not refreshed go stale when the real price jumps. Taking a stale quote buys below the real price, or sells above it.',
    brief:
      'Lazy Larry only updates his quotes every few ticks, and this open is jumpy. Watch for his quotes left on the wrong side of the real price and take them before another bot does. Then get out without paying the profit back in spread.',
    cls: 'scalper',
    tier: 3,
    budget: 10,
    capitalUsd: 1_000_000,
    rivals: ['larry', 'ned'],
    scenario: {
      modelledOn: 'TSLA at the open on 5 August 2024',
      real: { date: '2024-08-05', symbol: 'TSLA', start: '09:30', minutes: 30 },
      ticks: 360,
      synth: { symbol: 'TSLA', price: 1_900_000, volumePerTick: 12_000, sigmaPpm: 420 },
      hidden: { flipEvents: false, driftRangePpm: 30 },
    },
    starter: playbook('l4-starter', 'Waiting', 'scalper', [act('hold')]),
    stars: [
      { kind: 'profit', value: 0, label: 'Finish with a profit' },
      { kind: 'noLosingSnipes', value: 0, label: 'No snipe that loses after fees' },
      {
        kind: 'hiddenWinsAtLeast',
        value: 8,
        label: 'Profit on at least 8 of 10 hidden days, where Larry’s settings change a little each day',
      },
    ],
    hiddenWindows: 10,
  },
  {
    id: 'L5',
    title: 'Don’t Be Larry',
    lesson:
      'Now a rival snipes your quotes. Memory and randomness make your bot harder to predict and harder to pick off.',
    brief:
      'Quick Quinn is in the pit and she snipes any quote the real price leaves behind. Your Maker from Quote Machine has to make money through a gap-down open without being sniped by her.',
    cls: 'maker',
    tier: 4,
    budget: 14,
    capitalUsd: 1_000_000,
    rivals: ['quinn', 'ned', 'wade'],
    scenario: {
      modelledOn: 'NVDA at the open on 27 January 2025',
      real: { date: '2025-01-27', symbol: 'NVDA', start: '09:30', minutes: 30 },
      ticks: 360,
      synth: { symbol: 'NVDA', price: 1_240_000, volumePerTick: 40_000, sigmaPpm: 480, driftPpm: -18 },
      hidden: { flipEvents: false, driftRangePpm: 25 },
    },
    starter: playbook('l5-starter', 'Street-width quotes', 'maker', [
      act('quote', { width: '1', skew: '50', size: '15' }),
    ]),
    stars: [
      { kind: 'profit', value: 0, label: 'Finish with a profit' },
      { kind: 'snipedAtMost', value: 3, label: 'Get sniped no more than 3 times' },
      { kind: 'hiddenWinsAtLeast', value: 7, label: 'Profit on at least 7 of 10 hidden days' },
    ],
    hiddenWindows: 10,
  },
];

/** The two campaigns: the stock pits, and the coin markets. */
export type Market = 'stocks' | 'crypto';
export const MARKETS: readonly Market[] = ['stocks', 'crypto'];

const CRYPTO_LEVELS: LevelDef[] = CRYPTO_CHAPTERS.flatMap((ch) => ch.levels);

/** Every level of both campaigns: the stock levels, then the coin levels. */
export const LEVELS: LevelDef[] = [...CHAPTER_1, ...CHAPTER_2, ...CRYPTO_LEVELS];

/** A run of levels with a name, in the order they are played. */
export interface CampaignChapter {
  n: number;
  title: string;
  /** One line on what the chapter teaches. */
  blurb: string;
  levels: LevelDef[];
}

export const CAMPAIGN: CampaignChapter[] = [
  {
    n: 1,
    title: 'First Bell',
    blurb: 'One bot in one pit: positions, the spread, quoting and sniping.',
    levels: CHAPTER_1,
  },
  {
    n: 2,
    title: 'The Wire',
    blurb:
      'A news desk, trade types that sell short and borrow, a second bot on the radio, and a newsroom of your own.',
    levels: CHAPTER_2,
  },
];

/** The coin markets' campaign. Its levels are numbered from 1, like the stock campaign's. */
export const CRYPTO_CAMPAIGN: CampaignChapter[] = CRYPTO_CHAPTERS;

export const CAMPAIGNS: Record<Market, CampaignChapter[]> = { stocks: CAMPAIGN, crypto: CRYPTO_CAMPAIGN };

export const LEVEL_BY_ID = new Map(LEVELS.map((l) => [l.id, l]));

/** Which campaign a level belongs to. */
export function marketOf(level: LevelDef): Market {
  return level.coin ? 'crypto' : 'stocks';
}

const BY_MARKET: Record<Market, LevelDef[]> = {
  stocks: LEVELS.filter((l) => !l.coin),
  crypto: LEVELS.filter((l) => l.coin),
};

/** A campaign's levels, in the order they are played. */
export function levelsOf(market: Market): LevelDef[] {
  return BY_MARKET[market];
}

/** A level's number in its own campaign, from 1. */
export function levelNumber(level: LevelDef): number {
  return BY_MARKET[marketOf(level)].indexOf(level) + 1;
}

/** What a player calls a level: "Level 3" in the stock campaign, "Crypto level 3" in the coin one. */
export function levelName(level: LevelDef): string {
  return `${level.coin ? 'Crypto level' : 'Level'} ${levelNumber(level)}`;
}

/** The level after this one in its campaign, if there is one. */
export function nextLevel(level: LevelDef): LevelDef | undefined {
  const all = BY_MARKET[marketOf(level)];
  return all[all.indexOf(level) + 1];
}

/** The level before this one in its campaign: a level opens once that one has a star. */
export function previousLevel(level: LevelDef): LevelDef | undefined {
  const all = BY_MARKET[marketOf(level)];
  return all[all.indexOf(level) - 1];
}

/** The level's bots. A level that names none has one bot of its class on the pit account. */
export function levelBots(level: LevelDef): BotSlot[] {
  return (
    level.bots ?? [
      { name: level.starter.name, cls: level.cls, starter: level.starter, accounts: ['classic'] },
    ]
  );
}

/** The leverage setting and margin mode a bot has on a perpetual when its player has chosen none. */
export function slotDials(slot: BotSlot): Required<AccountDials> {
  return {
    leverage: Math.min(slot.perp?.leverage ?? DEFAULT_LEVERAGE, maxLeverage(slot)),
    margin: slot.perp?.margin ?? DEFAULT_MARGIN,
  };
}

/** A bot's settings on a perpetual: its own where it has chosen, the level's for the rest. */
export function botDials(slot: BotSlot, bot: AccountDials): Required<AccountDials> {
  const base = slotDials(slot);
  return { leverage: bot.leverage ?? base.leverage, margin: bot.margin ?? base.margin };
}

export function starterLoadout(level: LevelDef): Loadout {
  return {
    bots: levelBots(level).map((b) => ({
      playbook: b.starter,
      account: b.accounts[0]!,
      // A bot that may trade a perpetual carries its settings from the start, whatever it starts on.
      ...(b.accounts.includes('perp') ? slotDials(b) : {}),
    })),
    desk: level.desk?.starter ?? EMPTY_DESK,
  };
}

export function isLoadout(entry: Playbook | Loadout): entry is Loadout {
  return 'bots' in entry;
}

/** A lone playbook stands for the first bot; the rest of the loadout is the level's starter. */
export function asLoadout(level: LevelDef, entry: Playbook | Loadout): Loadout {
  if (isLoadout(entry)) return entry;
  const base = starterLoadout(level);
  return { ...base, bots: base.bots.map((b, k) => (k === 0 ? { ...b, playbook: entry } : b)) };
}

export interface LoadoutProblem extends Problem {
  /** Index of the bot the problem is in; absent for the desk. */
  bot?: number;
}

/** Everything wrong with a loadout for this level (empty = it may run). */
export function validateLoadout(
  level: LevelDef,
  entry: Playbook | Loadout,
  /** A slot limit to use in place of the level's own: free play lifts it. */
  budget: number = level.budget,
): LoadoutProblem[] {
  const lo = asLoadout(level, entry);
  const slots = levelBots(level);
  const out: LoadoutProblem[] = [];
  if (lo.bots.length !== slots.length) {
    return [{ msg: `${level.title} needs ${slots.length} bot${slots.length === 1 ? '' : 's'}` }];
  }
  slots.forEach((slot, k) => {
    const b = lo.bots[k]!;
    if (b.playbook.cls !== slot.cls) out.push({ bot: k, msg: `${slot.name} must be a ${slot.cls}` });
    if (!slot.accounts.includes(b.account)) {
      const name = ACCOUNT_BY_ID.get(b.account)?.name ?? b.account;
      out.push({ bot: k, msg: `"${name}" is not offered to ${slot.name} in this level` });
    }
    if (b.account === 'perp') {
      const { leverage, margin } = botDials(slot, b);
      if (!LEVERAGE_STOPS.includes(leverage)) {
        out.push({ bot: k, msg: `${slot.name}: the leverage must be one of ${LEVERAGE_STOPS.join(', ')}` });
      } else if (leverage > maxLeverage(slot)) {
        out.push({ bot: k, msg: `${slot.name}: this level allows leverage up to ${maxLeverage(slot)}×` });
      }
      if (margin !== 'isolated' && margin !== 'cross') {
        out.push({ bot: k, msg: `${slot.name}: the margin mode must be isolated or cross` });
      }
    }
    for (const p of validate(b.playbook, { tier: level.tier, budget, denyGroups: slot.deny })) {
      out.push({ ...p, bot: k });
    }
  });
  const rules = level.desk;
  const readers = lo.desk.readers;
  if (!rules) {
    if (readers.length > 0) out.push({ msg: 'this level has no news desk' });
    return out;
  }
  if (readers.length > Math.min(rules.maxReaders, MAX_READERS)) {
    out.push({ msg: `the desk has room for ${rules.maxReaders} reader${rules.maxReaders === 1 ? '' : 's'}` });
  }
  for (const r of readers) {
    if (!rules.models.includes(r.model))
      out.push({ msg: `reader "${r.name}": that model is not unlocked yet` });
    if (!rules.sources.includes(r.source)) {
      out.push({ msg: `reader "${r.name}": that source is not available in this level` });
    }
    if (!Number.isInteger(r.channel) || r.channel < 0 || r.channel > 3) {
      out.push({ msg: `reader "${r.name}": the signal must be A, B, C or D` });
    }
  }
  return out;
}

/** A level's day: the prices and, for a level with a news desk, the news that moves them. */
export interface LevelDay {
  series: FrameSeries;
  news: NewsItem[];
}

/**
 * The practice series for a level. variant 0 is the shown window; variants
 * 1..N are hidden windows with fresh noise, re-drawn drift and (optionally)
 * flipped scripted events.
 */
export function levelSeries(level: LevelDef, variant = 0): FrameSeries {
  return levelDay(level, variant).series;
}

/**
 * The practice day for a level. A level with news gets a fresh day of news on every hidden window:
 * different stories at different times, and the moves they cause.
 */
export function levelDay(level: LevelDef, variant = 0): LevelDay {
  const sc = level.scenario;
  let spec: SynthSymbol = sc.synth;
  if (variant > 0) {
    const r = (variant * 2_654_435_761) >>> 0;
    const flip = sc.hidden.flipEvents && (r & 1) === 1;
    const drift = ((r >>> 3) % (2 * sc.hidden.driftRangePpm + 1)) - sc.hidden.driftRangePpm;
    const shift = ((r >>> 9) % 60) - 30;
    spec = {
      ...spec,
      driftPpm: drift,
      events: spec.events?.map((e) => ({
        ...e,
        movePpm: flip ? -e.movePpm : e.movePpm,
        at: e.at + shift,
      })),
      // A funding rate follows the crowd, so a day that goes the other way has it the other way round.
      funding: spec.funding && {
        ...spec.funding,
        basePpm: flip ? -spec.funding.basePpm : spec.funding.basePpm,
        steps: spec.funding.steps?.map((st) => ({
          at: Math.max(0, st.at + shift),
          ppm: flip ? -st.ppm : st.ppm,
        })),
      },
    };
  }
  let news: NewsItem[] = [];
  if (level.news) {
    const company = COMPANIES.find((c) => c.symbol === sc.synth.symbol);
    if (!company) throw new Error(`${level.id}: no made-up company trades as ${sc.synth.symbol}`);
    const wire = synthWire({
      seed: level.news.seed + variant * 104_729,
      company,
      ticks: sc.ticks,
      spec: level.news.spec,
    });
    news = wire.items;
    spec = { ...spec, events: [...(spec.events ?? []), ...wire.events] };
  }
  const series = synthSeries({
    seed: 1_000 + variant * 7_919 + level.id.charCodeAt(1),
    ticks: sc.ticks,
    symbols: [spec],
  });
  return { series, news };
}

export interface LevelRun {
  match: Match;
  metrics: RunMetrics;
  /** The first of the player's bots. */
  playerUnit: number;
  /** Every bot of the player's, in board order. */
  playerUnits: number[];
  news: NewsItem[];
  /** What the desk did with the day's news. Absent in a level with no desk. */
  desk?: DeskRun;
  grades: ReaderGrade[];
}

/** Another player's fund in the same pit: a ranked match seats one beside the player's own. */
export interface Guest {
  name: string;
  loadout: Loadout;
}

export interface RunOptions {
  /** Keep the engine's per-tick recording (traces, series, fills). */
  record?: boolean;
  /**
   * Other players' funds, seated after the player's own and before the house rivals. They trade the
   * same prices for the same liquidity, each with its own desk's signals and its own radio.
   */
  guests?: readonly Guest[];
  /** Called after every tick, e.g. to capture books for a viewer. */
  onTick?: (m: Match) => void;
  /** Language-model answers for the desk, fetched before the run. Without them such a reader says nothing. */
  readings?: LlmReadings;
}

/**
 * Run a level's window with the player's playbook or loadout. Variant > 0 also jitters the rivals.
 * The player's bots are one fund: they share the profit, the desk's signals and the radio.
 */
export function runLevel(
  level: LevelDef,
  entry: Playbook | Loadout,
  variant = 0,
  opts: RunOptions = {},
): LevelRun {
  const record = opts.record ?? false;
  const lo = asLoadout(level, entry);
  const slots = levelBots(level);
  const guests = opts.guests ?? [];
  for (const fund of [lo, ...guests.map((g) => g.loadout)]) {
    if (fund.bots.length !== slots.length) {
      throw new Error(`${level.id}: needs ${slots.length} bot(s), got ${fund.bots.length}`);
    }
  }
  const { series, news } = levelDay(level, variant);
  const symbol = level.scenario.synth.symbol;
  const capital = level.capitalUsd * UNITS_PER_DOLLAR;
  const day: NewsDay | undefined = level.news ? { news, symbol, ticks: series.ticks } : undefined;
  const desk = day
    ? runDesk(lo.desk, news, { symbol, ticks: series.ticks, readings: opts.readings })
    : undefined;
  const seat = (name: string, fund: Loadout, signals: FundConfig['signals']): FundConfig => ({
    name,
    units: slots.map((slot, k) => {
      const b = fund.bots[k]!;
      return {
        name: b.playbook.name,
        cls: slot.cls,
        pit: 0,
        capital,
        controller: controllerFor(compile(b.playbook)),
        account: accountSpec(b.account, botDials(slot, b)),
      };
    }),
    signals,
  });
  const cfg: MatchConfig = {
    seed: 77 + variant,
    series,
    pits: [{ symbol }],
    funds: [
      seat('You', lo, desk?.signals),
      ...guests.map((g) =>
        seat(
          g.name,
          g.loadout,
          day ? runDesk(g.loadout.desk, news, { symbol, ticks: series.ticks }).signals : undefined,
        ),
      ),
      ...level.rivals.map((id, k) => {
        const rv = RIVAL_BY_ID.get(id)!;
        const rpb = variant > 0 ? jitter(rv.playbook, variant * 31 + k) : rv.playbook;
        return rivalFund(rv, rpb, capital, day);
      }),
    ],
    ...(level.params ? { params: withOverrides(level.params) } : {}),
    record,
  };
  const m = new Match(cfg);
  // The player's fund comes first, so its bots are units 0, 1, ...
  const mine = slots.map((_, k) => k);
  let maxAbsPos = 0;
  let sniped = 0;
  let losingSnipes = 0;
  const fees = m.params.fees;
  while (m.step()) {
    opts.onTick?.(m);
    for (const unit of mine) maxAbsPos = Math.max(maxAbsPos, Math.abs(m.units[unit]!.pos));
    for (const f of m.tickFills) {
      if (f.maker >= 0 && f.maker < mine.length && f.taker !== RETAIL && f.kind !== FillKind.FLATTEN) {
        if (-f.side * (f.r - f.px) < 0) sniped += 1;
      }
      if (
        f.taker >= 0 &&
        f.taker < mine.length &&
        f.kind === FillKind.TAKE &&
        f.side * (f.r - f.px) - (fees.takerPerShare + mulDiv(f.px, fees.takerPpm, 1_000_000)) < 0 &&
        isSnipe(f.px, f.r, f.side)
      ) {
        losingSnipes += 1;
      }
    }
  }
  const res = results(m).find((r) => r.id === 0)!;
  const sum = (pick: (u: (typeof res.units)[number]) => number): number =>
    res.units.reduce((a, u) => a + pick(u), 0);
  const passive = sum((u) => u.passiveQty);
  const traded = passive + sum((u) => u.takenQty);
  const usd = (units: number): number => Math.round(units / UNITS_PER_DOLLAR);
  const grades = desk ? gradeDesk(lo.desk, news, desk) : [];
  const calls = (pick: (g: ReaderGrade) => number): number => grades.reduce((a, g) => a + pick(g), 0);
  return {
    match: m,
    playerUnit: 0,
    playerUnits: mine,
    news,
    desk,
    grades,
    metrics: {
      pnlUsd: usd(res.pnl),
      botPnlUsd: res.units.map((u) => usd(u.pnl)),
      scoreUsd: usd(res.score),
      nodes: lo.bots.reduce((a, b) => a + nodeCount(b.playbook), 0),
      passivePct: traded > 0 ? Math.round((passive * 100) / traded) : 0,
      maxAbsPos,
      sniped,
      losingSnipes,
      fills: sum((u) => u.fills),
      carryUsd: usd(res.split.carry),
      fundingUsd: usd(res.split.funding),
      deskUsd: usd(res.split.desk),
      liquidations: sum((u) => u.liquidations),
      signals: desk ? desk.reads.filter((r) => r.status === 'signal').length : 0,
      rightCalls: calls((g) => g.right),
      wrongCalls: calls((g) => g.wrong),
      falseAlarms: calls((g) => g.falseAlarms),
      unread: desk?.unread ?? 0,
    },
  };
}

/** A take counts as a snipe when it was aimed at a quote on the wrong side of R. */
function isSnipe(px: number, r: number, side: 1 | -1): boolean {
  return side === 1 ? px <= r : px >= r;
}

export interface StarResult {
  def: StarDef;
  earned: boolean;
  detail: string;
}

/**
 * Evaluate all three stars. Stars judged on hidden windows use `hidden` when given:
 * the metrics of variants 1…hiddenWindows, in order. Otherwise those windows are run
 * here, and only when a hidden star needs them.
 */
export function evaluateStars(
  level: LevelDef,
  pb: Playbook | Loadout,
  shown: RunMetrics,
  hidden?: RunMetrics[],
): StarResult[] {
  if (hidden && hidden.length !== level.hiddenWindows) {
    throw new Error(`${level.id}: expected ${level.hiddenWindows} hidden windows, got ${hidden.length}`);
  }
  const hiddenRuns = () => {
    hidden ??= Array.from({ length: level.hiddenWindows }, (_, k) => runLevel(level, pb, k + 1).metrics);
    return hidden;
  };
  return level.stars.map((def) => {
    switch (def.kind) {
      case 'profit':
        return {
          def,
          earned: shown.pnlUsd > def.value,
          detail: `P&L $${shown.pnlUsd.toLocaleString('en-US')}`,
        };
      case 'pnlAtLeast':
        return {
          def,
          earned: shown.pnlUsd >= def.value,
          detail: `P&L $${shown.pnlUsd.toLocaleString('en-US')}`,
        };
      case 'nodesAtMost':
        return { def, earned: shown.nodes <= def.value, detail: `${shown.nodes} nodes` };
      case 'passiveAtLeastPct':
        return { def, earned: shown.passivePct >= def.value, detail: `${shown.passivePct}% passive` };
      case 'inventoryWithin':
        return { def, earned: shown.maxAbsPos <= def.value, detail: `max ${shown.maxAbsPos} shares` };
      case 'noLosingSnipes':
        return {
          def,
          earned: shown.losingSnipes === 0 && shown.fills > 0,
          detail: `${shown.losingSnipes} losing snipes`,
        };
      case 'snipedAtMost':
        return { def, earned: shown.sniped <= def.value, detail: `sniped ${shown.sniped} times` };
      case 'hiddenMinPnlUsd': {
        const worst = Math.min(...hiddenRuns().map((h) => h.pnlUsd));
        return {
          def,
          earned: worst >= def.value,
          detail: `worst hidden day $${worst.toLocaleString('en-US')}`,
        };
      }
      case 'hiddenMeanAtLeast': {
        const hs = hiddenRuns();
        const mean = Math.round(hs.reduce((a, h) => a + h.pnlUsd, 0) / hs.length);
        return { def, earned: mean >= def.value, detail: `hidden average $${mean.toLocaleString('en-US')}` };
      }
      case 'hiddenWinsAtLeast': {
        const wins = hiddenRuns().filter((h) => h.pnlUsd > 0).length;
        return { def, earned: wins >= def.value, detail: `${wins} of ${level.hiddenWindows} hidden days` };
      }
      case 'cleanPnlAtLeast': {
        const closes = shown.liquidations;
        return {
          def,
          earned: shown.pnlUsd >= def.value && closes === 0,
          detail: `P&L $${shown.pnlUsd.toLocaleString('en-US')}, ${closes} forced close${closes === 1 ? '' : 's'}`,
        };
      }
      case 'deskCleanCalls': {
        const bad = shown.wrongCalls + shown.falseAlarms;
        return {
          def,
          earned: shown.rightCalls >= def.value && bad === 0,
          detail: `${shown.rightCalls} right, ${shown.wrongCalls} wrong, ${shown.falseAlarms} on nothing`,
        };
      }
      case 'everyBotProfits': {
        const each = shown.botPnlUsd.map((v) => `$${v.toLocaleString('en-US')}`).join(' and ');
        return { def, earned: shown.botPnlUsd.every((v) => v > 0), detail: `the bots made ${each}` };
      }
      case 'hiddenEveryBotWinsAtLeast': {
        const wins = hiddenRuns().filter((h) => h.botPnlUsd.every((v) => v > 0)).length;
        return { def, earned: wins >= def.value, detail: `${wins} of ${level.hiddenWindows} hidden days` };
      }
      case 'fundingAtLeast': {
        const closes = shown.liquidations;
        return {
          def,
          earned: shown.fundingUsd >= def.value && closes === 0,
          detail: `funding $${shown.fundingUsd.toLocaleString('en-US')}, ${closes} forced close${closes === 1 ? '' : 's'}`,
        };
      }
      case 'hiddenNoForcedClose': {
        const hs = hiddenRuns();
        const closes = hs.reduce((a, h) => a + h.liquidations, 0);
        const wins = hs.filter((h) => h.pnlUsd > 0).length;
        return {
          def,
          earned: closes === 0 && wins >= def.value,
          detail: `${wins} of ${level.hiddenWindows} hidden days in profit, ${closes} forced close${closes === 1 ? '' : 's'}`,
        };
      }
      default:
        return { def, earned: false, detail: `unknown star ${String(def.kind)}` };
    }
  });
}
