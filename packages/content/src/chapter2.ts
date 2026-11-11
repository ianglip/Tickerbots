/**
 * Campaign chapter 2, "The Wire": news, trade types and a second bot, and a last level where every
 * part is open at once.
 *
 * These levels are played on made-up companies, so that no invented headline is ever about a real one.
 * On their days a story starts to move the price a few ticks after it is published. That lead is a rule
 * of the practice days; real news makes no such promise.
 */
import { DEFAULT_WIRE, reader } from '@tb/desk';
import { act, playbook, s, when } from '@tb/playbook';
import type { LevelDef } from './campaign.ts';
import { NEWS_PIT_WIRE, NEWSROOM, NEWSROOM_DESK } from './newsroom.ts';

/** Ticks since the desk last raised a signal on a channel. */
const age = (ch = 0) => s('signal_age', { ch });
/** That signal: above zero is good news for the stock, below zero is bad. */
const signal = (ch = 0) => s('signal', { ch });
const buy = (size: string) => act('take', { side: 'buy', size });
const sell = (size: string) => act('take', { side: 'sell', size });
const closeAll = () => act('close', { pct: '100', mode: 'take' });

const HIDDEN = { flipEvents: false, driftRangePpm: 10 };

/** Words that only turn up in loud stories about nothing. */
const FILLER = ['award', 'charity', 'drill', 'museum', 'coffee', 'emails', 'fun'];

const l6Starter = playbook('l6-starter', 'Buy the news', 'scalper', [
  when(age(), '<', '2', [buy('50')], { note: 'news just landed' }),
  when(age(), '>', '25', [when(s('position'), '>', '0', [closeAll()])], { note: 'the story is old' }),
]);

const l7Starter = playbook('l7-starter', 'Buy good news', 'scalper', [
  when(age(), '<', '4', [when(signal(), '>', '20', [buy('100')], { note: 'good news' })]),
  when(age(), '>', '14', [when(s('position'), '>', '0', [closeAll()])], { note: 'the story is old' }),
]);

/** Buys good news, sells bad news short, and gets out when the story is old. */
const tradeTheNews = (id: string) =>
  playbook(id, 'Trade the news', 'scalper', [
    when(age(), '<', '4', [
      when(signal(), '>', '20', [buy('100')], { note: 'good news' }),
      when(signal(), '<', '-20', [sell('100')], { note: 'bad news' }),
    ]),
    when(age(), '>', '14', [when(s('position'), '!=', '0', [closeAll()])], { note: 'the story is old' }),
  ]);

const l8Starter = tradeTheNews('l8-starter');
const l9Scalper = tradeTheNews('l9-scalper');
const l9Maker = playbook('l9-maker', 'Quote both sides', 'maker', [
  act('quote', { width: '1.1', skew: '60', size: '15' }),
]);
const l10Scalper = tradeTheNews('l10-scalper');
const l10Maker = playbook('l10-maker', 'Quote both sides', 'maker', [
  act('quote', { width: '1.1', skew: '60', size: '15' }),
]);

export const CHAPTER_2: LevelDef[] = [
  {
    id: 'L6',
    title: 'Read the Wire',
    lesson:
      'News moves prices, and a bot can read it. The news desk turns each headline into a number your bot can act on.',
    brief:
      'Nova Robotics is in the news all day, and on these practice days a story starts to move the price a few ticks after it lands. Your desk raises a signal whenever any headline arrives, and the starter bot buys every one of them, good or bad. Put a reader on the desk that can tell the two apart, and make the bot buy only good news.',
    cls: 'scalper',
    tier: 6,
    budget: 10,
    capitalUsd: 1_000_000,
    rivals: ['wade', 'ned'],
    scenario: {
      modelledOn: 'Nova Robotics, a made-up company, on a day with four stories that move its price',
      ticks: 480,
      synth: { symbol: 'NOVR', price: 840_000, volumePerTick: 12_000, sigmaPpm: 160 },
      hidden: HIDDEN,
    },
    starter: l6Starter,
    stars: [
      { kind: 'profit', value: 0, label: 'Finish with a profit' },
      { kind: 'pnlAtLeast', value: 15_000, label: 'Earn at least $15,000' },
      { kind: 'hiddenWinsAtLeast', value: 7, label: 'Profit on at least 7 of 10 hidden days' },
    ],
    hiddenWindows: 10,
    bots: [{ name: 'Scalper', cls: 'scalper', starter: l6Starter, accounts: ['cash'] }],
    news: {
      seed: 6001,
      spec: { ...DEFAULT_WIRE, stories: 4, trickyPct: 0, noise: 3, loudPct: 0, others: 2, repeatPct: 0 },
    },
    desk: {
      starter: { readers: [reader({ id: 'r1', model: 'alert' })] },
      models: ['alert', 'lexicon'],
      sources: ['wire'],
      maxReaders: 1,
    },
  },
  {
    id: 'L7',
    title: 'Short It',
    lesson:
      'A trade type sets what a bot may do: sell shares it does not own, borrow to trade bigger, and how soon a losing trade is closed by force.',
    brief:
      'Bad news is half the news. On a cash account your bot can only buy, so it sits out every fall. Switch the trade type to margin or futures, then teach the bot to sell short on bad news and buy back later. This account is small, $25,000, so borrowing matters: bigger trades earn more, and a bad one can be closed by force.',
    cls: 'scalper',
    tier: 7,
    budget: 12,
    capitalUsd: 25_000,
    rivals: ['wade', 'ned'],
    scenario: {
      modelledOn: 'Nova Robotics, a made-up company, on a day of mostly bad news',
      ticks: 480,
      synth: { symbol: 'NOVR', price: 840_000, volumePerTick: 12_000, sigmaPpm: 160 },
      hidden: HIDDEN,
    },
    starter: l7Starter,
    stars: [
      { kind: 'profit', value: 0, label: 'Finish with a profit' },
      { kind: 'cleanPnlAtLeast', value: 5_000, label: 'Earn at least $5,000 with no forced close' },
      { kind: 'hiddenMinPnlUsd', value: 0, label: 'No hidden day ends with a loss' },
    ],
    hiddenWindows: 10,
    bots: [{ name: 'Scalper', cls: 'scalper', starter: l7Starter, accounts: ['cash', 'margin', 'futures'] }],
    news: {
      seed: 7596,
      spec: {
        ...DEFAULT_WIRE,
        stories: 4,
        trickyPct: 25,
        noise: 3,
        loudPct: 0,
        others: 2,
        repeatPct: 0,
        move: [10_000, 26_000],
        lag: [3, 5],
      },
    },
    desk: {
      starter: { readers: [reader({ id: 'r1', model: 'lexicon' })] },
      models: ['alert', 'lexicon'],
      sources: ['wire'],
      maxReaders: 1,
    },
  },
  {
    id: 'L8',
    title: 'Second Opinion',
    lesson:
      'No reader is right about everything. Filters, a better model and a second source make a desk you can trust.',
    brief:
      'Helix Bio’s wire is noisy today: stories that sound important and are not, old stories repeated, and wording that fools a word counter. Rumours on social chatter run ahead of the wire, and most of them are false. Build a desk that calls only real stories, and calls them the right way.',
    cls: 'scalper',
    tier: 7,
    budget: 16,
    capitalUsd: 250_000,
    rivals: ['wade', 'ned'],
    scenario: {
      modelledOn: 'Helix Bio, a made-up company, on a noisy news day with rumours',
      ticks: 600,
      synth: { symbol: 'HLXB', price: 620_000, volumePerTick: 12_000, sigmaPpm: 160 },
      hidden: HIDDEN,
    },
    starter: l8Starter,
    stars: [
      { kind: 'profit', value: 0, label: 'Finish with a profit' },
      {
        kind: 'deskCleanCalls',
        value: 6,
        label: 'The desk makes at least 6 right calls, no wrong calls and no false alarms',
      },
      { kind: 'hiddenMinPnlUsd', value: 11_000, label: 'Earn at least $11,000 on every hidden day' },
    ],
    hiddenWindows: 10,
    bots: [{ name: 'Scalper', cls: 'scalper', starter: l8Starter, accounts: ['margin', 'futures'] }],
    news: {
      seed: 8311,
      spec: {
        ...DEFAULT_WIRE,
        stories: 5,
        trickyPct: 40,
        noise: 4,
        loudPct: 60,
        others: 2,
        repeatPct: 40,
        rumours: 3,
        truePct: 40,
        lag: [3, 5],
      },
    },
    desk: {
      starter: { readers: [reader({ id: 'r1', model: 'lexicon' })] },
      models: ['alert', 'lexicon', 'bayes'],
      sources: ['wire', 'chatter'],
      maxReaders: 3,
    },
  },
  {
    id: 'L9',
    title: 'Two Bots, One Fund',
    lesson:
      'Bots in one fund can talk. One hears the news, says it on the radio, and the other gets out of the way.',
    brief:
      'You run two bots now. The Scalper trades Kernel Chips’ news and does well. The Maker quotes both sides and has no line to the news desk, so it loses money whenever a story moves the price. Have the Scalper say what it hears on the radio, and have the Maker listen: cancel its quotes, and close a position the news is about to move against.',
    cls: 'scalper',
    tier: 9,
    budget: 16,
    capitalUsd: 250_000,
    rivals: ['hank', 'quinn', 'wade', 'ned'],
    scenario: {
      modelledOn: 'Kernel Chips, a made-up company, with five stories on the wire',
      ticks: 600,
      synth: { symbol: 'KRNL', price: 960_000, volumePerTick: 12_000, sigmaPpm: 160 },
      hidden: HIDDEN,
    },
    starter: l9Scalper,
    stars: [
      { kind: 'everyBotProfits', value: 0, label: 'Both bots finish with a profit' },
      { kind: 'pnlAtLeast', value: 28_000, label: 'Earn at least $28,000 as a fund' },
      {
        kind: 'hiddenEveryBotWinsAtLeast',
        value: 7,
        label: 'Both bots profit on at least 7 of 10 hidden days',
      },
    ],
    hiddenWindows: 10,
    bots: [
      { name: 'Scalper', cls: 'scalper', starter: l9Scalper, accounts: ['margin', 'futures'] },
      { name: 'Maker', cls: 'maker', starter: l9Maker, accounts: ['margin', 'futures'], deny: ['desk'] },
    ],
    news: {
      seed: 9001,
      spec: {
        ...DEFAULT_WIRE,
        stories: 5,
        trickyPct: 30,
        noise: 3,
        loudPct: 40,
        others: 2,
        repeatPct: 30,
        lag: [4, 6],
      },
    },
    desk: {
      starter: {
        readers: [reader({ id: 'r1', model: 'bayes', dedupe: 80, exclude: FILLER, minScore: 20 })],
      },
      models: ['alert', 'lexicon', 'bayes'],
      sources: ['wire', 'chatter'],
      maxReaders: 3,
    },
  },
  {
    id: 'L10',
    title: 'The Newsroom',
    lesson:
      'A fund is a system: sources, filters, models, trade types and bots that talk. Every part of it is yours to choose.',
    brief:
      'Orbit Freight has a full news day: stories on the wire, a quarterly report in the filings, and rumours on social chatter, most of them false. Six rivals trade it, Headline Hank among them. Everything is open here: every source and every model, a language model included, four readers, both bots and every trade type. Your starter fund reads the wire and nothing else, and its Maker loses money on every story. Build a fund that reads all three sources.',
    cls: 'scalper',
    tier: 9,
    budget: 32,
    capitalUsd: 250_000,
    rivals: ['larry', 'quinn', 'maya', 'ned', 'mo', 'hank'],
    scenario: {
      modelledOn:
        'Orbit Freight, a made-up company, on a day with wire stories, a quarterly report and rumours',
      ticks: 720,
      synth: { symbol: 'ORBF', price: 470_000, volumePerTick: 12_000, sigmaPpm: 160 },
      hidden: HIDDEN,
    },
    starter: l10Scalper,
    stars: [
      { kind: 'everyBotProfits', value: 0, label: 'Both bots finish with a profit' },
      { kind: 'pnlAtLeast', value: 30_000, label: 'Earn at least $30,000 as a fund' },
      { kind: 'hiddenMinPnlUsd', value: 8_000, label: 'Earn at least $8,000 on every hidden day' },
    ],
    hiddenWindows: 10,
    bots: [
      { name: 'Scalper', cls: 'scalper', starter: l10Scalper, accounts: ['margin', 'futures', 'cash'] },
      { name: 'Maker', cls: 'maker', starter: l10Maker, accounts: ['margin', 'futures', 'cash'] },
    ],
    // The News Pit's day: four stories, a quarterly report, three rumours and plenty of noise.
    news: { seed: 10007, spec: NEWS_PIT_WIRE },
    desk: {
      starter: {
        readers: [reader({ id: 'r1', model: 'bayes', dedupe: 80, exclude: FILLER, minScore: 20 })],
      },
      models: ['alert', 'lexicon', 'numbers', 'bayes', 'llm'],
      sources: ['wire', 'filings', 'chatter'],
      maxReaders: 4,
    },
    // The fund the lab measures (`npm run lab -- news`), as a worked example to load and take apart.
    example: {
      name: 'The Newsroom',
      blurb:
        'The house fund. Three readers, one for each source. A Scalper on futures trades every signal both ways and calls it on the radio. A Maker on margin never reads the desk: it hears the call, closes what the news is about to hurt, and steps aside.',
      loadout: {
        bots: [
          { playbook: NEWSROOM.playbooks[0]!, account: 'futures' },
          { playbook: NEWSROOM.playbooks[1]!, account: 'margin' },
        ],
        desk: NEWSROOM_DESK,
      },
    },
  },
];
