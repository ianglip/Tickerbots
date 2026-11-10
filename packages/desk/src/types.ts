/**
 * The news desk's vocabulary.
 *
 * A desk never runs inside the engine. It reads a day's news before the session is simulated and
 * hands the engine a list of dated readings (`SignalEvent`s), so a session with a desk is exactly
 * as repeatable as one without.
 */

/** Where an item came from. `alpaca` is real recorded news; the others are written by `synthWire`. */
export type NewsSource = 'wire' | 'filings' | 'chatter' | 'alpaca';

export type NewsKind = 'headline' | 'report' | 'post';

/** What the item really did to the price. Hidden from every model; used only to grade a desk. */
export interface NewsTruth {
  dir: -1 | 0 | 1;
  /** Size of the move in parts per million, signed. */
  movePpm: number;
  /** Tick the price starts to move. */
  at: number;
}

export interface NewsItem {
  id: string;
  /** Tick the item is published. */
  tick: number;
  /** The stock the item is about, which is not always the one being traded. */
  symbol: string;
  source: NewsSource;
  kind: NewsKind;
  headline: string;
  body: string;
  truth?: NewsTruth;
}

/** What a model makes of one item: a direction and how sure it is. */
export interface Reading {
  /** -100 (very bad for the price) to 100 (very good). */
  score: number;
  /** 0 to 100. */
  conf: number;
}

export type ModelId = 'alert' | 'lexicon' | 'numbers' | 'bayes' | 'llm';

export interface ModelDef {
  id: ModelId;
  name: string;
  /** One plain sentence for the picker. */
  blurb: string;
  /** Ticks between an item arriving and the reading reaching the bots. Fixed by rule, not measured. */
  latency: number;
  /** What one item costs to read, in engine units ($0.0001). */
  cost: number;
}

/** Reading the whole item instead of the headline takes this many more ticks... */
export const FULL_TEXT_TICKS = 1;
/** ...and costs this many times as much. */
export const FULL_TEXT_COST_MULT = 2;

export const MODELS: Record<ModelId, ModelDef> = {
  alert: {
    id: 'alert',
    name: 'Any news',
    blurb: 'Says only that something was published. Instant and free.',
    latency: 0,
    cost: 0,
  },
  lexicon: {
    id: 'lexicon',
    name: 'Word counter',
    blurb: 'Counts good words and bad words. Fast and cheap, and easy to fool.',
    latency: 1,
    cost: 10_000,
  },
  numbers: {
    id: 'numbers',
    name: 'Report reader',
    blurb: 'Pulls the numbers out of a company report and compares them with what was expected.',
    latency: 0,
    cost: 10_000,
  },
  bayes: {
    id: 'bayes',
    name: 'House classifier',
    blurb: 'A small model trained on thousands of past headlines. Reads phrases, not just words.',
    latency: 2,
    cost: 30_000,
  },
  llm: {
    id: 'llm',
    name: 'Language model',
    blurb: 'A large language model reads the item the way a person would. Slow and costly, rarely fooled.',
    latency: 4,
    cost: 100_000,
  },
};

export const MODEL_IDS: ModelId[] = ['alert', 'lexicon', 'numbers', 'bayes', 'llm'];

export interface SourceDef {
  id: NewsSource;
  name: string;
  blurb: string;
}

export const SOURCES: Record<NewsSource, SourceDef> = {
  wire: {
    id: 'wire',
    name: 'News wire',
    blurb: 'Professional headlines, seconds after the event. Some are worded to mislead a quick reader.',
  },
  filings: {
    id: 'filings',
    name: 'Company filings',
    blurb:
      'Quarterly reports straight from the company. The headline says nothing; the numbers are in the body.',
  },
  chatter: {
    id: 'chatter',
    name: 'Social chatter',
    blurb: 'Posts from strangers. Most are noise; a few are early and right.',
  },
  alpaca: {
    id: 'alpaca',
    name: 'Real headlines',
    blurb: 'Real news recorded with the real trading day.',
  },
};

/** Who answers for a language-model reader: the house key or the player's own, at a provider. */
export interface LlmChoice {
  provider: string;
  model?: string;
  key: 'house' | 'own';
  /** Extra instructions the player wrote for the model. */
  instructions?: string;
}

/**
 * One reader on the desk: a source, the transformers that tidy it, a model, and the signal it writes to.
 * Transformers run in the order listed here, before the model, and cost nothing.
 */
export interface ReaderSpec {
  id: string;
  name: string;
  source: NewsSource;
  /** Read the headline only, or the headline and the body. */
  part: 'headline' | 'full';
  /** Skip items about other companies. */
  symbolOnly: boolean;
  /** Keep only items that contain one of these words (empty = keep all). */
  include: string[];
  /** Drop items that contain one of these words. */
  exclude: string[];
  /** Drop an item that says the same as one seen in the last this-many ticks (0 = off). */
  dedupe: number;
  model: ModelId;
  /** Extra words for the word counter. */
  words?: { up: string[]; down: string[] };
  llm?: LlmChoice;
  /** Readings less sure than this are thrown away (the bill is still paid). */
  minConf: number;
  /**
   * Readings closer to zero than this are thrown away too, so a calm "nothing happened" does not wipe a
   * live signal off its channel. Leave at 0 for the "Any news" model, whose score is always 0.
   */
  minScore: number;
  /** Signal the reading is written to, 0 to 3 (A to D). */
  channel: number;
}

export interface DeskSpec {
  readers: ReaderSpec[];
}

export const MAX_READERS = 4;
export const EMPTY_DESK: DeskSpec = { readers: [] };

export function reader(over: Partial<ReaderSpec> & Pick<ReaderSpec, 'id' | 'model'>): ReaderSpec {
  return {
    name: MODELS[over.model].name,
    source: 'wire',
    part: 'headline',
    symbolOnly: true,
    include: [],
    exclude: [],
    dedupe: 0,
    minConf: 0,
    minScore: 0,
    channel: 0,
    ...over,
  };
}

/** Ticks from publication to delivery for this reader. */
export function readerLatency(r: ReaderSpec): number {
  const full = r.part === 'full' || r.model === 'numbers';
  return MODELS[r.model].latency + (full && r.model !== 'alert' ? FULL_TEXT_TICKS : 0);
}

/** What this reader pays for each item it reads, in engine units. */
export function readerCost(r: ReaderSpec): number {
  const full = r.part === 'full' || r.model === 'numbers';
  return MODELS[r.model].cost * (full ? FULL_TEXT_COST_MULT : 1);
}
