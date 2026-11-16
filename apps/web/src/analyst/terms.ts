/**
 * Which words in running text get a plain-English card. Each glossary term
 * lists the ways it is written, as small patterns. A leading "=" keeps the
 * capitals exactly as written (SPY, the Street); every other pattern also
 * matches with a capital first letter, as at the start of a sentence.
 */
import type { TermKey } from './glossary.ts';

const WORDS: Partial<Record<TermKey, string[]>> = {
  // The market
  shares: ['shares?'],
  spy: ['=SPY'],
  qqq: ['=QQQ'],
  aapl: ['=AAPL'],
  msft: ['=MSFT'],
  nvda: ['=NVDA'],
  tsla: ['=TSLA'],
  tickerCode: ['tickers?', 'symbols?'],
  exchange: ['exchanges?'],
  iex: ['=IEX'],
  volume: ['trading volume', '(?:high|low) volume'],
  vwap: ['=VWAP'],
  prevClose: ['previous close', 'close of the session before'],
  pit: ['pits?'],
  session: ['sessions?'],
  bell: ['opening bell', 'closing bell', 'the bell', 'the close', 'the open(?! loss| profit| P&L)'],
  headline: ['headlines?'],
  retail: ['retail traders?', 'retail'],
  desk: ['risk desks?', 'desks'],
  capital: ['capital'],
  real: ['real prices?'],
  street: ['=the Street', '=Street'],
  tick: ['ticks?'],
  volatility: ['volatility', 'volatile'],
  sigma: ['=σ(?!_)'],
  // Orders and prices
  order: ['orders?'],
  marketOrder: ['market orders?'],
  bid: [
    'bid and offer',
    'bids and offers',
    'bid-ask',
    'bids?',
    'your offer',
    'an offer',
    'the offer',
    'one offer',
  ],
  mid: ['mid price', 'the mid'],
  spread: ['bid-ask spreads?', 'half-spreads?', 'spreads?'],
  bp: ['basis points?', '=bp'],
  fill: ['fills?', 'filled'],
  quote: ['quot(?:e|es|ed|ing)', 're-quot(?:e|es|ed|ing)'],
  post: ['post(?:s|ed|ing)?', 'resting', 'rests'],
  book: ['order book', 'the book'],
  ladder: ['depth ladder', 'the ladder', 'ladder'],
  tape: ['the tape', 'tape'],
  taking: ['taking', 'takers?', 'takes?'],
  passive: ['passive fills?', 'passive'],
  crossing: ['cross(?:es|ed|ing)? the spread'],
  fees: ['taker fees?', 'closing fee', 'fees?', 'rebates?'],
  liquidity: ['liquidity'],
  flow: ['order flow', 'informed flow', 'uninformed flow', 'the flow'],
  impact: ['price impact', 'impact'],
  size: ['size'],
  roundTrip: ['round trips?', 'round-trip'],
  churn: ['churn(?:s|ing)?'],
  // What you hold
  position: ['positions?', 'exposure'],
  long: ['long positions?', 'when long', 'are long', 'go(?:es)? long'],
  short: ['short positions?', 'when short', 'are short', 'runs short', 'go(?:es)? short'],
  shortSelling: ['sell(?:s|ing)? short', 'sold short', 'short selling', 'short sales?', 'shorts'],
  flat: ['flat'],
  inventory: ['inventory', 'inventories'],
  cap: ['position cap', 'caps?'],
  mark: ['mark(?:s|ed|ing)? to market'],
  upnl: ['open loss(?:es)?', 'open profit', 'open P&L'],
  pnl: ['=P&L', 'profit and loss'],
  risk: ['risk charge'],
  weather: ['=Market moves'],
  // Ways to trade
  maker: ['market makers?', 'market making', 'makers?', 'dealers?'],
  width: ['width'],
  skew: ['skew(?:s|ed|ing)?', 'lean(?:s|ing)?'],
  stale: ['stale'],
  pickedOff: ['picked off', 'pick-offs?', 'pick(?:s|ing)? off'],
  snipe: ['snip(?:e|es|ed|ing|ers?)'],
  sweep: ['sweeps?', 'swept', 'the arb', 'arbitrage'],
  edge: ['edges?'],
  stop: ['stop-loss(?:es)?', 'stop-outs?', 'stops?'],
  gap: ['gap risk', 'gap-down', 'gaps?'],
  hedge: ['hedg(?:e|es|ed|ing)'],
  signal: ['signals?'],
  momentum: ['momentum'],
  meanReversion: ['mean reversion', 'mean-reverting'],
  trend: ['trends?', 'trending'],
  noise: ['noise'],
  mixed: ['mixed strateg(?:y|ies)'],
  equilibrium: ['equilibrium'],
  // News and the models that read it
  newsDesk: ['news desks?', 'the desk', 'your desk'],
  reader: ['readers?'],
  source: ['news sources?'],
  wire: ['news wires?', 'the wire'],
  filing: ['company filings?', 'filings?', 'quarterly reports?'],
  chatter: ['social chatter', 'chatter'],
  rumour: ['rumours?'],
  readingModel: ['reading models?', 'in-house models?'],
  wordCounter: ['word counters?'],
  classifier: ['classifiers?'],
  reportReader: ['report readers?'],
  languageModel: ['language models?'],
  provider: ['providers?'],
  apiKey: ['=API keys?'],
  houseKey: ['house keys?'],
  wordFilter: ['word filters?'],
  repeatNews: ['repeated stor(?:y|ies)', 'drop(?:s|ping)? repeats'],
  confidence: ['signal confidence'],
  call: ['right calls?', 'wrong calls?', 'calls?'],
  falseAlarm: ['false alarms?'],
  deskBill: ['desk bill', 'desk’s bill'],
  // Trade types
  tradeType: ['trade types?'],
  cashAccount: ['cash accounts?', 'cash only'],
  margin: ['margin accounts?', 'on margin', 'margin'],
  futures: ['futures accounts?', 'futures'],
  leverage: ['leverage', 'leveraged'],
  forcedClose: ['forced closes?', 'closed by force', 'liquidations?', 'margin calls?'],
  carry: ['carrying costs?', 'borrowing costs?', 'borrow fees?'],
  // Coin markets. "Coin" alone is not marked: the Chance ticket's lesson flips one.
  coinMarket: ['coin markets?', 'coin levels?'],
  btc: ['=BTC'],
  eth: ['=ETH'],
  sol: ['=SOL'],
  doge: ['=DOGE'],
  spot: ['spot accounts?', 'on spot', '=Spot'],
  perp: ['perpetual contracts?', 'perpetuals?'],
  funding: ['funding rates?', 'funding payments?', 'funding'],
  leverageSetting: ['leverage settings?'],
  isolated: ['isolated margin', 'isolated'],
  cross: ['cross margin'],
  priceStep: ['price steps?'],
  forcedWave: ['waves? of forced (?:closes|selling|buying)', 'liquidation cascades?'],
  squeeze: ['squeezes?'],
  cashCarry: ['cash and carry(?: trades?)?'],
  reduceOnly: ['reduce-only orders?', 'reduce-only', 'only reduce a position'],
  // Bots working together
  scalper: ['scalpers?'],
  radio: ['radio channels?', 'the radio', 'radio'],
  fund: ['funds?'],
  // Competitive play. "House bot" is marked in the singular only: the Test arena's lesson speaks of
  // "the house bots" there, which are that pit's own traders.
  testArena: ['test arena'],
  arena: ['arenas?'],
  rankedMatch: ['ranked match(?:es)?', 'ranked play'],
  rating: ['ratings?'],
  callsign: ['callsigns?'],
  houseBot: ['house bot'],
  // The game
  ticket: ['tickets?'],
  slots: ['slots?'],
  hidden: ['hidden days?'],
  practiceDay: ['practice days?', 'practice markets?', 'practice sessions?'],
  score: ['your score'],
  range: ['± range'],
  // Measuring results
  luck: ['luck share'],
  markout: ['markouts?'],
  adverse: ['adverse selection'],
  sd: ['standard deviations?'],
  variance: ['variance'],
  sharpe: ['=Sharpe ratios?', '=Sharpe'],
  kelly: ['=Kelly criterion', '=Kelly'],
  valueAtRisk: ['=Value at Risk'],
  shortfall: ['expected shortfall'],
  stress: ['stress tests?', 'stress move'],
};

/** Phrases that use one of the words above in its everyday sense: left as plain text. */
const PLAIN = [
  'calls? (?:this|it|that|them)',
  'in order',
  'in exchange',
  'share of your',
  'share of all',
  'the share of',
  'gaps? between',
  'stop the',
  'stops? adding',
  'stops it',
  'cannot stop',
  'flat fee',
  'sample size',
  'it takes',
  'takes? over',
  'takes? place',
  'takes? off',
  'takes? (?:a ticket|you|it back|its place|one off|a side|apart|the news wire)',
  // Only the verb is left plain: a market word after it still gets its card.
  'takes?(?= (?:a profit|profits?|points|rating points|every ticket|a reader|Company filings|Social chatter|effect|time))',
  'bot takes on',
  'session takes',
  // To tick a box, and the tick a star shows: not the market's clock.
  'tick(?:s|ed|ing)? (?:Invert|the box|a box)',
  '(?:shows?|has|gets?|with) a tick',
  // A code to share a bot with, and the verb.
  'share codes?',
  '(?:they|to|you|can) share',
  // Stopping, not a stop-loss.
  'to stop',
  'I stop',
  'last stop',
  // A place on the board to drop a ticket, not one of the level's slots.
  'slot (?:just|before|after|lights)',
  // One of a bot's memories.
  'which slot',
  'slot \\d+',
  'size button',
  'caps (?:it|them)',
  '(?:pit|bot|what|never) stops',
  'right order',
  'order decides',
  'lower edge',
  'impact card',
  'mostly noise',
  'for the noise',
  // An analyst's rating of a stock, in the practice news.
  '(?:buy|sell|hold|stock|credit|analyst) ratings?',
];

interface Entry {
  source: string;
  term: TermKey | null;
  /** Letters the pattern must match at least: the longer phrase is tried first. */
  weight: number;
}

function entry(pattern: string, term: TermKey | null): Entry {
  const exact = pattern.startsWith('=');
  const body = exact ? pattern.slice(1) : pattern;
  const first = body.charAt(0);
  const source =
    !exact && first >= 'a' && first <= 'z' ? `[${first}${first.toUpperCase()}]${body.slice(1)}` : body;
  const weight = body.replace(/\(\?[:!=][^)]*\)\??/g, '').replace(/.\?/g, '').length;
  return { source, term, weight };
}

const ENTRIES: Entry[] = [
  ...PLAIN.map((p) => entry(p, null)),
  ...(Object.entries(WORDS) as [TermKey, string[]][]).flatMap(([term, list]) =>
    list.map((p) => entry(p, term)),
  ),
].sort((a, b) => b.weight - a.weight);

/** One group per entry, whole words only. Capitals are spelled out, so there is no "i" flag. */
const FINDER = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${ENTRIES.map((e) => `(${e.source})`).join('|')})(?![\\p{L}\\p{N}])`,
  'gu',
);

export interface Piece {
  /** Where the piece starts in the text. */
  at: number;
  text: string;
  term?: TermKey;
}

/**
 * Cut a sentence into plain text and glossary terms. A term is marked the first
 * time it appears and left alone after that, so a paragraph is not all underline.
 */
export function splitTerms(text: string): Piece[] {
  const out: Piece[] = [];
  const seen = new Set<TermKey>();
  let from = 0;
  for (const m of text.matchAll(FINDER)) {
    const term = ENTRIES[m.findIndex((g, i) => i > 0 && g !== undefined) - 1]?.term;
    if (!term || seen.has(term)) continue;
    seen.add(term);
    if (m.index > from) out.push({ at: from, text: text.slice(from, m.index) });
    out.push({ at: m.index, text: m[0], term });
    from = m.index + m[0].length;
  }
  if (from < text.length) out.push({ at: from, text: text.slice(from) });
  return out;
}
