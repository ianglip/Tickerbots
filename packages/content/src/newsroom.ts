/**
 * The News Pit, and the Newsroom: the house fund whose bots trade on what a news desk reads.
 *
 * The News Pit is a field contest on a made-up company's news day. Each fund fields a Scalper and a
 * Maker with $250,000 apiece against six of the cast, Headline Hank among them. The day carries stories
 * on the wire, a quarterly report in the filings and rumours on social chatter, a third of them true.
 *
 * The Newsroom shows every piece working together, and the lab measures it (`npm run lab -- news`):
 *   - a desk of three readers, one per source, each raising its signals on a channel of its own;
 *   - a Scalper on a futures account that trades each signal both ways and says it on the radio;
 *   - a Maker on a margin account that never reads the desk. It hears the radio, closes what the news
 *     is about to hurt, and stays out of the way until the story is old.
 *
 * On these practice days a story starts to move the price a few ticks after it is published. That lead
 * is a rule of the practice days. Real news makes no such promise, and the lab says so beside its
 * numbers.
 */
import {
  COMPANIES,
  DEFAULT_WIRE,
  type DeskSpec,
  type NewsItem,
  reader,
  type SynthEvent,
  synthWire,
  type WireSpec,
} from '@tb/desk';
import { type FrameSeries, type MatchConfig, synthSeries } from '@tb/engine';
import { act, type Playbook, playbook, s, say, when } from '@tb/playbook';
import { type BuildOptions, buildMatch, type EntryFund, type FormatDef } from './formats.ts';

export const NEWS_PIT: FormatDef = {
  id: 'news-pit',
  name: 'News Pit',
  blurb:
    'One pit on a day full of news. Your Scalper and Maker, $250,000 each, against six of the cast. Whoever reads the news best, and trades it both ways, takes the day.',
  roster: ['scalper', 'maker'],
  capitalUsd: 250_000,
  rivals: ['larry', 'quinn', 'maya', 'ned', 'mo', 'hank'],
  budget: 32,
  contest: 'field',
};

/** One hour. */
export const NEWS_PIT_TICKS = 720;

/** The news of a News Pit day: four stories, a quarterly report, three rumours, and plenty of noise. */
export const NEWS_PIT_WIRE: WireSpec = {
  ...DEFAULT_WIRE,
  stories: 4,
  trickyPct: 30,
  reports: 1,
  noise: 4,
  loudPct: 50,
  others: 2,
  rumours: 3,
  truePct: 34,
  repeatPct: 40,
  lag: [3, 5],
};

/** Where each made-up company's shares start the day, in price units. */
export const COMPANY_PRICE: Readonly<Record<string, number>> = {
  NOVR: 840_000,
  HLXB: 620_000,
  KRNL: 960_000,
  ORBF: 470_000,
  SOLV: 1_310_000,
  PXLS: 280_000,
};

export interface NewsPitDay {
  symbol: string;
  series: FrameSeries;
  news: NewsItem[];
  /** The price moves behind the news. The lab reads these; no bot ever does. */
  events: SynthEvent[];
}

export interface NewsPitDayOptions {
  ticks?: number;
  /** Changes to the day's news, for the lab's what-if runs. */
  wire?: Partial<WireSpec>;
}

/** One practice day for a made-up company: its news, and prices that follow the news. */
export function newsPitDay(symbol: string, seed: number, opts: NewsPitDayOptions = {}): NewsPitDay {
  const company = COMPANIES.find((c) => c.symbol === symbol);
  const price = COMPANY_PRICE[symbol];
  if (!company || price === undefined) throw new Error(`no made-up company trades as ${symbol}`);
  const ticks = opts.ticks ?? NEWS_PIT_TICKS;
  const wire = synthWire({ seed, company, ticks, spec: { ...NEWS_PIT_WIRE, ...opts.wire } });
  const series = synthSeries({
    seed: (seed * 7_919 + 1_000) >>> 0,
    ticks,
    symbols: [{ symbol, price, volumePerTick: 12_000, sigmaPpm: 160, events: wire.events }],
  });
  return { symbol, series, news: wire.items, events: wire.events };
}

/** A News Pit match on one day: the entries against the cast, everyone's desk reading the same news. */
export function newsPitMatch(
  day: NewsPitDay,
  entries: EntryFund[],
  opts: Omit<BuildOptions, 'news'>,
): MatchConfig {
  return buildMatch(NEWS_PIT, day.series, day.symbol, entries, { ...opts, news: day.news });
}

/** Words that only turn up in loud stories about nothing. */
const FILLER = ['award', 'charity', 'drill', 'museum', 'coffee', 'emails', 'fun'];
/** Marks of a rumour that comes to nothing. */
const HYPE = ['!!!', 'cousin', 'insiders'];

/** Desk channels, one per source. */
const WIRE = 0;
const FILINGS = 1;
const CHATTER = 2;
/** The radio channel the Scalper calls the news on. */
const CALLS = 0;

/**
 * The Newsroom's desk. The classifier reads the wire, skipping filler and repeats. The report reader
 * works the filings, where the headline says nothing and the numbers are in the body. The word counter
 * reads social chatter and throws out the loud, vague posts, which leaves the rumours worth trading.
 */
export const NEWSROOM_DESK: DeskSpec = {
  readers: [
    reader({
      id: 'wire',
      name: 'Wire',
      source: 'wire',
      model: 'bayes',
      dedupe: 80,
      exclude: FILLER,
      minScore: 20,
      channel: WIRE,
    }),
    reader({
      id: 'filings',
      name: 'Filings',
      source: 'filings',
      part: 'full',
      model: 'numbers',
      minScore: 20,
      channel: FILINGS,
    }),
    reader({
      id: 'chatter',
      name: 'Chatter',
      source: 'chatter',
      model: 'lexicon',
      exclude: HYPE,
      minScore: 20,
      channel: CHATTER,
    }),
  ],
};

const age = (ch: number) => s('signal_age', { ch });
const signal = (ch: number) => s('signal', { ch });
const closeAll = () => act('close', { pct: '100', mode: 'take' });

/** Buy good news and sell bad news short, while the signal on a channel is fresh. */
const tradeChannel = (ch: number, note: string) =>
  when(
    age(ch),
    '<',
    '4',
    [
      when(signal(ch), '>', '20', [act('take', { side: 'buy', size: '100' })]),
      when(signal(ch), '<', '-20', [act('take', { side: 'sell', size: '100' })]),
    ],
    { note },
  );

/**
 * The Newsroom's Scalper. With `calls` it says every signal on the radio the tick it lands; without, it
 * trades the same way and keeps the news to itself, which is how the lab prices the radio.
 */
export function newsroomScalper(calls = true): Playbook {
  return playbook('newsroom-scalper', 'Newsroom scalper', 'scalper', [
    ...(calls
      ? [WIRE, FILINGS, CHATTER].map((ch) =>
          when(age(ch), '<', '1', [say(CALLS, { s: signal(ch) }, 'tell the Maker')]),
        )
      : []),
    when(s('upnl'), '<', '-30', [closeAll()], { note: 'the trade went wrong: get out' }),
    tradeChannel(WIRE, 'a story on the wire'),
    tradeChannel(FILINGS, 'a quarterly report'),
    tradeChannel(CHATTER, 'a rumour worth trading'),
    when(age(WIRE), '>', '14', [
      when(age(FILINGS), '>', '14', [
        when(
          age(CHATTER),
          '>',
          '30',
          [when(s('position'), '!=', '0', [closeAll()], { note: 'every story is old: take the profit' })],
          { note: 'a rumour takes longer to play out' },
        ),
      ]),
    ]),
  ]);
}

const QUOTE = { width: '1.1', skew: '60', size: '15' };

/** A Maker that quotes both sides all day and hears nothing. News runs it over. */
export const PLAIN_MAKER: Playbook = playbook('plain-maker', 'Quote both sides', 'maker', [
  act('quote', QUOTE),
]);

const stepAside = () => [act('cancel', { side: 'both' }), act('hold')];

/**
 * The Newsroom's Maker. It has no line to the desk. For sixteen ticks after the Scalper calls a story
 * it closes whatever the story is about to hurt and pulls its quotes; the rest of the day it earns the
 * spread.
 */
export const NEWSROOM_MAKER: Playbook = playbook('newsroom-maker', 'Newsroom maker', 'maker', [
  when(
    s('heard_age', { ch: CALLS }),
    '<',
    '16',
    [
      when(
        s('heard', { ch: CALLS }),
        '>',
        '20',
        [when(s('position'), '<', '0', [closeAll()], { note: 'short into good news' }), ...stepAside()],
        { note: 'good news: the price is about to rise' },
      ),
      when(
        s('heard', { ch: CALLS }),
        '<',
        '-20',
        [when(s('position'), '>', '0', [closeAll()], { note: 'long into bad news' }), ...stepAside()],
        { note: 'bad news: the price is about to fall' },
      ),
    ],
    { note: 'the Scalper just called a story' },
  ),
  act('quote', QUOTE),
]);

/** The house fund for the News Pit. */
export const NEWSROOM: EntryFund = {
  name: 'Newsroom',
  playbooks: [newsroomScalper(), NEWSROOM_MAKER],
  accounts: ['futures', 'margin'],
  desk: NEWSROOM_DESK,
};
