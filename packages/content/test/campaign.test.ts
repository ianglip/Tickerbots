/**
 * Every star in every level must stay earnable. Stars accumulate across attempts,
 * so each level lists known solutions that together earn all three. A balance
 * change that breaks one of these fails here before it reaches a player.
 */
import { type DeskSpec, reader } from '@tb/desk';
import { act, type Playbook, playbook, s, say, when } from '@tb/playbook';
import { describe, expect, it } from 'vitest';
import {
  type AccountId,
  evaluateStars,
  LEVEL_BY_ID,
  LEVELS,
  type Loadout,
  NEWSROOM,
  NEWSROOM_DESK,
  runLevel,
  starterLoadout,
  validateLoadout,
} from '../src/index.ts';
import { CRYPTO_SOLUTIONS } from './cryptoFunds.ts';

// Chapter 2 is played with a loadout: a playbook and a trade type for each bot, and the news desk.
const age = (ch = 0) => s('signal_age', { ch });
const signal = (ch = 0) => s('signal', { ch });
const buy = () => act('take', { side: 'buy', size: '100' });
const sell = () => act('take', { side: 'sell', size: '100' });
const closeAll = () => act('close', { pct: '100', mode: 'take' });
const bothWays = (ch = 0, ticks = '4') =>
  when(age(ch), '<', ticks, [when(signal(ch), '>', '20', [buy()]), when(signal(ch), '<', '-20', [sell()])]);
const one = (pb: Playbook, account: AccountId, desk: DeskSpec): Loadout => ({
  bots: [{ playbook: pb, account }],
  desk,
});

const WORD_COUNTER: DeskSpec = { readers: [reader({ id: 'r1', model: 'lexicon' })] };
const CLASSIFIER: DeskSpec = { readers: [reader({ id: 'r1', model: 'bayes' })] };
/** Words that only turn up in loud stories about nothing, and in false rumours. */
const FILLER = ['award', 'charity', 'drill', 'museum', 'coffee', 'emails', 'fun'];
const HYPE = ['!!!', 'cousin', 'insiders'];
const FILTERED: DeskSpec = {
  readers: [reader({ id: 'r1', model: 'bayes', dedupe: 80, exclude: FILLER })],
};
const TWO_SOURCES: DeskSpec = {
  readers: [
    reader({ id: 'r1', model: 'bayes', dedupe: 80, exclude: FILLER, minScore: 20 }),
    reader({ id: 'r2', model: 'lexicon', source: 'chatter', exclude: HYPE, channel: 1, minScore: 20 }),
  ],
};

const l6GoodNews = playbook('l6-good-news', 'Buy good news', 'scalper', [
  when(age(), '<', '4', [when(signal(), '>', '20', [buy()])]),
  when(age(), '>', '14', [when(s('position'), '>', '0', [closeAll()])]),
]);
const l7BothWays = playbook('l7-both-ways', 'Both ways', 'scalper', [
  bothWays(),
  when(age(), '>', '14', [when(s('position'), '!=', '0', [closeAll()])]),
]);
const l7Stop = playbook('l7-stop', 'Both ways with a stop', 'scalper', [
  when(s('upnl'), '<', '-30', [closeAll()]),
  bothWays(0, '3'),
  when(age(), '>', '14', [when(s('position'), '!=', '0', [closeAll()])]),
]);
const l8TwoChannels = playbook('l8-two-channels', 'Wire and rumours', 'scalper', [
  bothWays(0),
  bothWays(1),
  when(age(0), '>', '14', [when(age(1), '>', '30', [when(s('position'), '!=', '0', [closeAll()])])]),
]);
// L9: the Scalper says the signal and its age; the Maker listens.
const l9Caller = playbook('l9-caller', 'Trade and tell', 'scalper', [
  say(0, { s: signal() }),
  say(1, { s: age() }),
  bothWays(),
  when(age(), '>', '14', [when(s('position'), '!=', '0', [closeAll()])]),
]);
const QUOTE = { width: '1.1', skew: '60', size: '15' };
const stepAside = () => [act('cancel', { side: 'both' }), act('hold')];
const l9Dodge = playbook('l9-dodge', 'Pull quotes on news', 'maker', [
  when(s('heard', { ch: 1 }), '<', '16', [
    when(s('heard', { ch: 0 }), '>', '20', stepAside()),
    when(s('heard', { ch: 0 }), '<', '-20', stepAside()),
  ]),
  act('quote', QUOTE),
]);
const l9Guard = playbook('l9-guard', 'Close what the news will hurt', 'maker', [
  when(s('heard', { ch: 1 }), '<', '16', [
    when(s('heard', { ch: 0 }), '>', '20', [when(s('position'), '<', '0', [closeAll()]), ...stepAside()]),
    when(s('heard', { ch: 0 }), '<', '-20', [when(s('position'), '>', '0', [closeAll()]), ...stepAside()]),
  ]),
  act('quote', QUOTE),
]);
const l9 = (scalper: Playbook, maker: Playbook): Loadout => ({
  bots: [
    { playbook: scalper, account: 'margin' },
    { playbook: maker, account: 'margin' },
  ],
  desk: LEVEL_BY_ID.get('L9')!.desk!.starter,
});

// L10: the house fund, as it is entered in the News Pit: three readers, a Scalper that calls the news
// on a futures account and a Maker that listens on margin.
const HOUSE_FUND: Loadout = {
  bots: [
    { playbook: NEWSROOM.playbooks[0]!, account: 'futures' },
    { playbook: NEWSROOM.playbooks[1]!, account: 'margin' },
  ],
  desk: NEWSROOM_DESK,
};

const SOLUTIONS: Record<string, (Playbook | Loadout)[]> = {
  ...CRYPTO_SOLUTIONS,
  L1: [
    LEVEL_BY_ID.get('L1')!.starter,
    playbook('l1-sized', 'Sized with a stop', 'scalper', [
      when(s('upnl'), '<', '-15', [act('close', { pct: '100' })]),
      when(s('position'), '==', '0', [when(s('clock'), '<', '3', [act('take', { side: 'buy', size: '4' })])]),
    ]),
  ],
  L2: [
    playbook('l2-post', 'Post both sides', 'scalper', [
      when(s('position'), '<', '10', [act('post', { side: 'buy', off: '2', size: '5' })]),
      when(s('position'), '>', '-10', [act('post', { side: 'sell', off: '2', size: '5' })]),
    ]),
  ],
  L3: [
    playbook('l3-skew', 'Skewed quotes', 'maker', [act('quote', { width: '1.5', skew: '200', size: '4' })]),
  ],
  L4: [
    playbook('l4-snipe', 'Snipe, exit at the Street', 'scalper', [
      when(s('edge', { side: -1 }), '>', '1', [
        act('take', { side: 'buy', size: '30', vs: 'real', limit: '-1' }),
      ]),
      when(s('edge', { side: 1 }), '>', '1', [
        act('take', { side: 'sell', size: '30', vs: 'real', limit: '-1' }),
      ]),
      when(s('position'), '!=', '0', [act('close', { pct: '100', mode: 'street' })]),
    ]),
  ],
  L5: [
    playbook('l5-wide', 'Wide and skewed', 'maker', [act('quote', { width: '2.5', skew: '100', size: '6' })]),
    playbook('l5-safe', 'Out of reach', 'maker', [act('quote', { width: '3', skew: '100', size: '6' })]),
  ],
  L6: [one(l6GoodNews, 'cash', WORD_COUNTER)],
  L7: [one(l7BothWays, 'margin', WORD_COUNTER), one(l7Stop, 'futures', WORD_COUNTER)],
  L8: [one(LEVEL_BY_ID.get('L8')!.starter, 'margin', FILTERED), one(l8TwoChannels, 'margin', TWO_SOURCES)],
  L9: [l9(l9Caller, l9Dodge), l9(l9Caller, l9Guard)],
  L10: [HOUSE_FUND],
};

const stars = (id: string, entry: Playbook | Loadout): boolean[] => {
  const lv = LEVEL_BY_ID.get(id)!;
  expect(validateLoadout(lv, entry), id).toEqual([]);
  return evaluateStars(lv, entry, runLevel(lv, entry).metrics).map((st) => st.earned);
};

describe('campaign', () => {
  for (const lv of LEVELS) {
    it(`${lv.id} ${lv.title}: every star is earnable, and the starter does not earn them all`, () => {
      const earned = [false, false, false];
      for (const entry of SOLUTIONS[lv.id]!) {
        stars(lv.id, entry).forEach((got, k) => {
          earned[k] ||= got;
        });
      }
      expect(earned).toEqual([true, true, true]);
      expect(stars(lv.id, starterLoadout(lv)).every(Boolean)).toBe(false);
    });
  }
});

/**
 * Chapter 2's levels each tell a story with their numbers: what the starter gets wrong, and which
 * change earns which star. These pin that story.
 */
describe('chapter 2, the wire', () => {
  it('L6: a bot that buys every headline earns nothing; reading them earns every star', () => {
    expect(stars('L6', starterLoadout(LEVEL_BY_ID.get('L6')!))).toEqual([false, false, false]);
    expect(stars('L6', one(l6GoodNews, 'cash', WORD_COUNTER))).toEqual([true, true, true]);
  });

  it('L7: on cash the bot sits out a day of bad news; shorting pays, and a stop keeps every day safe', () => {
    const lv = LEVEL_BY_ID.get('L7')!;
    const cash = runLevel(lv, starterLoadout(lv)).metrics;
    expect(cash.fills).toBe(0);
    expect(stars('L7', starterLoadout(lv))).toEqual([false, false, false]);
    expect(stars('L7', one(l7BothWays, 'margin', WORD_COUNTER))).toEqual([true, false, false]);
    expect(stars('L7', one(l7Stop, 'futures', WORD_COUNTER))).toEqual([true, true, true]);
  });

  it('L8: each fix to the desk earns the next star', () => {
    const lv = LEVEL_BY_ID.get('L8')!;
    expect(stars('L8', starterLoadout(lv))).toEqual([false, false, false]);
    expect(stars('L8', one(lv.starter, 'margin', CLASSIFIER))).toEqual([true, false, false]);
    expect(stars('L8', one(lv.starter, 'margin', FILTERED))).toEqual([true, true, false]);
    expect(stars('L8', one(l8TwoChannels, 'margin', TWO_SOURCES))).toEqual([true, true, true]);
  });

  it('L9: the Maker loses until the Scalper tells it the news', () => {
    const lv = LEVEL_BY_ID.get('L9')!;
    const alone = runLevel(lv, starterLoadout(lv)).metrics;
    expect(alone.botPnlUsd[0]).toBeGreaterThan(0);
    expect(alone.botPnlUsd[1]).toBeLessThan(0);
    expect(stars('L9', starterLoadout(lv))).toEqual([false, false, false]);
    expect(stars('L9', l9(l9Caller, l9Dodge))).toEqual([true, true, false]);
    expect(stars('L9', l9(l9Caller, l9Guard))).toEqual([true, true, true]);
  });

  it('L10: the starter fund reads one source and loses its Maker; the Newsroom earns every star', () => {
    const lv = LEVEL_BY_ID.get('L10')!;
    const start = runLevel(lv, starterLoadout(lv)).metrics;
    expect(start.botPnlUsd[0]).toBeGreaterThan(0);
    expect(start.botPnlUsd[1]).toBeLessThan(0);
    const house = runLevel(lv, HOUSE_FUND).metrics;
    // The filings and the chatter each hold a move the wire reader never sees.
    expect(house.rightCalls).toBeGreaterThan(start.rightCalls);
    expect(house.wrongCalls + house.falseAlarms).toBe(0);
    expect(house.liquidations).toBe(0);
    expect(stars('L10', starterLoadout(lv))).toEqual([false, false, false]);
    expect(stars('L10', HOUSE_FUND)).toEqual([true, true, true]);
  });

  it('a bot with no line to the desk cannot read a signal', () => {
    const lv = LEVEL_BY_ID.get('L9')!;
    const peeking = playbook('l9-peek', 'Peek', 'maker', [
      when(signal(), '>', '20', [act('hold')]),
      act('quote', QUOTE),
    ]);
    expect(validateLoadout(lv, l9(l9Caller, peeking)).length).toBeGreaterThan(0);
  });
});
