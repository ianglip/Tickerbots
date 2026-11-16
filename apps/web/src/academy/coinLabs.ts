/**
 * The Academy's sixth chapter: labs on the coin levels. Each tests a whole fund on a perpetual, so a
 * knob may turn the leverage setting or the margin mode, which no playbook holds.
 *
 * On these levels' practice days the funding rate follows the script of the day, and a wave of forced
 * closes gives back part of its move once it stops. Those are rules of the practice days, and a lab
 * that shows what funding or a rebound earned says so beside the number.
 */
import type { Loadout, MarginMode } from '@tb/content';
import { EMPTY_DESK } from '@tb/desk';
import { act, type Built, type Playbook, playbook, s, when } from '@tb/playbook';
import type { Chapter, Lesson } from './types.ts';

export const COIN_CHAPTER: Chapter = {
  n: 6,
  title: 'Coin markets',
  blurb:
    'Trade a perpetual: how far the leverage setting lets the price go, who pays funding, and when to step in after a wave of forced closes.',
};

const closeAll = (): Built => act('close', { pct: '100', mode: 'take' });
const buy = (): Built => act('take', { side: 'buy', size: '25' });
const sell = (): Built => act('take', { side: 'sell', size: '25' });

/** A knob over a list of leverage settings: its value is the place in the list. */
function stops(list: readonly number[]): Record<number, string> {
  return Object.fromEntries(list.map((x, k) => [k, `${x}×`]));
}
const pick = (list: readonly number[], at: number | undefined): number =>
  list[Math.round(at ?? 0)] ?? list.at(-1)!;

/** One bot on a perpetual, with no news desk: the coin levels have none. */
function onPerp(pb: Playbook, leverage: number, margin: MarginMode): Loadout {
  return { bots: [{ playbook: pb, account: 'perp', leverage, margin }], desk: EMPTY_DESK };
}

/** a18: the leverage settings the lab offers, up to the level's own ceiling. */
export const A18_STOPS = [1, 2, 3, 5, 10, 20] as const;

/**
 * a18: follow the price both ways, up to the full cap: long while it is well above its average of the
 * last 60 ticks, short while it is well below. A turn closes the old side before the new one is built.
 */
function bothWays(p: Record<string, number>): Loadout {
  const avg = s('ma_dist', { n: 60 });
  const pb = playbook('a18', 'Follow it both ways', 'scalper', [
    when(
      avg,
      '>',
      '30',
      [when(s('position'), '<', '0', [closeAll()]), when(s('position'), '<', '100', [buy()])],
      { note: 'above its average: be long' },
    ),
    when(
      avg,
      '<',
      '-30',
      [when(s('position'), '>', '0', [closeAll()]), when(s('position'), '>', '-100', [sell()])],
      { note: 'below its average: be short' },
    ),
  ]);
  return onPerp(pb, pick(A18_STOPS, p.lev), p.margin! >= 1 ? 'cross' : 'isolated');
}

/** a19: ticks before a payment the bot gets out, or gets in. */
export const OUT_BEFORE = 3;
export const IN_BEFORE = 5;

/**
 * a19: a long or a short at the full cap, held all session, out of the market at each funding payment,
 * or in it only for the payments. A position held on the tick of a payment pays or is paid; one that is
 * not, neither.
 */
function payments(p: Record<string, number>): Loadout {
  const short = p.side! >= 1;
  const due = s('funding_in');
  const enter = short
    ? when(s('position'), '>', '-100', [sell()], { note: 'sell short up to the full cap' })
    : when(s('position'), '<', '100', [buy()], { note: 'buy up to the full cap' });
  const out = when(s('position'), '!=', '0', [closeAll()]);
  const at = Math.round(p.at ?? 0);
  const rules: Built[] =
    at === 1
      ? [
          // Hold keeps a flat bot from reading on to the rule that builds the position again.
          when(due, '<=', String(OUT_BEFORE), [out, act('hold')], { note: 'a payment is near: be out' }),
          enter,
        ]
      : at === 2
        ? [
            when(due, '<=', String(IN_BEFORE), [enter, act('hold')], { note: 'a payment is near: be in' }),
            out,
          ]
        : [enter];
  return onPerp(playbook('a19', short ? 'Be short' : 'Be long', 'scalper', rules), 5, 'isolated');
}

/**
 * a20: the leverage settings the lab offers. It stops at 20×: on its practice days the price turns as
 * soon as a wave stops, so a higher setting would only look safe.
 */
export const A20_STOPS = [1, 2, 3, 5, 10, 20] as const;
/** a20: how far back the bot looks for a wave, in ticks. */
export const WAVE_LOOK = 30;

/**
 * a20: after a wave of forced closes, trade what comes back. A wave is forced selling (or buying) of
 * more than three normal ticks' volume in the last 30 ticks; the bot steps in against it with a quarter
 * of its cap once `calm` ticks have passed with almost nothing forced. It takes a profit at 2.5%, and
 * gets out once nothing has been forced for a minute.
 */
function rebound(p: Record<string, number>): Loadout {
  const calm = Math.round(p.calm ?? 1);
  const wave = s('forced', { n: WAVE_LOOK });
  const quiet = s('forced', { n: calm });
  const pb = playbook('a20', 'Trade what comes back', 'scalper', [
    when(s('upnl'), '>', '250', [closeAll()], { note: 'take the profit' }),
    when(s('position'), '==', '0', [
      when(
        wave,
        '<',
        '-300',
        [when(quiet, '>', '-20', [buy()], { note: 'the forced selling has stopped' })],
        {
          note: 'a wave of forced selling',
        },
      ),
      when(wave, '>', '300', [when(quiet, '<', '20', [sell()], { note: 'the forced buying has stopped' })], {
        note: 'a wave of forced buying',
      }),
    ]),
    when(s('forced', { n: 60 }), '==', '0', [when(s('position'), '!=', '0', [closeAll()])], {
      note: 'a minute with nothing forced: the rebound is over',
    }),
  ]);
  return onPerp(pb, pick(A20_STOPS, p.lev), 'isolated');
}

/** Beside every number of funding or of a rebound: what the practice days promise, and a real market does not. */
export const FUNDING_DAYS =
  'On practice days the funding rate follows the day’s script, and a real market makes no such promise.';
export const WAVE_DAYS =
  'On practice days a wave gives back about half its move once it stops, and a real market makes no such promise.';

export const COIN_LESSONS: Lesson[] = [
  {
    id: 'a18',
    chapter: 6,
    title: 'Room before a forced close',
    skill:
      'See how far the price can go against a perpetual at each leverage setting, and what the margin mode changes.',
    levelId: 'C2',
    params: [
      {
        id: 'lev',
        label: 'Leverage setting',
        unit: '',
        min: 0,
        max: A18_STOPS.length - 1,
        step: 1,
        start: A18_STOPS.length - 1,
        hint: 'The most the bot may hold for each dollar of its own $100,000. This bot always builds up to its full cap, so a higher setting is a bigger position, with less room before a forced close.',
        names: stops(A18_STOPS),
      },
      {
        id: 'margin',
        label: 'Margin',
        unit: '',
        min: 0,
        max: 1,
        step: 1,
        start: 0,
        hint: 'Isolated: only the margin set aside for the position stands behind it. Cross: the bot’s whole account does.',
        names: { 0: 'Isolated', 1: 'Cross' },
      },
    ],
    fund: bothWays,
    metrics: ['worst', 'forced', 'mean', 'best', 'winRate', 'fees'],
    predict: {
      question:
        'The lab starts at 20× on isolated margin, where a move of about 4.5% against the position closes it by force. The bot follows the price both ways. Over the 12 hidden days, how often will it be closed by force?',
      options: [
        'Never: it always trades with the move',
        'On one or two days',
        'On more than half of the days',
      ],
      answer: 2,
      why: 'On every one of these days the price moves about 6% to 7% within six ticks at least once. The bot follows a fast move, builds its position near the end of it, and the price comes back. It was closed by force on 7 of the 12 days, and its average day was −$22,700.',
    },
    tiers: [
      {
        title: 'The setting is also the room',
        paragraphs: [
          'A perpetual can be bigger than your money. The leverage setting says how much bigger: at 20× the bot may hold a position worth twenty times its $100,000, and a twentieth of the position’s value is set aside as its margin.',
          'The exchange closes the position by force when the margin behind it falls under 0.5% of its value. So the setting also says how far the price can go against a position: about 4.5% at 20×, 9.5% at 10× and 19.5% at 5×.',
          'This bot trades Ether both ways: long while the price is well above its average of the last 60 ticks, short while it is well below, always up to its full cap. The goals ask for no forced closes, an average day of at least $15,000, and a worst day no worse than −$25,000.',
        ],
      },
      {
        title: 'A bigger position, with less room',
        paragraphs: [
          'Start with the setting, on isolated margin. Each step up makes the position bigger, and every result with it. The average day goes from $4,120 at 1× to $16,800 at 5× and $22,000 at 10×. The worst day goes from −$4,000 to −$22,600 and −$44,200, nearly half the account.',
          'On every one of these days the price moves about 6% to 7% within six ticks at least once. At 10× the room is about 9.5%, and the bot is never closed by force. At 20× it is about 4.5%: the bot was closed by force on 7 of the 12 days, and its average day fell to −$22,700. Only 5× meets all three goals.',
          'Margin mode changes nothing below 20×, because no move uses the room up. At 20× cross margin had fewer days with a forced close, 4 in place of 7, and a worse average day, −$29,400. A position smaller than the full cap has the rest of the account behind it on cross, so a loss that isolated margin would have ended at the margin set aside runs on.',
        ],
      },
      {
        title: 'Room, size, and the first perpetuals',
        paragraphs: [
          'On isolated margin a long opened at leverage L is closed by force at about entry × (1 − 1 ÷ L) ÷ (1 − 0.5%), a fall of a little less than 1 ÷ L: 4.5% at 20×, 9.5% at 10×, and under 1% at 100×. On cross margin the room is about the account ÷ the position, less 0.5%. It depends on how big the position is, not on the setting.',
          'This bot sizes its position as a share of its cap, so lowering the setting made it smaller and gave it more room at the same time. A bot that holds a fixed number of coins keeps its size when the setting changes, and on isolated margin only its room changes. Either way, choose the setting from the move the position must survive: on these days, 7% in half a minute.',
          'Perpetual contracts were introduced by the exchange BitMEX in 2016, and became the most traded kind of crypto contract. A perpetual has no end date, so nothing makes its holders close. A losing position the bot does not close itself is closed by force, and the room a setting leaves says when.',
        ],
      },
    ],
    explore: 5,
    goals: [
      { metric: 'forced', op: '<=', value: 0, label: 'No forced closes' },
      { metric: 'mean', op: '>=', value: 15_000, label: 'Average day at least $15,000' },
      { metric: 'worst', op: '>=', value: -25_000, label: 'Worst day no worse than −$25,000' },
    ],
  },
  {
    id: 'a19',
    chapter: 6,
    title: 'Who pays funding',
    skill: 'See which side pays funding, and what it costs to avoid paying it by stepping out of the market.',
    levelId: 'C3',
    params: [
      {
        id: 'at',
        label: 'At each payment',
        unit: '',
        min: 0,
        max: 2,
        step: 1,
        start: 1,
        hint: `Holds through: the bot keeps its position all session. Steps out: it closes ${OUT_BEFORE} ticks before each payment and builds the position again after it. Only at payments: it builds the position ${IN_BEFORE} ticks before each payment and closes it once it is paid.`,
        names: { 0: 'Holds through', 1: 'Steps out', 2: 'Only at payments' },
      },
      {
        id: 'side',
        label: 'Side',
        unit: '',
        min: 0,
        max: 1,
        step: 1,
        start: 0,
        hint: 'Long: the bot buys the perpetual up to its full cap. Short: it sells the perpetual short up to its full cap.',
        names: { 0: 'Long', 1: 'Short' },
      },
    ],
    fund: payments,
    metrics: ['funding', 'mean', 'take', 'fees', 'weather', 'winRate'],
    predict: {
      question:
        'This bot is long $1.25 million of Solana at 5×. The funding rate is above zero all session, so a long pays at every payment, and this bot steps out 3 ticks before each one and back in after it. Against the same bot holding through every payment, over the hidden days it will…',
      options: [
        'Earn far more: it keeps the rise and pays no funding',
        'End about the same: getting out and back in costs what it saves',
        'Lose far more: it misses the rise',
      ],
      answer: 1,
      why: `Holding through, the long paid $22,400 a day of funding. Stepping out, it paid nothing, but ten exits and re-entries of $1.25 million cost about $24,600 a day in spread and fees. Its average day is −$18,600, where holding through gives −$18,800. ${FUNDING_DAYS}`,
    },
    tiers: [
      {
        title: 'The crowded side pays',
        paragraphs: [
          'A perpetual has no end date, so something has to keep its price near the coin’s. That is funding: every 60 ticks the holders pay one another. When the funding rate is above zero, every long pays every short that share of their position. Below zero, shorts pay longs.',
          `On these days nearly everyone is long Solana, and the rate is above zero all session: at the 10 payments of a day it climbs from about 0.09% to 0.24%, and ends near 0.18%. ${FUNDING_DAYS}`,
          'This bot holds $1.25 million of the perpetual on $250,000 of its own, at 5×. One knob chooses its side, the other whether it is holding when a payment is made. The goals ask for at least $15,000 of funding paid to it a day, and an average day of at least $10,000.',
        ],
      },
      {
        title: 'Held on the tick, and nothing else',
        paragraphs: [
          `Funding is paid on what is held on the tick of the payment. Holding through, the long paid $22,400 a day and the short was paid the same $22,400. The side decides which way it goes. ${FUNDING_DAYS}`,
          'Stepping out 3 ticks before each payment pays nothing and is paid nothing. For the long that saves $22,400 a day. But ten exits and re-entries of $1.25 million cost about $24,600 a day in spread and fees, and its average day stays near −$18,600. For the short it gives up the funding and keeps the losses: −$30,600 a day.',
          'Holding only for the payments is the other way round. The short is still paid $22,100 a day, with almost no time in the market. It pays the same round trips and loses $1,800 a day. Here the way to be paid is to hold the short through every payment: $14,300 a day, with a loss on 2 of the 12 days.',
        ],
      },
      {
        title: 'What keeps a perpetual near the coin',
        paragraphs: [
          'On a real exchange the funding rate is worked out from how far the perpetual’s price is from the coin’s. When the perpetual trades above the coin, the rate is above zero and longs pay, so holding a long costs more until the two prices meet. That is how funding keeps a contract with no end date close to the coin.',
          `Many exchanges pay funding every eight hours, so a rate that looks small adds up: 0.01% three times a day is about 11% of the position in a year. The rates on these practice days are far higher, so that they are felt inside one session. ${FUNDING_DAYS}`,
          'A trader who wants the funding and not the price holds the coin and sells the perpetual against it: the two cancel when the price moves, and the funding is left. That is a cash and carry trade, and Crypto level 4 is built on it.',
        ],
      },
    ],
    explore: 4,
    goals: [
      { metric: 'funding', op: '>=', value: 15_000, label: 'Paid at least $15,000 of funding a day' },
      { metric: 'mean', op: '>=', value: 10_000, label: 'Average day at least $10,000' },
    ],
  },
  {
    id: 'a20',
    chapter: 6,
    title: 'Wait for the wave to stop',
    skill:
      'Trade the move that comes back after a wave of forced closes, and learn how long to wait before stepping in.',
    levelId: 'C5',
    params: [
      {
        id: 'calm',
        label: 'Quiet ticks',
        unit: 'ticks',
        min: 1,
        max: 20,
        step: 1,
        start: 2,
        hint: 'After a wave of forced closes, the bot steps in once this many ticks have passed with almost nothing forced. Each tick is 5 seconds.',
      },
      {
        id: 'lev',
        label: 'Leverage setting',
        unit: '',
        min: 0,
        max: A20_STOPS.length - 1,
        step: 1,
        start: A20_STOPS.indexOf(10),
        hint: 'The bot buys or sells a quarter of its cap in one order: at 20× that is five times its own $100,000. A higher setting is a bigger position, with less room before a forced close.',
        names: stops(A20_STOPS),
      },
    ],
    fund: rebound,
    metrics: ['mean', 'forced', 'worst', 'best', 'winRate', 'fees'],
    predict: {
      question:
        'The start bot steps in 2 quiet ticks after a wave, at 10×. At 20× it would hold twice as much. Over the hidden days, its average day at 20× will be…',
      options: ['About twice as much', 'A little more', 'Below zero: it is closed by force'],
      answer: 2,
      why: `On these days the first wave comes in two legs, with six quiet ticks between them. After 2 quiet ticks the bot steps in, and the second leg goes against it. At 10× the room is about 9.5%, and it lives through that leg. At 20× the room is about 4.5%: it was closed by force on all 12 days, and its average day was −$9,700. ${WAVE_DAYS}`,
    },
    tiers: [
      {
        title: 'One forced close leads to the next',
        paragraphs: [
          'When traders on borrowed money are closed by force, the exchange sells their positions into the market. That selling pushes the price down and closes the next ones. A wave of forced closes moves the price fast and too far, and part of the move comes back once the forced selling stops.',
          'This bot reads Forced closes. After a wave of forced selling in the last 30 ticks it buys, and after a wave of forced buying it sells short, once the number of quiet ticks you set has passed with almost nothing forced. It takes a profit at 2.5%, and gets out after a minute with nothing forced.',
          `The goals ask for no forced closes of the bot’s own and an average day of at least $15,000. ${WAVE_DAYS}`,
        ],
      },
      {
        title: 'The pause is not the end',
        paragraphs: [
          'On every one of these days the first wave comes in two legs of about 5% each, with six quiet ticks between them. On half the days it is forced buying, and the bot sells short into it. A bot that waits 6 ticks or fewer takes the pause for the end and steps in, and the second leg goes against it.',
          'At 20× the room is about 4.5%, less than that leg: waiting 1 to 6 ticks, the bot was closed by force on all 12 days and lost $8,900 to $10,800 a day. At 10× the room is about 9.5% and the bot lives through the second leg, but it earns only $3,100 to $4,200 a day.',
          `Wait 7 ticks and the bot steps in after the second leg: $10,300 a day at 10× and $20,600 at 20×, with a profit on every day. Waiting longer gives some of the rebound away: at 20× the average day is $19,700 at 10 ticks, $15,700 at 16 and $12,300 at 20. ${WAVE_DAYS}`,
        ],
      },
      {
        title: 'The largest wave on record',
        paragraphs: [
          'On 10 and 11 October 2025 crypto markets saw the largest wave of forced closes on record: over $19 billion of positions in about a day. A forced close sells at whatever price the market offers, so a wave moves the price further than buyers and sellers would on their own. Forced closes, read as they happen, show when that selling has stopped.',
          'Waiting until they stop is the part of this bot that holds in any market: a fall can always go further while traders are still being closed. The rebound is the part that does not. On these days it comes as soon as the wave stops. On a real market the price can go on moving against the bot by more than a setting’s room before it turns.',
          `That is why this lab stops at 20×. Crypto level 5 allows 50×, where a move of about 1.5% closes a position by force. On practice days the price turns at once and 50× looks safe, which is a rule of the practice days and not of leverage. ${WAVE_DAYS}`,
        ],
      },
    ],
    explore: 5,
    goals: [
      { metric: 'forced', op: '<=', value: 0, label: 'No forced closes' },
      { metric: 'mean', op: '>=', value: 15_000, label: 'Average day at least $15,000' },
    ],
  },
];
