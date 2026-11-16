/** Serializable run data passed from the simulation worker to the UI. */
import type { AccountId, MarginMode, RunMetrics, StarResult } from '@tb/content';
import type { DeskRead, DeskSpec, NewsItem, ReaderGrade } from '@tb/desk';
import type { FundResult } from '@tb/engine';
import type { Playbook } from '@tb/playbook';

export interface UnitInfo {
  id: number;
  fund: number;
  name: string;
  cls: string;
  npc: boolean;
  /** Three-letter floor badge, like the ones worn on trading jackets. */
  badge: string;
  /** Jacket color, CSS hex. */
  jacket: string;
}

export interface BookOrder {
  unit: number;
  side: 1 | -1;
  px: number;
  qty: number;
  born: number;
}

export interface FillView {
  /** Index into the run (0-based). */
  i: number;
  taker: number;
  maker: number;
  side: 1 | -1;
  px: number;
  qty: number;
  kind: number;
  r: number;
}

/** Another run of the same level, shown beside this one for comparison. It never trades in this pit. */
export interface Pace {
  /** Your previous run of this level, or the level's starter bot. */
  kind: 'last' | 'starter';
  /** P&L per tick, in dollars. */
  pnl: Float64Array;
}

/** One of the player's bots in a run. */
export interface BotView {
  /** Its unit id in the match. */
  unit: number;
  /** The seat it fills in the fund: "Scalper", "Maker". */
  name: string;
  cls: string;
  /** Its trade type. */
  account: AccountId;
  /** On a perpetual: the leverage setting and the margin mode it ran with. */
  leverage?: number;
  margin?: MarginMode;
  playbook: Playbook;
  /** Decision trace bytes per tick (null when the bot did not decide). */
  traces: (number[] | null)[];
}

/** Something one of the player's bots said on the fund's radio. Teammates hear it a tick later. */
export interface RadioSay {
  /** Tick index (0-based). */
  i: number;
  unit: number;
  ch: number;
  v: number;
}

/** One funding payment on a perpetual held by one of the player's bots. */
export interface FundingPay {
  /** Tick index (0-based). */
  i: number;
  unit: number;
  /** What the bot was paid, in dollars: below zero, it paid. */
  usd: number;
  /** The rate of the payment, in parts per million of the position's value. */
  ppm: number;
}

/** What a coin market adds to a run. A stock level's run has none of it. */
export interface CoinView {
  /** The perpetual's funding rate at each tick, in parts per million a payment. Above zero, longs pay. */
  funding: number[];
  /** Ticks between funding payments. The payments fall on ticks every − 1, 2 × every − 1, and so on. */
  fundingEvery: number;
  /** Every payment the player's bots made or received, in order. */
  payments: FundingPay[];
  /**
   * Positions of other traders closed by force at each tick, in the engine's lots: above zero forced
   * buying (shorts closed), below zero forced selling (longs closed).
   */
  forced: number[];
  /**
   * For each of the player's bots, in fund order: how far the price could move against its position at
   * the end of each tick before the position is closed by force, in basis points. 10,000 where nothing
   * can be closed: no position, or a trade type that never closes one by force (spot).
   */
  room: number[][];
}

/** The player's news desk in a run: its readers, and what they made of every item. */
export interface DeskView {
  spec: DeskSpec;
  reads: DeskRead[];
  grades: ReaderGrade[];
  /** Items a language model should have read and did not. */
  unread: number;
  /** Why they went unread, in the server's words; null when nothing did, or nobody asked. */
  error: string | null;
}

export interface RunView {
  levelId: string;
  symbol: string;
  modelledOn: string;
  ticks: number;
  /** Full session length when the run is still growing (live); the chart scales to it. */
  capacity?: number;
  units: UnitInfo[];
  /** The unit id of the player's bot in focus: the one whose tree and trades the panels follow. */
  player: number;
  /**
   * The name the fund in focus goes by when whoever is watching is not its player: the pit behind the
   * main menu plays other players' sessions. Left out, the panels call that fund "You".
   */
  owner?: string;
  /** All of the player's bots, in fund order. `player`, `traces` and `playbook` belong to one of them. */
  bots: BotView[];
  /** The day's news in time order; empty on a day without any. */
  news: NewsItem[];
  /** The player's news desk, or null when the level has none. */
  desk: DeskView | null;
  /** Everything the player's bots said on the radio, in order. */
  says: RadioSay[];
  /** A coin level's funding and forced closes. Absent on a stock level. Sizes and prices: ui/market.ts. */
  coin?: CoinView;
  r: number[];
  half: number[];
  streetBid: number[];
  streetAsk: number[];
  /** Street depth still available at the first 6 levels, per tick. */
  streetBidDepth: number[][];
  streetAskDepth: number[][];
  /** Player resting orders after each tick (what the next tick's takers will face). */
  books: BookOrder[][];
  fills: FillView[];
  /** Index of the first fill of each tick in `fills` (length ticks + 1). */
  fillStart: number[];
  pos: number[][];
  equity: number[][];
  /** Starting capital per unit (units of $0.0001). */
  capital: number[];
  /** Player decision trace bytes per tick (null when the unit did not decide). */
  traces: (number[] | null)[];
  results: FundResult[];
  metrics: RunMetrics;
  playbook: Playbook;
  /** A line to race on the same market: your last run here, or the level's starter bot. */
  pace?: Pace;
  /** The player's numbers for this day. Set by the worker's `run`; live runs leave it out. */
  day?: DayStats;
}

/** Where one day's P&L came from, in whole dollars. Costs are negative. */
export interface SplitUsd {
  /** Paid to you by traders who crossed your resting orders. */
  spread: number;
  /** Lost when your stale quotes were swept or sniped after the real price moved (≤ 0). */
  swept: number;
  /** Result of the trades your bot took (crossing the spread costs; sniping stale quotes pays). */
  take: number;
  /** Inventory × real price change: mostly luck. */
  weather: number;
  /** Rebates minus taker fees and the closing fee. */
  fees: number;
  /** Borrow fees on shares sold short and interest on borrowed money (≤ 0). */
  carry: number;
  /** The news desk's bill for what its models read (≤ 0). */
  desk: number;
  /** Funding on perpetuals: what the fund was paid, less what it paid. Either sign. */
  funding: number;
  /** The risk charge for carrying inventory through volatility (≤ 0). */
  risk: number;
  /** Quoting-obligation penalty, when the format has one (≤ 0). */
  penalty: number;
}

/** One trading day's numbers for the player's fund. Money in whole dollars. */
export interface DayStats {
  /** Window variant (seed) the day came from: 0 is the level's shown window. */
  variant: number;
  scoreUsd: number;
  pnlUsd: number;
  /** Each bot's own P&L, in fund order. */
  botPnlUsd: number[];
  split: SplitUsd;
  fills: number;
  passivePct: number;
  maxAbsPos: number;
  /** Times a rival or the Street's arbitrage traded against your stale quote. */
  sniped: number;
  /** Snipes you took that lost money after fees. */
  losingSnipes: number;
  /** Dollars lost to stale-quote pick-offs, by who picked you off ("Street sweep" for the arbitrage). */
  pickedBy: Record<string, number>;
  /** Times a bot's losing position was closed by force. */
  liquidations: number;
  /** Readings the news desk handed to the bots. */
  signals: number;
  /** Desk calls that pointed the right way, the wrong way, and at news that moved nothing. */
  rightCalls: number;
  wrongCalls: number;
  falseAlarms: number;
}

/** How often each ticket did its job, as shares (0–1) of all the bot's decisions. */
export interface TicketUse {
  /** The decision got as far as this ticket. */
  reached: number;
  /** A condition passed (or a Chance/Memory let evaluation through). */
  passed: number;
  /** An action was the one the bot carried out. */
  ran: number;
}

/** A fund measured over a fixed set of hidden days. */
export interface Profile {
  /** Fingerprint of (level, fund, bot in focus, days): equal keys mean identical results. */
  key: string;
  levelId: string;
  /** The bot `usage` and `decisions` are about (index into the fund's bots). */
  focus: number;
  /** Variants (seeds) of the hidden days, in order; profiles with the same list are paired day by day. */
  variants: number[];
  days: DayStats[];
  /** The shown window (variant 0), measured in the same call; not in `days`, `usage` or `decisions`. */
  shown: DayStats;
  /** The shown window's exact RunMetrics: the numbers evaluateStars uses for stars judged on it. */
  shownMetrics: RunMetrics;
  /** Per node id of the bot in focus, over the hidden days only. */
  usage: Record<string, TicketUse>;
  /** Total decisions across all days (the denominator of `usage`). */
  decisions: number;
  /** Wall time spent computing it in the worker. */
  ms: number;
}

export interface SuiteResult {
  windows: number;
  meanDiffUsd: number;
  ciUsd: number;
  winRate: number;
  aMeanUsd: number;
  bMeanUsd: number;
}

export interface StarsResult {
  stars: StarResult[];
  /** The level's hidden star days (variants 1…hiddenWindows), measured once and shared with the debrief. */
  days: DayStats[];
}
