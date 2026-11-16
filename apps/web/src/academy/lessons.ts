/**
 * The Academy curriculum: chapters of labs, from what a position is worth to
 * telling skill from luck, and then to funds that read the news, borrow and talk.
 * The sixth, on coin markets, is in coinLabs.ts.
 * Each lesson’s bot is ready-made and its knobs change one or two of its numbers.
 * Goals were calibrated against the lab’s hidden days (LAB_FIRST onward): the start
 * setting fails, and a band of settings passes. Numbers quoted in the text are from
 * those same days.
 *
 * The labs of chapter 5 test a whole fund: a knob there may change the model on the
 * news desk or a bot’s trade type, which no playbook holds. On their practice days a
 * story starts to move the price a few ticks after it is published. That lead is a
 * rule of the practice days, and the lessons say so.
 */
import { ACCOUNT_BY_ID, type AccountId, type Loadout } from '@tb/content';
import { reader } from '@tb/desk';
import { act, type Built, chance, mem, type Playbook, playbook, s, say, when } from '@tb/playbook';
import { COIN_CHAPTER, COIN_LESSONS } from './coinLabs.ts';
import type { Chapter, Lesson } from './types.ts';

export const CHAPTERS: Chapter[] = [
  {
    n: 1,
    title: 'Foundations',
    blurb: 'What a position is worth, what trading costs, and how to survive a bad day.',
  },
  {
    n: 2,
    title: 'Making markets',
    blurb: 'Earn the spread instead of paying it, and learn what waiting in the book costs.',
  },
  {
    n: 3,
    title: 'Signals and edge',
    blurb: 'Edges are small and costs are certain. Find the trades that beat the round trip.',
  },
  {
    n: 4,
    title: 'Risk, skill and the game',
    blurb: 'Tell skill from luck, and learn when acting at random helps.',
  },
  {
    n: 5,
    title: 'News, borrowing and teamwork',
    blurb:
      'Read the news before the price moves, borrow without a forced close, and make two bots work as one fund.',
  },
  COIN_CHAPTER,
];

/** A knob value as a playbook decimal: at most 4 places, never "0.30000000000000004". */
const dec = (x: number): string => String(Math.round(x * 10_000) / 10_000);

/** A Maker quoting both sides around the real price. */
function quote(id: string, name: string, width: number, skew: number, size: number): Playbook {
  return playbook(id, name, 'maker', [act('quote', { width: dec(width), skew: dec(skew), size: dec(size) })]);
}

/** Buy once at the bell, with a stop under the entry. */
function stopped(id: string, name: string, stopBp: number, size: number): Playbook {
  return playbook(id, name, 'scalper', [
    when(s('upnl'), '<', dec(-stopBp), [act('close', { pct: '100' })], { note: 'the stop' }),
    when(s('position'), '==', '0', [
      when(s('clock'), '<', '3', [act('take', { side: 'buy', size: dec(size) })], {
        note: 'only at the bell: no buying back in',
      }),
    ]),
  ]);
}

/** Take rival quotes left at least `edge` cents on the wrong side of the real price. */
function snipes(edge: number): Built[] {
  return [
    when(s('edge', { side: -1 }), '>', dec(edge), [
      act('take', { side: 'buy', size: '30', vs: 'real', limit: dec(-edge) }),
    ]),
    when(s('edge', { side: 1 }), '>', dec(edge), [
      act('take', { side: 'sell', size: '30', vs: 'real', limit: dec(-edge) }),
    ]),
  ];
}

// ── Chapter 5: funds ────────────────────────────────────────────────────────

/** Signal A: where the news desk's one reader writes what it made of the latest item. */
const signalAge = s('signal_age', { ch: 0 });
const signal = s('signal', { ch: 0 });
const closeAll = (): Built => act('close', { pct: '100', mode: 'take' });

/** Words that only turn up in loud stories about nothing: the campaign's own filter list. */
export const FILLER = ['award', 'charity', 'drill', 'museum', 'coffee', 'emails', 'fun'];

/**
 * The news trader of the campaign's chapter 2: buy good news, sell bad news short, get out when the
 * story is old. A bot may send a quarter of its cap in one order, so a full position takes four ticks.
 */
function tradeNews(id: string, calls = false): Playbook {
  return playbook(id, 'Trade the news', 'scalper', [
    ...(calls ? [when(signalAge, '<', '1', [say(0, { s: signal }, 'tell the Maker')])] : []),
    when(signalAge, '<', '4', [
      when(signal, '>', '20', [act('take', { side: 'buy', size: '100' })], { note: 'good news' }),
      when(signal, '<', '-20', [act('take', { side: 'sell', size: '100' })], { note: 'bad news' }),
    ]),
    when(signalAge, '>', '14', [when(s('position'), '!=', '0', [closeAll()])], { note: 'the story is old' }),
  ]);
}

/** a14: one buy when the signal is exactly `wait` ticks old, held for fifteen ticks. */
function newsRace(p: Record<string, number>): Loadout {
  const model = p.model! >= 1 ? 'lexicon' : 'alert';
  const pb = playbook('a14', 'Buy the news', 'scalper', [
    when(
      signalAge,
      '==',
      dec(p.wait!),
      [when(signal, '>=', '0', [act('take', { side: 'buy', size: '25' })])],
      {
        note: 'the signal is this old: act on it',
      },
    ),
    when(signalAge, '>', dec(p.wait! + 15), [when(s('position'), '>', '0', [closeAll()])], {
      note: 'held for fifteen ticks',
    }),
  ]);
  return {
    bots: [{ playbook: pb, account: 'cash' }],
    // "Any news" always scores 0, so a score filter would silence it.
    desk: { readers: [reader({ id: 'r1', model, minScore: model === 'alert' ? 0 : 20 })] },
  };
}

/** a15: the classifier on the wire, with the two filters the knobs turn. */
function cleanDesk(p: Record<string, number>): Loadout {
  return {
    bots: [{ playbook: tradeNews('a15'), account: 'margin' }],
    desk: {
      readers: [
        reader({
          id: 'r1',
          model: 'bayes',
          dedupe: Math.round(p.repeats!),
          exclude: p.filter! >= 1 ? FILLER : [],
          minScore: 20,
        }),
      ],
    },
  };
}

const TRADE_TYPES: AccountId[] = ['cash', 'margin', 'futures'];

/**
 * a16: buy good news, sell bad news short, and hold until the next story says otherwise. The position
 * is `size` times the account's own money, or the most its trade type allows. It is built in four
 * orders, and the bot stops adding within half an order of its target so rounding never adds a fifth.
 */
function leveraged(p: Record<string, number>): Loadout {
  const account = TRADE_TYPES[Math.round(p.type!)] ?? 'futures';
  const cap = ACCOUNT_BY_ID.get(account)!.leverageX100 / 100;
  const target = Math.min(100, (100 * p.size!) / cap);
  const clip = target / 4;
  const near = dec(target - clip / 2);
  const pb = playbook('a16', 'Trade the news and hold', 'scalper', [
    when(signalAge, '<', '8', [
      when(
        signal,
        '>',
        '20',
        [when(s('position'), '<', near, [act('take', { side: 'buy', size: dec(clip) })])],
        { note: 'good news: buy up to the target' },
      ),
      when(
        signal,
        '<',
        '-20',
        [when(s('position'), '>', `-${near}`, [act('take', { side: 'sell', size: dec(clip) })])],
        { note: 'bad news: sell down to the target' },
      ),
    ]),
  ]);
  return {
    bots: [{ playbook: pb, account }],
    desk: { readers: [reader({ id: 'r1', model: 'lexicon', minScore: 20 })] },
  };
}

/** The radio channel the Scalper calls the news on (channel 1 on screen). */
const CALLS = 0;

/**
 * a17: the Scalper calls every signal on the radio. For `aside` ticks after a call the Maker pulls its
 * quotes, and with `close` it first closes the position the news is about to hurt.
 */
function teamwork(p: Record<string, number>): Loadout {
  const heard = s('heard', { ch: CALLS });
  const aside = (side: 'good' | 'bad'): Built[] => [
    ...(p.close! >= 1
      ? [
          side === 'good'
            ? when(s('position'), '<', '0', [closeAll()], { note: 'short into good news' })
            : when(s('position'), '>', '0', [closeAll()], { note: 'long into bad news' }),
        ]
      : []),
    act('cancel', { side: 'both' }),
    act('hold'),
  ];
  const maker = playbook('a17-maker', 'Quote and listen', 'maker', [
    // A call is heard one tick after it is said, so "<=" makes the knob count whole ticks spent aside.
    when(
      s('heard_age', { ch: CALLS }),
      '<=',
      dec(p.aside!),
      [
        when(heard, '>', '20', aside('good'), { note: 'good news: the price is about to rise' }),
        when(heard, '<', '-20', aside('bad'), { note: 'bad news: the price is about to fall' }),
      ],
      { note: 'the Scalper just called a story' },
    ),
    act('quote', { width: '1.1', skew: '60', size: '15' }),
  ]);
  return {
    bots: [
      { playbook: tradeNews('a17-scalper', true), account: 'margin' },
      { playbook: maker, account: 'margin' },
    ],
    desk: {
      readers: [reader({ id: 'r1', model: 'bayes', dedupe: 80, exclude: FILLER, minScore: 20 })],
    },
  };
}

export const LESSONS: Lesson[] = [
  // ── Chapter 1: Foundations ────────────────────────────────────────────────
  {
    id: 'a01',
    chapter: 1,
    title: 'Mark to market',
    skill: 'See how the size of a position turns price moves into profit and loss.',
    levelId: 'L1',
    params: [
      {
        id: 'size',
        label: 'Buy size',
        unit: '%',
        min: 1,
        max: 25,
        step: 1,
        start: 25,
        hint: 'Share of your position cap (about 1,920 SPY shares) bought at the bell and held to the close.',
      },
    ],
    bot: (p) =>
      playbook('a01', 'Buy and hold', 'scalper', [
        when(s('position'), '==', '0', [act('take', { side: 'buy', size: dec(p.size) })], {
          note: 'if flat, buy',
        }),
      ]),
    metrics: ['worst', 'best', 'sd', 'weather', 'luck', 'mean'],
    predict: {
      question:
        'This bot buys 480 SPY shares at the bell and holds them to the close. Where will most of its result come from?',
      options: ['Crossing the spread to buy', 'Fees', 'Market moves while it holds'],
      answer: 2,
      why: 'Every cent SPY moves changes the value of 480 shares by $4.80. On a day with a 1.8% headline that is thousands of dollars, while the spread and fees cost under $100. Compare Market moves with Taking and Fees.',
    },
    tiers: [
      {
        title: 'Every share rides the price',
        paragraphs: [
          'Your bot buys at the opening bell and holds to the close. From then on its profit or loss is simply the shares it holds times how far the real price moved. That is marking to market: every tick, the position is valued at the real price, whether you sell or not.',
          'On these hidden days a headline hits about 18 minutes in and moves SPY 1.8% in one tick, up on some days and down on others. At 480 shares that single tick is worth about $4,500 either way.',
          'The goals ask for a worst day you could live with and a best day still worth having. Turn the size and watch both move.',
        ],
      },
      {
        title: 'Size scales everything',
        paragraphs: [
          'Halve the size and the best day, the worst day and the day-to-day swing all halve with it. Nothing else changes, because the bot does nothing but hold: its result is size times the move.',
          'Luck share stays near 100% at every size. All of the difference between one day and the next comes from Market moves, the direction the price happened to go. This bot has no edge, and size cannot create one: its average day is positive only because more of these 12 days happened to close higher. Size only decides how loud the luck is.',
          'Each 1% of your cap is about 19 shares. On these days it adds roughly $410 to the worst day and $660 to the best. Choose the size from the worst day you can afford, not from the best day you hope for.',
        ],
      },
      {
        title: 'Volatility and the square root of time',
        paragraphs: [
          'A held position’s daily result has a standard deviation of shares × price × σ_day. Volatility adds up over time as a square root: σ_day = σ_tick × √(ticks held). At about 2 bp per 5-second tick, 480 ticks give roughly 2 × √480 ≈ 44 bp of noise before the headline adds its 180 bp.',
          'Risk desks summarise this as Value at Risk: the loss exceeded on only 1 day in 100, about 2.33 standard deviations if returns were normal. Real returns have fatter tails, so desks also track expected shortfall, the average loss on those worst days, and run stress tests like this headline.',
          'Professional position limits are set in risk, not shares: a desk gets a loss budget, and size = budget ÷ (price × stress move). A position with no edge is a pure bet on direction. On average it earns nothing and pays a little spread to get in.',
        ],
      },
    ],
    explore: 3,
    goals: [
      { metric: 'worst', op: '>=', value: -2_500, label: 'Worst day no worse than −$2,500' },
      { metric: 'best', op: '>=', value: 1_000, label: 'Best day at least $1,000' },
    ],
  },
  {
    id: 'a02',
    chapter: 1,
    title: 'What the spread costs',
    skill: 'Measure what it costs to trade, and see that the cost grows with every share you take.',
    levelId: 'L2',
    params: [
      {
        id: 'every',
        label: 'Trade every',
        unit: 'ticks',
        min: 1,
        max: 30,
        step: 1,
        start: 1,
        hint: 'The bot trades once every this many ticks of 5 seconds: it buys when flat and sells when long.',
      },
      {
        id: 'size',
        label: 'Size',
        unit: '%',
        min: 1,
        max: 20,
        step: 1,
        start: 20,
        hint: 'Shares per trade, as a share of your position cap (4,347 AAPL shares).',
      },
    ],
    bot: (p) =>
      playbook('a02', 'Churn', 'scalper', [
        when(s('phase', { n: Math.round(p.every) }), '==', '0', [
          when(s('position'), '<=', '0', [act('take', { side: 'buy', size: dec(p.size) })]),
          act('take', { side: 'sell', size: dec(p.size) }),
        ]),
        act('hold'),
      ]),
    metrics: ['take', 'fees', 'fills', 'mean', 'inventory'],
    predict: {
      question:
        'The churn bot buys or sells 869 AAPL shares about 240 times a day, always by taking. Roughly what does one trade cost it?',
      options: ['About $5', 'About $45', 'About $450'],
      answer: 1,
      why: 'A take pays the gap between the real price and the Street’s price, about 5¢ a share here, plus a 0.3¢ fee. On 869 shares that is about $45, and 240 trades a day come to about $10,800.',
    },
    tiers: [
      {
        title: 'Every take pays the Street',
        paragraphs: [
          'The Street always offers to sell a little above the real price and to buy a little below it. Taking means accepting its price, so every trade starts behind the real price by about half the spread, plus a taker fee of 0.3¢ a share.',
          'This churn bot buys, then sells, then buys again. It has no view on the price at all, so its result is almost all trading cost: about $10,800 a day at the start.',
          'The goals ask you to keep trading at least 45 times a day while spending no more than $1,000 a day on Taking. Find out what the cost depends on.',
        ],
      },
      {
        title: 'Shares times trades times the cost per share',
        paragraphs: [
          'The cost per share hardly changes: about 5¢ to cross the spread here. So a day costs shares per trade × trades a day × about 5¢. Halve the trades and the cost halves; halve the size and it halves again.',
          'Fees follow the same rule at 0.3¢ a share, roughly a sixteenth of the spread. Market moves stay small and random, because the bot is not betting on direction.',
          'Trading 45 times a day means trading at least every 5 ticks. At that pace, keeping Taking above −$1,000 allows about 400 shares a trade, roughly 9% of your cap. Trade more often and each trade must be smaller still.',
        ],
      },
      {
        title: 'Effective spread and turnover',
        paragraphs: [
          'Professionals measure this cost as the effective spread: twice the distance between the fill price and the fair price at the moment of the trade. Each take pays half of it. Add fees and you get the round trip a strategy must beat: about 10¢ a share here, or 4.5 bp of AAPL.',
          'Total cost scales with turnover. A strategy that trades 240 times a day needs an edge above 5¢ a share on every trade just to break even. That is why high-turnover ideas are judged after costs: many look good on paper and lose once the spread is paid.',
          'Large orders also move the price they trade at, roughly with the square root of their size relative to volume: the square-root impact law. The Street here offers enough shares at its price that these trades hardly move it, so the cost is close to linear. In thinner markets the last shares of a big order cost more than the first.',
        ],
      },
    ],
    explore: 4,
    goals: [
      { metric: 'fills', op: '>=', value: 45, label: 'Trade at least 45 times a day' },
      { metric: 'take', op: '>=', value: -1_000, label: 'Taking costs no more than $1,000 a day' },
    ],
  },
  {
    id: 'a03',
    chapter: 1,
    title: 'Stops and gaps',
    skill: 'Learn what a stop-loss protects you from, and what it cannot.',
    levelId: 'L1',
    params: [
      {
        id: 'stop',
        label: 'Stop distance',
        unit: 'bp',
        min: 5,
        max: 300,
        step: 5,
        start: 10,
        hint: 'The bot sells everything once its open loss reaches this many basis points of what it paid (100 bp is 1%).',
      },
    ],
    bot: (p) => stopped('a03', 'Buy with a stop', p.stop, 25),
    metrics: ['worst', 'best', 'mean', 'winRate', 'take'],
    predict: {
      question:
        'The bot buys 480 SPY shares at the bell and sells them if the open loss reaches 10 bp. What usually happens?',
      options: [
        'The stop never fires',
        'The stop fires within minutes, on ordinary noise',
        'The stop fires only on the headline',
      ],
      answer: 1,
      why: 'Buying at the Street costs about 3 bp straight away, and SPY wanders a few basis points every few seconds. A 10 bp stop is usually hit long before the headline, so the bot pays to cross the spread twice and misses whatever the day does.',
    },
    tiers: [
      {
        title: 'A stop is a promise to sell',
        paragraphs: [
          'A stop-loss sells your position once its open loss passes a line you chose in advance. It turns an unknown loss into a known one, as long as the price moves smoothly enough for the bot to act on the way down.',
          'This bot buys 25% of its cap at the bell, and only then: a clock ticket stops it buying back in after a stop-out. The knob sets how far below its entry the stop sits, in basis points.',
          'The goals ask for a worst day no worse than −$6,000 while the best day still makes $10,000. Try tight and loose stops, and watch which days change.',
        ],
      },
      {
        title: 'Noise, gaps and the floor',
        paragraphs: [
          'Tight stops are hit by noise. The bot starts about 3 bp behind because it bought at the Street price, and the real price wanders a few basis points every few seconds. A stop of 20 bp or less throws it out on every hidden day, including the day the headline would have paid $16,600.',
          'Loose stops cannot stop gaps. On one hidden day the headline knocks SPY down 1.9% in a single 5-second tick. The stop fires the moment the bot sees the new price, but that price is already nearly $10 lower. Right after a jump the Street’s spread is wide too: the bot sells about $1.75 below even the new price. That day costs about $5,350 with any stop from 10 to 45 bp.',
          'Wider than about 45 bp, the bot also sits through a slow slide on another day until that day’s headline gaps it lower, and the worst day falls to −$6,900 and beyond. A stop limits slow losses. Only the size of the position limits a gap.',
        ],
      },
      {
        title: 'Stopping times and gap risk',
        paragraphs: [
          'For a price with no drift, no rule about when to sell can change your expected profit: that is the optional stopping theorem for martingales. A stop changes the shape of the results, many small losses and a few untouched winners, and it pays the spread each time it fires. It is risk control, not an edge.',
          'How often noise reaches a stop follows from the reflection principle: a driftless random walk touches a level d below its start within time T with probability 2 × Φ(−d ÷ (σ√T)). With σ near 2 bp a tick and 7 bp of room, that is roughly three chances in four within 10 minutes, before any news.',
          'A triggered stop becomes a market order, so after a jump it fills at whatever the market offers, and liquidity is thinnest exactly then: volatility estimates leap and spreads widen. Desks treat gap risk separately, with position limits sized to a stress move, and buy options when they need a hard floor, because only an option guarantees the price.',
        ],
      },
    ],
    explore: 4,
    goals: [
      { metric: 'worst', op: '>=', value: -6_000, label: 'Worst day no worse than −$6,000' },
      { metric: 'best', op: '>=', value: 10_000, label: 'Best day at least $10,000' },
    ],
  },
  {
    id: 'a04',
    chapter: 1,
    title: 'Size from the loss you can afford',
    skill: 'Size a position from the loss you can afford, gaps included.',
    levelId: 'L1',
    params: [
      {
        id: 'size',
        label: 'Buy size',
        unit: '%',
        min: 1,
        max: 25,
        step: 1,
        start: 25,
        hint: 'Share of your position cap (about 1,920 SPY shares) bought at the bell.',
      },
      {
        id: 'stop',
        label: 'Stop distance',
        unit: 'bp',
        min: 10,
        max: 300,
        step: 5,
        start: 30,
        hint: 'The bot sells everything once its open loss reaches this many basis points of what it paid.',
      },
    ],
    bot: (p) => stopped('a04', 'Sized with a stop', p.stop, p.size),
    metrics: ['worst', 'best', 'risk', 'mean', 'sd'],
    predict: {
      question: 'If you halve the position, what happens to the risk charge?',
      options: ['It halves', 'It falls to about a quarter', 'It stays the same'],
      answer: 1,
      why: 'Each tick the risk charge is (exposure × volatility)², so it grows with the square of the size. Half the shares, a quarter of the charge, while profit and loss only halve.',
    },
    tiers: [
      {
        title: 'Start from the loss, not the trade',
        paragraphs: [
          'The last lesson found the floor: at 480 shares the gap day costs about $5,350 with any stop that lets the good days run. Here the budget is tighter. No hidden day may lose more than $2,000, and the best day must still make $3,500.',
          'You now have two dials. Size decides what every move is worth. The stop decides how far a slow move can run before you get out.',
          'Watch the Risk charge as you change the size. It is the game’s charge for carrying shares through volatility, and it does not scale the way profit does.',
        ],
      },
      {
        title: 'The gap loss per share sets the size',
        paragraphs: [
          'Work backwards from the gap. On the gap day the bot loses about $11 a share: the 1.9% drop plus the wide spread on the way out. A $2,000 budget therefore allows about 180 shares, roughly 9% of your cap, as long as the stop handles every slower day.',
          'Loosen the stop and the worst day per share grows: about $14 at 50 bp, and about $17 at 250 bp or more. By then the bot rides a slow slide and then a gap most of the way down. The size has to shrink with it, until the best day no longer reaches $3,500. The stop is what lets you carry more.',
          'The risk charge falls much faster than the size: a quarter of the shares pays about a sixteenth of the charge. On a day like this it is small next to the swings, but it is the part of your score that punishes size for its own sake.',
        ],
      },
      {
        title: 'Fixed-fractional sizing and Kelly',
        paragraphs: [
          'The professional rule is fixed-fractional sizing: shares = loss budget ÷ loss per share at the exit. The exit is usually the stop, but for a position held through news the honest exit is the stress move: the gap plus the spread you will pay to get out.',
          'Growth-optimal sizing, the Kelly criterion, puts a fraction f* = μ ÷ σ² of capital at risk for an edge μ and variance σ². With no edge, as here, Kelly says hold nothing. Traders who do have an edge usually run half Kelly or less, which keeps about three quarters of the growth for half the volatility, because μ is never known precisely.',
          'The game’s risk charge is a quadratic penalty: each tick it costs (shares × price × σ)² ÷ 200,000 dollars, with σ the per-tick volatility as a fraction. Maximising profit minus a quadratic penalty is mean-variance optimisation, and its best size is the edge divided by twice the penalty rate: proportional to your edge, and zero without one.',
        ],
      },
    ],
    explore: 4,
    goals: [
      { metric: 'worst', op: '>=', value: -2_000, label: 'Worst day no worse than −$2,000' },
      { metric: 'best', op: '>=', value: 3_500, label: 'Best day at least $3,500' },
    ],
  },
  // ── Chapter 2: Making markets ─────────────────────────────────────────────
  {
    id: 'a05',
    chapter: 2,
    title: 'Post, don’t take',
    skill: 'Rest orders for others to hit, and choose how far from the real price to wait.',
    levelId: 'L2',
    params: [
      {
        id: 'off',
        label: 'Post distance',
        unit: '¢',
        min: -2,
        max: 10,
        step: 0.5,
        start: 0,
        hint: 'How far behind the real price the bot rests its bid and offer. Negative is in front of it.',
      },
    ],
    bot: (p) => {
      const order = (side: 'buy' | 'sell') => act('post', { side, off: dec(p.off), size: '5', ttl: '2' });
      return playbook('a05', 'Post both sides', 'scalper', [
        when(s('phase', { n: 2 }), '==', '0', [when(s('position'), '<', '10', [order('buy')])], {
          note: 'even ticks: a fresh bid',
        }),
        when(s('position'), '>', '-10', [order('sell')], { note: 'odd ticks: a fresh offer' }),
        when(s('position'), '<', '10', [order('buy')]),
      ]);
    },
    metrics: ['spread', 'swept', 'fills', 'fees', 'passive', 'mean'],
    predict: {
      question:
        'The churn bot lost about $10,800 a day by taking. This bot posts small bids and offers at the real price instead. What happens?',
      options: ['It earns the spread on every fill', 'It still loses, but far less', 'It loses even more'],
      answer: 1,
      why: 'Posting reverses the cost: retail traders and Noisy Ned pay you the spread, and you collect a rebate instead of paying a fee. But an order resting at the real price is hit most often just after the price has moved through it, so pick-offs still outweigh the spread.',
    },
    tiers: [
      {
        title: 'Let the crowd come to you',
        paragraphs: [
          'A posted order waits in the book for someone else to trade with it. When a retail trader or Noisy Ned crosses it, they pay the spread to you, and you collect a rebate of 0.2¢ a share instead of paying the 0.3¢ taker fee.',
          'This bot keeps one bid and one offer of 5% of its cap in the book, each refreshed every other tick, and stops adding once it holds 10% either way. The knob sets how far behind the real price they wait. At 0 they sit on the real price; negative values put them in front of it.',
          'Watch Spread earned and Picked off. The goals ask for at least $300 of spread a day while losing no more than $450 a day to pick-offs.',
        ],
      },
      {
        title: 'Where you wait decides who trades with you',
        paragraphs: [
          'Orders trade against the book as it was a tick ago, and the real price moves in between. When the price falls through your bid, the next seller hits it at a price that is already stale, so you buy above the new real price. That is a pick-off, and an order resting right on the real price is exposed to every move.',
          'Further back, the price must move further before anyone reaches you, and those who do pay you more. Between about 4¢ and 6¢ behind, pick-offs drop under $450 a day while the spread earned stays above $300. Further still, fills dry up and the spread earned falls with them.',
          'Passive fills stay at 100% whatever you choose: a posted order never pays the taker fee. Fees turn into a small rebate, where the churn bot paid $578 a day.',
        ],
      },
      {
        title: 'Maker-taker pricing and adverse selection',
        paragraphs: [
          'Exchanges with maker-taker pricing pay resting orders a rebate and charge takers a fee, here 0.2¢ against 0.3¢. The rebate is always the smaller of the two, so no one can profit by trading with themselves. On uninformed flow, a resting order earns the half-spread plus the rebate.',
          'The catch is adverse selection. In the Glosten and Milgrom (1985) model, a dealer sets each price at the expected value of the asset given that someone chose to trade there, so the spread widens with the share of informed traders. Here the informed are not insiders: they are simply whoever trades after the real price has moved and before your order has.',
          'Desks measure this with markouts: the value of each fill against the fair price a few seconds later. The realised spread, what you keep after the markout, is what posting really earns. Picked off is the negative part of that markout, measured at the moment of the fill.',
        ],
      },
    ],
    explore: 4,
    goals: [
      { metric: 'spread', op: '>=', value: 300, label: 'Spread earned at least $300 a day' },
      { metric: 'swept', op: '>=', value: -450, label: 'Picked off for no more than $450 a day' },
    ],
  },
  {
    id: 'a06',
    chapter: 2,
    title: 'How wide to quote',
    skill: 'Find the quote width where the spread you earn most exceeds what you lose to pick-offs.',
    levelId: 'L5',
    params: [
      {
        id: 'width',
        label: 'Quote width',
        unit: '×',
        min: 0.5,
        max: 3.5,
        step: 0.1,
        start: 1,
        hint: 'How far from the real price the bot quotes, in Street half-spreads. At 1 it joins the Street.',
      },
    ],
    bot: (p) => quote('a06', 'Quotes', p.width, 100, 8),
    metrics: ['score', 'spread', 'swept', 'sniped', 'fills'],
    predict: {
      question:
        'Your Maker quotes NVDA at the Street’s own width. Does the spread it earns cover its pick-offs?',
      options: [
        'Easily: the spread is far bigger',
        'They roughly cancel out',
        'No: pick-offs are far bigger',
      ],
      answer: 1,
      why: 'At the Street’s width the bot earns about $6,800 of spread a day and loses about $7,000 to pick-offs. Every jump in the real price leaves the quote on the wrong side, and Quick Quinn or the Street sweep takes it.',
    },
    tiers: [
      {
        title: 'Width is the price of waiting',
        paragraphs: [
          'A Maker quotes a bid and an offer around the real price. The width knob sets how far away, measured in Street half-spreads, so the quotes widen and narrow with volatility on their own. At 1 you quote exactly where the Street does.',
          'Narrow quotes trade often and earn a little each time; wide quotes trade rarely and earn more each time. Every quote also waits a full tick while the real price moves, and NVDA is jumpy on this open. A stale quote is exactly what Quick Quinn hunts.',
          'The goals ask for a width that earns at least $2,700 of spread, loses no more than $2,000 to pick-offs, and scores at least $2,500 a day.',
        ],
      },
      {
        title: 'Two curves and the gap between them',
        paragraphs: [
          'Spread earned and Picked off both shrink as you widen, but not at the same speed. Close to the real price, almost every jump puts your quote on the wrong side, and at width 1 you lose to pick-offs everything the spread earns. Pick-offs fall fast as you widen, because only the larger jumps still reach you.',
          'Spread earned falls slowly at first, then quickly once retail traders rarely get to you. The widest gap between the two curves, and the best score, sits between about 1.7 and 2.2 half-spreads here. Past about 2.5 the fills dry up.',
          'Times sniped tells the same story in counts: about 120 a day at width 1 and about 24 at width 2. Each is a trade where someone already knew the price had moved.',
        ],
      },
      {
        title: 'Optimal spreads in market-making models',
        paragraphs: [
          'In the Avellaneda and Stoikov (2008) model, the chance that a quote δ from the mid is filled falls like e^(−kδ). The optimal total spread is then γσ²(T − t) + (2 ÷ γ) × ln(1 + γ ÷ k), with γ the maker’s risk aversion. The second term is the trade-off you just explored: wider quotes earn more per fill but fill exponentially less often.',
          'Glosten and Milgrom (1985) supply the other half: when some traders are informed, a quote close to the price loses to them on average, and the spread must widen until uninformed flow pays for those losses. In this pit the informed are Quick Quinn and the arbitrage sweep, and their information is simply the new real price.',
          'Quoting in half-spreads is a form of volatility scaling, because the Street’s half-spread follows its volatility estimate. Real market makers quote in units of short-term volatility too, and widen further when their fills start to turn against them.',
        ],
      },
    ],
    explore: 4,
    goals: [
      { metric: 'score', op: '>=', value: 2_500, label: 'Average score at least $2,500' },
      { metric: 'swept', op: '>=', value: -2_000, label: 'Picked off for no more than $2,000 a day' },
      { metric: 'spread', op: '>=', value: 2_700, label: 'Spread earned at least $2,700 a day' },
    ],
  },
  {
    id: 'a07',
    chapter: 2,
    title: 'Adverse selection',
    skill: 'See why the last shares of a big quote trade only when someone knows more than you.',
    levelId: 'L5',
    params: [
      {
        id: 'size',
        label: 'Quote size',
        unit: '%',
        min: 1,
        max: 25,
        step: 1,
        start: 25,
        hint: 'Shares on each side of the quote, as a share of your position cap (about 8,060 NVDA shares).',
      },
    ],
    bot: (p) => quote('a07', 'Quotes', 1.8, 100, p.size),
    metrics: ['score', 'spread', 'swept', 'worst', 'sniped'],
    predict: {
      question:
        'Most retail orders are 100 or 200 shares. When your quote shows 2,000 shares, who trades the last of them?',
      options: [
        'Retail traders, a little at a time',
        'Quick Quinn and the Street sweep',
        'Nobody: they never fill',
      ],
      answer: 1,
      why: 'Retail traders take only what they need, about 260 shares on average. The shares beyond that mostly trade when the real price has jumped through your quote. Quinn takes up to about 2,000 shares in one snipe, and the Street sweep takes all of a quote left past the Street’s price.',
    },
    tiers: [
      {
        title: 'Bigger quotes, different customers',
        paragraphs: [
          'This Maker quotes 1.8 half-spreads wide, inside the band you found last lesson. The knob sets how many shares stand on each side: 1% of your cap is about 80 NVDA shares.',
          'A bigger quote does not bring more retail traders. It only changes how much each trader can take. Watch Spread earned and Picked off as the size grows: one grows more and more slowly, the other keeps growing in a straight line.',
          'The goals ask for an average score of at least $2,500 while losing no more than $2,500 a day to pick-offs.',
        ],
      },
      {
        title: 'The marginal share',
        paragraphs: [
          'The first few hundred shares of a quote are what retail traders and Noisy Ned take, and they pay you the spread. Beyond that, extra shares fill mainly when someone wants all of them: Quick Quinn after a jump, or the Street sweep when your quote ends up past the Street’s price.',
          'So the spread earned for each 1% of size falls from about $800 for the first 1% to about $250 at 25%, while pick-offs cost about $200 for every 1% at any size. Somewhere around 7% to 12%, the next share starts to cost more than it earns.',
          'Times sniped hardly changes with size, about 33 a day. Quinn does not snipe you more often; she takes more each time. Adverse selection is about how much you lose when you lose, not only how often.',
        ],
      },
      {
        title: 'Informed flow and the winner’s curse',
        paragraphs: [
          'Kyle (1985) models an informed trader who hides among noise traders and trades in proportion to their information. The market maker answers with price impact λ, the price move per share of net order flow, equal to σ_v ÷ (2σ_u) in the one-period model: the value uncertainty against the noise volume.',
          'For a quote, size plays the role of depth. A large fill is evidence that the other side knows something, a winner’s curse: you win the whole trade exactly when it is a bad one. Market makers therefore show modest size at the best price, keep more in reserve, and shrink what they show when their fills start to lose.',
          'Score adds the spread earned, the pick-offs, market moves and fees, then takes off the risk charge, and each part grows with size at its own rate. The best size balances the first two. The risk charge grows with the square of inventory, so it bites hardest on the largest quotes.',
        ],
      },
    ],
    explore: 4,
    goals: [
      { metric: 'score', op: '>=', value: 2_500, label: 'Average score at least $2,500' },
      { metric: 'swept', op: '>=', value: -2_500, label: 'Picked off for no more than $2,500 a day' },
    ],
  },
  {
    id: 'a08',
    chapter: 2,
    title: 'Inventory and skew',
    skill: 'Lean your quotes against your inventory so it cannot keep growing.',
    levelId: 'L3',
    params: [
      {
        id: 'skew',
        label: 'Inventory skew',
        unit: '%',
        min: 0,
        max: 200,
        step: 10,
        start: 0,
        hint: 'How hard the quotes lean away from the side you hold. At 100%, a full cap shifts them a whole width.',
      },
    ],
    bot: (p) => quote('a08', 'Skewed quotes', 1.5, p.skew, 10),
    metrics: ['inventory', 'risk', 'worst', 'sd', 'score', 'weather'],
    predict: {
      question: 'With no skew, what happens to your inventory on a day when the price trends up?',
      options: ['It stays near zero', 'It builds a short position', 'It builds a long position'],
      answer: 1,
      why: 'As the price rises, buyers lift your offer more often than sellers hit your bid, so you keep selling. The inventory runs short against the trend, and the trend then costs you on every share.',
    },
    tiers: [
      {
        title: 'Inventory is the maker’s risk',
        paragraphs: [
          'A Maker earns the spread by trading with whoever comes, so it ends up holding whatever they did not want. That inventory rides every move of the real price, and it is what the risk charge taxes.',
          'On most of these hidden days MSFT drifts one way, and halfway through, volatility triples for about 7 minutes. The knob sets the skew: how far both quotes lean away from the side you already hold.',
          'The goals ask you to keep peak inventory to 1,000 shares or less, the risk charge to $50 a day or less, and the worst day above −$7,000.',
        ],
      },
      {
        title: 'Leaning against the flow',
        paragraphs: [
          'When you are long, skew lowers both quotes. The offer moves closer to the real price, so buyers take shares off you more readily, and the bid moves away, so sellers add to your pile less often. When you are short, both quotes rise.',
          'With no skew, inventory reaches about 1,650 shares on a typical day, close to 70% of your cap, and the worst day loses about $16,800. From around 70% skew it stays under 1,000 shares, the risk charge falls from $265 a day to about $40, and the day-to-day swing drops by two thirds.',
          'Skew has a price: the leaning quote sits closer to the real price, so it is picked off a little more often. Here that cost is small next to what an inventory that keeps growing costs on a trending day.',
        ],
      },
      {
        title: 'Reservation prices and inventory risk',
        paragraphs: [
          'Avellaneda and Stoikov (2008) solve the market maker’s problem with a reservation price r = s − q × γσ²(T − t). It is the mid price s, shifted against inventory q by risk aversion γ, variance σ² and the time left. Quotes are set around r instead of s, which is exactly a skew linear in inventory.',
          'The game’s skew works the same way: shift = skew × width × (position ÷ cap). Because the width is measured in Street half-spreads, the shift grows with volatility. Unlike the model, it does not depend on the time left before the close.',
          'Ho and Stoll (1981) found the same from the dealer’s side: optimal quotes move against inventory, and the spread itself widens with the risk the dealer carries. Banks also hedge inventory with related instruments, but a single-stock maker without a hedge has one tool: lean, so the flow brings the position home.',
        ],
      },
    ],
    explore: 4,
    goals: [
      { metric: 'inventory', op: '<=', value: 1_000, label: 'Peak inventory no more than 1,000 shares' },
      { metric: 'risk', op: '>=', value: -50, label: 'Risk charge no more than $50 a day' },
      { metric: 'worst', op: '>=', value: -7_000, label: 'Worst day no worse than −$7,000' },
    ],
  },
  // ── Chapter 3: Signals and edge ───────────────────────────────────────────
  {
    id: 'a09',
    chapter: 3,
    title: 'Sniping stale quotes',
    skill: 'Take only the stale quotes whose edge pays for the whole round trip.',
    levelId: 'L4',
    params: [
      {
        id: 'edge',
        label: 'Edge to snipe',
        unit: '¢',
        min: 0,
        max: 40,
        step: 1,
        start: 1,
        hint: 'How far a rival quote must sit on the wrong side of the real price before the bot takes it.',
      },
    ],
    bot: (p) =>
      playbook('a09', 'Snipe and take out', 'scalper', [
        ...snipes(p.edge),
        when(s('position'), '!=', '0', [act('close', { pct: '100', mode: 'take' })], { note: 'out at once' }),
      ]),
    metrics: ['mean', 'take', 'fees', 'fills', 'losingSnipes'],
    predict: {
      question:
        'Every snipe buys below the real price or sells above it, and the bot then gets out at once by taking. Will it make money?',
      options: [
        'Yes: every snipe starts in profit',
        'No: getting out costs more than most snipes earn',
        'Only on the jumpiest days',
      ],
      answer: 1,
      why: 'At a 1¢ threshold the average snipe captures about 13¢ a share. Getting straight out means taking from the Street, which on this jumpy open costs about 19¢ a share, plus fees. The edge is real; the exit gives it back.',
    },
    tiers: [
      {
        title: 'A snipe gains, and its exit pays the spread',
        paragraphs: [
          'Lazy Larry refreshes his quotes only every fourth tick. When the real price jumps, his old quotes are left on the wrong side of it: an offer below the real price, or a bid above it. This bot takes them the moment it sees them.',
          'The knob sets how stale a quote must be before the bot bothers, in cents through the real price. Every snipe is bought below the real price or sold above it, so Losing snipes stays near zero. But this bot gets out by taking straight away, as Quick Quinn does.',
          'The goals ask for an average day of at least $100 while still making at least 20 fills a day.',
        ],
      },
      {
        title: 'The round trip',
        paragraphs: [
          'A snipe pays three costs: the 0.3¢ fee to take it, the Street’s half-spread to take your way back out, and another 0.3¢ fee. Right after a jump the Street’s half-spread is wide, often around 20¢ on this open, because its volatility estimate has just leapt.',
          'So a 1¢ threshold catches plenty of snipes worth about 13¢ a share and pays about 19¢ to get out of each. Raise the threshold and you skip the small ones: at 20¢ the snipes you take are worth about 34¢ a share against about 23¢ to get out.',
          'Break-even is around 11¢. Above it the bot makes money on fewer, larger snipes. Far above 30¢ there are too few left to matter.',
        ],
      },
      {
        title: 'Latency arbitrage and free options',
        paragraphs: [
          'Budish, Cramton and Shim (2015) call this latency arbitrage: when public news moves the price, the first trader to reach a stale quote wins it, and its owner loses. In continuous markets that starts an arms race for speed. Their proposed remedy, frequent batch auctions, is how this game works: every bot decides once per 5-second batch, so staleness comes from rhythm, not microseconds.',
          'Copeland and Galai (1983) priced the other side: a resting quote is an option, written for free, to trade at a fixed price. A sniper exercises it when it is in the money. Its value grows with volatility and with the time the quote goes unrefreshed, which is why Larry’s every-fourth-tick rhythm makes him prey.',
          'A signal is worth trading only when its expected edge beats the full round-trip cost, the exit included. A threshold is the simplest filter: fewer trades, each with a larger expected edge. The next lesson attacks the other side of that sum, the cost of getting out.',
        ],
      },
    ],
    explore: 4,
    goals: [
      { metric: 'mean', op: '>=', value: 100, label: 'Average day at least $100' },
      { metric: 'fills', op: '>=', value: 20, label: 'At least 20 fills a day' },
    ],
  },
  {
    id: 'a10',
    chapter: 3,
    title: 'Exits decide the trade',
    skill: 'Get out of a position without handing the edge straight back.',
    levelId: 'L4',
    params: [
      {
        id: 'wait',
        label: 'Patience',
        unit: 'ticks',
        min: 0,
        max: 60,
        step: 1,
        start: 0,
        hint: 'Ticks the bot waits at the Street’s price to get out before it gives up and takes.',
      },
    ],
    bot: (p) =>
      playbook('a10', 'Snipe, exit patiently', 'scalper', [
        ...snipes(1),
        when(s('position'), '!=', '0', [
          mem('unit', 0, 'add', 1, 'count the ticks in this trade'),
          when(s('mem', { scope: 0, slot: 0 }), '>', dec(Math.round(p.wait)), [
            act('close', { pct: '100', mode: 'take' }, 'out of patience: take'),
          ]),
          act('close', { pct: '100', mode: 'street' }, 'wait at the Street’s price'),
        ]),
        mem('unit', 0, 'set', 0, 'flat: reset the count'),
      ]),
    metrics: ['mean', 'take', 'fees', 'passive', 'fills'],
    predict: {
      question:
        'Same snipes as before, but now the bot waits at the Street’s price to get out. What does waiting cost?',
      options: ['Nothing: waiting is free', 'The risk that the price moves while you hold', 'A higher fee'],
      answer: 1,
      why: 'While you wait you still hold the position, so market moves and the risk charge apply. In exchange you pay no spread to get out, collect a rebate instead of a fee, and often earn the spread on the way out.',
    },
    tiers: [
      {
        title: 'Take out, or wait to be taken',
        paragraphs: [
          'This bot snipes Lazy Larry’s stale quotes at any edge above 1¢, as at the start of the last lesson. What changes is the exit: it rests an order at the Street’s own price and waits, instead of taking straight away.',
          'The knob sets its patience: how many ticks it waits before it gives up and takes. At 0 it takes at once and loses money. Each tick of patience gives the resting exit another chance to be filled.',
          'The goals ask for an average day of at least $1,200 with fees of no more than $30 a day.',
        ],
      },
      {
        title: 'The exit is half the trade',
        paragraphs: [
          'Taking out costs about 19¢ a share on this open. A resting exit at the Street’s price is filled by retail traders and Noisy Ned, and earns a little spread instead. With 60 ticks of patience, exits earn about 4¢ a share on average, and 60% of them are passive.',
          'A swing of more than 20¢ a share on every exit turns a losing sniper into one that makes about $2,000 a day. Fees fall too, because a resting fill earns the 0.2¢ rebate instead of paying the 0.3¢ fee.',
          'The cost of waiting is the inventory you hold meanwhile. Here it is small: Market moves cost a couple of hundred dollars a day and the risk charge about $13. With bigger positions or a slower market, the balance shifts.',
        ],
      },
      {
        title: 'Implementation shortfall',
        paragraphs: [
          'Perold (1988) defined implementation shortfall: the gap between the paper result of a trading decision and what you actually got after costs. For a sniper the decision is the snipe, and the shortfall is almost all exit.',
          'Almgren and Chriss (2000) frame execution as a trade-off: trading fast pays the spread and impact, trading slowly carries timing risk, the variance of the price while you wait. The best schedule minimises expected cost plus risk aversion times that variance. Patient exits sit at the cheap, riskier end.',
          'Real execution algorithms switch between resting and taking as they go: post first, then cross the spread when the time left or the price move makes waiting too risky. Your patience knob is the simplest version of that rule, a fixed timeout.',
        ],
      },
    ],
    explore: 4,
    goals: [
      { metric: 'mean', op: '>=', value: 1_200, label: 'Average day at least $1,200' },
      { metric: 'fees', op: '>=', value: -30, label: 'Fees no more than $30 a day' },
    ],
  },
  {
    id: 'a11',
    chapter: 3,
    title: 'Momentum or mean reversion',
    skill: 'Test a price signal honestly: what it earns from the market against what it pays to trade.',
    levelId: 'L2',
    params: [
      {
        id: 'move',
        label: 'Move to act on',
        unit: 'bp',
        min: 2,
        max: 40,
        step: 1,
        start: 4,
        hint: 'How far the real price must have moved over the last minute before the bot trades.',
      },
      {
        id: 'dir',
        label: 'Direction',
        unit: '',
        min: -1,
        max: 1,
        step: 2,
        start: 1,
        hint: 'Follow rides the move (momentum); Fade bets against it (mean reversion).',
        names: { [-1]: 'Fade', 1: 'Follow' },
      },
    ],
    bot: (p) => {
      const follow = p.dir >= 0;
      const buy = when(s('position'), '<', '10', [act('take', { side: 'buy', size: '10' })]);
      const sell = when(s('position'), '>', '-10', [act('take', { side: 'sell', size: '10' })]);
      return playbook('a11', follow ? 'Momentum' : 'Mean reversion', 'scalper', [
        when(s('ret', { n: 12 }), '>', dec(p.move), [follow ? buy : sell], { note: 'the price rose' }),
        when(s('ret', { n: 12 }), '<', dec(-p.move), [follow ? sell : buy], { note: 'the price fell' }),
      ]);
    },
    metrics: ['mean', 'weather', 'take', 'fees', 'fills'],
    predict: {
      question:
        'Momentum buys after the price rises; mean reversion sells. On these hidden days, which one wins?',
      options: ['Momentum', 'Mean reversion', 'Neither: both lose to the cost of trading'],
      answer: 2,
      why: 'In a market with no memory, the last move says almost nothing about the next one. Both signals pay the same cost on every trade, and what one gains from market moves the other loses.',
    },
    tiers: [
      {
        title: 'A signal is a bet on the next move',
        paragraphs: [
          'This bot watches how far AAPL has moved over the last minute. With direction +1 it follows the move: it buys after a rise and sells after a fall, holding up to 10% of its cap either way. With −1 it fades the move instead.',
          'The other knob sets how big the move must be before the bot acts. Small values trade often; large values trade rarely. Every trade takes, so it pays the spread and the fee, as in the first chapter.',
          'The goals ask you to spend no more than $200 a day on Taking, still trade at least 3 times a day, and lose no more than $300 on an average day.',
        ],
      },
      {
        title: 'Opposite positions, the same cost',
        paragraphs: [
          'Flip the direction and look at Market moves: it changes sign, almost to the dollar. Momentum and mean reversion hold opposite positions at the same moments, so whatever one gains from the price, the other loses. Taking barely changes, because both cross the spread on the same ticks.',
          'On these 12 days, fading looks better at small moves and following looks better at large ones. That is luck, and on other days the signs can swap. What is not luck is the cost: acting on 4 bp moves, the bot trades about 33 times a day and pays about $800 for it.',
          'Between about 14 and 18 bp the bot trades a few times a day and the cost falls under $200. It still loses a little on average. That is the honest result for a simple signal here: the best you can do with it is trade it rarely.',
        ],
      },
      {
        title: 'Costs, noise and data snooping',
        paragraphs: [
          'If prices follow a martingale, the expected next move given the past is zero, and any rule based on past prices earns nothing before costs. Intraday prices come close to this. Recorded trade prices even show a false short-term reversal from the bid-ask bounce (Roll, 1984), which vanishes once you measure at the real price.',
          'Many published return patterns shrink or disappear once trading costs are paid, high-turnover ones most of all (Novy-Marx and Velikov, 2016). Time-series momentum does exist over weeks and months (Moskowitz, Ooi and Pedersen, 2012), but at those horizons the cost is paid rarely.',
          'Test enough settings on the same 12 days and some will look good by chance. That is data snooping. Harvey, Liu and Zhu (2016) argue that a new signal should clear a t-statistic of about 3 rather than 2, because so many have been tried. Judge a signal on days it was not tuned on.',
        ],
      },
    ],
    explore: 5,
    goals: [
      { metric: 'take', op: '>=', value: -200, label: 'Taking costs no more than $200 a day' },
      { metric: 'fills', op: '>=', value: 3, label: 'At least 3 fills a day' },
      { metric: 'mean', op: '>=', value: -300, label: 'Average day no worse than −$300' },
    ],
  },
  // ── Chapter 4: Risk, skill and the game ───────────────────────────────────
  {
    id: 'a12',
    chapter: 4,
    title: 'Skill or luck',
    skill: 'Tell an edge from a lucky run: where the money came from, and whether it beats the noise.',
    levelId: 'L5',
    params: [
      {
        id: 'skew',
        label: 'Inventory skew',
        unit: '%',
        min: 0,
        max: 200,
        step: 10,
        start: 0,
        hint: 'How hard the quotes lean away from the side you hold.',
      },
      {
        id: 'size',
        label: 'Quote size',
        unit: '%',
        min: 1,
        max: 25,
        step: 1,
        start: 15,
        hint: 'Shares on each side of the quote, as a share of your position cap (about 8,060 NVDA shares).',
      },
    ],
    bot: (p) => quote('a12', 'Quotes', 1.8, p.skew, p.size),
    metrics: ['sharpe', 'mean', 'weather', 'spread', 'sd', 'luck'],
    predict: {
      question: 'This Maker averages more than $10,000 a day on the hidden days. How much of that is skill?',
      options: ['Nearly all of it', 'About half', 'Only a small part'],
      answer: 2,
      why: 'About $8,000 of it is Market moves: with no skew, the inventory runs toward your cap, and on these 12 days the price happened to move its way. What the bot controls, the spread earned less the pick-offs, comes to under $3,000.',
    },
    tiers: [
      {
        title: 'Where did the money come from?',
        paragraphs: [
          'A good-looking average is not yet a good bot. Ask how much of it came from what you control, the spread you earned and the pick-offs you avoided, and how much from Market moves: inventory that happened to sit on the right side of the price.',
          'This Maker quotes 1.8 half-spreads wide on NVDA. With no skew its inventory drifts toward the cap and stays there, a directional bet of nearly a million dollars. On these 12 hidden days that bet paid.',
          'The goals ask for no more than $1,000 a day from Market moves, an average day of at least $2,000, and a Consistency of at least 0.60.',
        ],
      },
      {
        title: 'Attribution and consistency',
        paragraphs: [
          'Raise the skew and Market moves collapses toward zero while Spread earned hardly changes. You keep the part that is skill and drop the part that was a bet. The average falls, but what is left is what the bot will earn again.',
          'Consistency is the average day divided by the day-to-day swing. Times the square root of the number of days, it is a t-statistic. Over 12 days, a Consistency of 0.60 puts the average about 2.1 standard errors above zero, close to the usual bar for calling a result more than luck. The start scores 1.16, because a lucky streak can be consistent too.',
          'Luck share stays near 100% whatever you choose: from one day to the next, market moves still decide whether a day is good or bad. What skew changes is that they stop adding to the average. Size works in both directions: bigger quotes earn more but swing more, so Consistency falls.',
        ],
      },
      {
        title: 'Sharpe ratios and sample size',
        paragraphs: [
          'The Sharpe ratio is the mean return over its standard deviation, and its estimate is itself noisy: with n observations its standard error is about √((1 + SR² ÷ 2) ÷ n) (Lo, 2002). For a daily Sharpe of 0.6 over 12 days that is about 0.3, so the true value could plausibly be anywhere from 0 to 1.2.',
          'Confidence intervals shrink with the square root of the sample: four times the days halve the uncertainty. That is why the workshop measures every edit over 20 hidden days and shows a ± range, and why a strategy needs a long record before anyone believes its average.',
          'Desks separate skill from luck with attribution, splitting P&L into spread capture, inventory and fees, as the split in this lab does. A market maker is judged on spread capture net of pick-offs. A large inventory profit is treated as a risk that happened to pay, not as performance.',
        ],
      },
    ],
    explore: 5,
    goals: [
      { metric: 'weather', op: '<=', value: 1_000, label: 'Market moves add no more than $1,000 a day' },
      { metric: 'mean', op: '>=', value: 2_000, label: 'Average day at least $2,000' },
      { metric: 'sharpe', op: '>=', value: 0.6, label: 'Consistency at least 0.60' },
    ],
  },
  {
    id: 'a13',
    chapter: 4,
    title: 'When to be unpredictable',
    skill: 'Mix two quoting styles at random, and learn what a mix can and cannot do.',
    levelId: 'L5',
    params: [
      {
        id: 'wide',
        label: 'Chance of a wide quote',
        unit: '%',
        min: 0,
        max: 100,
        step: 5,
        start: 0,
        hint: 'Each tick the bot quotes 3 half-spreads wide with this chance, and 1.2 wide otherwise.',
      },
    ],
    bot: (p) =>
      playbook('a13', 'Mixed widths', 'maker', [
        chance(dec(p.wide), [act('quote', { width: '3', skew: '100', size: '8' })], 'wide and safe'),
        act('quote', { width: '1.2', skew: '100', size: '8' }, 'tight and busy'),
      ]),
    metrics: ['sniped', 'spread', 'swept', 'score', 'fills'],
    predict: {
      question:
        'Each tick the bot picks at random: a wide, safe quote or a tight, busy one. Against always quoting one width in between, the mix will…',
      options: [
        'Earn more, because Quinn cannot predict it',
        'Earn about the same or less',
        'Get sniped less for the same spread',
      ],
      answer: 1,
      why: 'Quick Quinn does not predict anything: every tick she checks whether a quote is stale. Against a rule like hers, each tick of the mix earns what that width would earn alone, so the mix lands between the two widths, never above the best one.',
    },
    tiers: [
      {
        title: 'A Chance ticket',
        paragraphs: [
          'A Chance ticket opens its branch with a set probability, using the game’s seeded randomness. Here it chooses every tick between a wide quote at 3 half-spreads and a tight one at 1.2. The knob is the chance of the wide one.',
          'The tight quote alone is sniped about 90 times a day; the wide one alone, about twice. The goals ask for a mix that is sniped no more than 55 times a day and still earns at least $2,400 of spread.',
          'Find the band of mixes that passes, then compare it with what a single width earned in the width lesson.',
        ],
      },
      {
        title: 'A mix is an average',
        paragraphs: [
          'Times sniped and Spread earned move in a straight line as you change the chance, because each tick is either a wide quote or a tight one and earns what it would earn alone. A 55% mix is sniped about 40 times a day and earns about $3,000 of spread.',
          'Now recall a single width of 1.8: about 33 snipes and $4,000 of spread. It beats every mix on both counts. Against an opponent who does not adapt, the best single choice always does at least as well as any blend of choices.',
          'Randomness earns its keep only when someone is reading you. Quinn checks every quote on every tick, so there is no pattern to hide from her. A rival who learns your rhythm, the way a sniper can learn Lazy Larry’s every-fourth-tick refresh, is a different matter.',
        ],
      },
      {
        title: 'Mixed strategies and equilibrium',
        paragraphs: [
          'A mixed strategy picks among actions at random with fixed probabilities. Against a fixed opponent your expected payoff is linear in those probabilities, so a mix can never beat the best action inside it. Mixing matters when the opponent best-responds to what you do.',
          'In matching pennies any predictable choice is exploited, and the only equilibrium is to play each side half the time. Von Neumann’s minimax theorem generalises this: in a two-player zero-sum game, a randomised strategy secures the best payoff available against an opponent who knows your probabilities but not your draws.',
          'Markets use randomness where a predictable trader gives information away. Execution algorithms vary the size and timing of the slices of a large order so that traders who look for patterns cannot spot it; this game’s Repeated lots sensor catches bots that do not. In the Pit Fight, where rivals adapt to each other, the balance lab finds equilibria that mix several strategies rather than one dominant bot.',
        ],
      },
    ],
    explore: 4,
    goals: [
      { metric: 'sniped', op: '<=', value: 55, label: 'Sniped no more than 55 times a day' },
      { metric: 'spread', op: '>=', value: 2_400, label: 'Spread earned at least $2,400 a day' },
    ],
  },
  // ── Chapter 5: News, borrowing and teamwork ───────────────────────────────
  {
    id: 'a14',
    chapter: 5,
    title: 'News is worth less with every tick',
    skill: 'See what a signal is worth once it picks a side, and how fast that worth falls to nothing.',
    levelId: 'L6',
    params: [
      {
        id: 'wait',
        label: 'Reaction time',
        unit: 'ticks',
        min: 0,
        max: 20,
        step: 1,
        start: 8,
        hint: 'The bot buys when the signal is exactly this many ticks old. 0 is the tick the signal arrives, and each tick is 5 seconds.',
      },
      {
        id: 'model',
        label: 'Reading model',
        unit: '',
        min: 0,
        max: 1,
        step: 1,
        start: 0,
        hint: 'Any news only says that a headline about Nova Robotics landed. The word counter says whether it reads as good news or bad.',
        names: { 0: 'Any news', 1: 'Word counter' },
      },
    ],
    fund: newsRace,
    metrics: ['mean', 'weather', 'take', 'rightCalls', 'fills', 'winRate'],
    predict: {
      question:
        'The start bot gets a signal for every headline about Nova Robotics, with no word on whether the news is good or bad. It buys each one and sells 15 ticks later. Over the hidden days it will…',
      options: ['Profit: news moves prices', 'About break even: good and bad news cancel out', 'Lose money'],
      answer: 2,
      why: 'Half the stories here are bad news, so buying every headline has no edge: on these 12 days it lost about $1,800 a day to Market moves. And every buy pays the spread and the fee, the headlines that move nothing included: another $2,700 a day.',
    },
    tiers: [
      {
        title: 'A signal turns news into a number',
        paragraphs: [
          'News moves prices, and a bot cannot read. Your fund’s news desk reads for it: a reader watches the news wire, hands every headline about Nova Robotics to a reading model, and writes the answer to a signal the bot can check. Above zero is good news for the price, below zero is bad.',
          'On these practice days a story starts to move the price two to four ticks after it is published, and the move needs six to ten more ticks to finish. That head start is a rule of the practice days. Real news makes no such promise.',
          'The bot buys about $250,000 of shares when the signal is as old as the first knob says, unless the signal is below zero, and sells 15 ticks later. The goals ask for an average day of at least $3,000 and a profit on at least 90% of days.',
        ],
      },
      {
        title: 'A side, and the first few ticks',
        paragraphs: [
          'The Any news model always answers 0: something happened. So the bot buys good news, bad news and the three headlines a day that move nothing, about seven buys a day. Half of the 48 stories on these days were bad news. No reaction time saves it: it loses between $3,000 and $4,600 a day whatever you choose.',
          'The word counter picks a side. It needs one tick to read and costs $1 an item, and on these days all 45 of its calls pointed the right way. The bot now buys only good news, about two trades a day in place of seven, and each one is ahead of a move.',
          'Now move the reaction time. At 0, 1 or 2 ticks the bot earns about $4,400 a day, because the price has not started to move. From the third tick on, each tick of delay costs about $800 a day. By 8 ticks nothing is left, and beyond that the bot pays about $750 a day in trading costs to buy moves that are already over. Taking costs a few hundred dollars at every delay. Market moves is what drains away.',
        ],
      },
      {
        title: 'How fast is fast enough',
        paragraphs: [
          'How long news stays worth trading has been measured. Busse and Green (2002) timed how share prices reacted to analyst segments on live television: prices began to move within seconds, good news was fully in the price within about a minute, and only viewers who traded within 15 seconds made anything after costs.',
          'Counting words is a real method too. Tetlock (2007) found that the share of pessimistic words in a daily newspaper column predicted the next day’s market move. Its weakness is the one the next levels are built on: a word list cannot read “profit warning withdrawn”. Loughran and McDonald (2011) showed that most words a general dictionary counts as negative, such as “liability” or “tax”, are not bad news in a company report.',
          'Speed is priced like anything else. A faster model, a shorter cable or a seat closer to the exchange each buy a few ticks, and each is worth what those ticks earn: here about $800 a day per tick, once the price starts to move. Past that point a slow bot does not earn less from the news. It earns nothing, and still pays to trade.',
        ],
      },
    ],
    explore: 4,
    goals: [
      { metric: 'mean', op: '>=', value: 3_000, label: 'Average day at least $3,000' },
      { metric: 'winRate', op: '>=', value: 90, label: 'A profit on at least 90% of days' },
    ],
  },
  {
    id: 'a15',
    chapter: 5,
    title: 'A false alarm costs real money',
    skill:
      'Learn that every signal is a trade, and clean a news desk until it speaks only when something happened.',
    levelId: 'L8',
    params: [
      {
        id: 'repeats',
        label: 'Repeat window',
        unit: 'ticks',
        min: 0,
        max: 120,
        step: 10,
        start: 0,
        hint: 'The reader throws away an item that says what an earlier one said less than this many ticks ago. At 0 it keeps everything.',
      },
      {
        id: 'filter',
        label: 'Word filter',
        unit: '',
        min: 0,
        max: 1,
        step: 1,
        start: 0,
        hint: `When on, the reader skips any item with one of these words: ${FILLER.join(', ')}. A skipped item is never read and costs nothing.`,
        names: { 0: 'Off', 1: 'On' },
      },
    ],
    fund: cleanDesk,
    metrics: ['falseAlarms', 'take', 'mean', 'rightCalls', 'wrongCalls', 'deskBill'],
    predict: {
      question:
        'A repeated story is an old headline published again, almost word for word. The classifier gives it the same score as the first time, so the bot trades it again. What does that second trade earn, on average?',
      options: [
        'About as much as the first',
        'About half as much',
        'Nothing, and it still pays the spread and fees',
      ],
      answer: 2,
      why: 'The price moved when the story was new. The second trade gets in after the move, waits a minute and gets out: a round trip that costs about $580 in spread and fees, with nothing to collect. At the start the news desk raises 3.3 false alarms a day, most of them repeats.',
    },
    tiers: [
      {
        title: 'Every signal is a trade',
        paragraphs: [
          'This bot does whatever its news desk says. A signal above 20 and it buys $500,000 of Helix Bio on margin. A signal below −20 and it sells the same amount short. A little over a minute later it gets out. So a signal about nothing is not harmless: it is a full-size trade with nothing to win.',
          'A signal about news that moved nothing is a false alarm. The classifier on this news desk is hard to fool: over these 12 days it called 68 stories the right way and 3 the wrong way. But it also raised 39 false alarms. Most were repeats, old stories sent out again as an “Update” or a “Recap”. The rest were loud stories about nothing.',
          'The two knobs are filters. They throw items away before the model reads them. The goals ask for no false alarms at all, and for Taking to cost no more than $4,100 a day.',
        ],
      },
      {
        title: 'What a clean desk is worth',
        paragraphs: [
          'Widen the repeat window and watch False alarms step down. On these days a repeat comes 20 to 59 ticks after its story, so a window of 60 ticks, five minutes, catches all 33 of them. A shorter window lets the late ones through.',
          'Six false alarms are left, and no window removes them. They are one loud headline about a museum exhibit that “recalls early failures and lawsuits”: strong words, and no news. The word filter skips it without reading it. With both filters set, the news desk makes the same 68 right calls and not one false alarm.',
          'Count what that bought. Taking falls from $5,700 a day to $3,900, and the average day rises by about $2,200. Each false alarm was costing about $580 in spread and fees. The news desk’s bill falls too, from $38 a day to $22, because an item a filter drops is never read. A higher minimum score would not have done this: a repeat scores as high as the story it repeats.',
        ],
      },
      {
        title: 'Precision, and news that is not new',
        paragraphs: [
          'Two numbers describe a news desk. Recall is the share of real stories it called: 71 of 72 here. Precision is the share of its signals that were about something real: 71 of 110 at the start, about 65%, and 71 of 71 with both filters on. Raising precision without losing recall always pays, because a signal about nothing pays the spread every time and earns nothing on average.',
          'Repeats fool people as well as models. Tetlock (2011) measured how closely each news story repeated earlier ones, and found that investors still trade on old stories, and that the price moves they cause partly reverse over the following days. In September 2008 a six-year-old article about the bankruptcy of United Airlines resurfaced as if it were new. The shares lost about three quarters of their value in minutes, and recovered most of it the same day.',
          'A filter is a rule you write, so it only catches what you thought of. A model that reads meaning could tell a museum exhibit from a product recall without a list, at a price: the language model costs $10 an item and answers four ticks after the item, where the classifier costs $3 and answers in two. The three stories this classifier got wrong all said “not expected to cut outlook”. Cheap filters first, and costly reading for what is left, is how real pipelines are built.',
        ],
      },
    ],
    explore: 4,
    goals: [
      { metric: 'falseAlarms', op: '<=', value: 0, label: 'No false alarms' },
      { metric: 'take', op: '>=', value: -4_100, label: 'Taking costs no more than $4,100 a day' },
    ],
  },
  {
    id: 'a16',
    chapter: 5,
    title: 'Leverage multiplies wins and losses',
    skill: 'See what a trade type allows, what borrowing multiplies, and when a position is closed by force.',
    levelId: 'L7',
    params: [
      {
        id: 'size',
        label: 'Position size',
        unit: '×',
        min: 1,
        max: 20,
        step: 1,
        start: 20,
        hint: 'How big a position the bot builds on each story, in four orders, as a multiple of its own $25,000. The trade type caps it: 1× on a cash account, 2× on margin, 20× with futures.',
      },
      {
        id: 'type',
        label: 'Trade type',
        unit: '',
        min: 0,
        max: 2,
        step: 1,
        start: 2,
        hint: 'Cash only buys with its own money and cannot sell short. Margin borrows up to 2× and pays a carrying cost. Futures go to 20× with no carrying cost, and are closed by force much sooner.',
        names: { 0: 'Cash only', 1: 'Margin', 2: 'Futures' },
      },
    ],
    fund: leveraged,
    metrics: ['worst', 'mean', 'best', 'forced', 'carry', 'winRate'],
    predict: {
      question:
        'The start setting trades futures at 20 times the account’s own $25,000. Against the same bot at 2×, what will the hidden days show?',
      options: [
        'A bigger average day and a far worse worst day',
        'A bigger average day and about the same worst day',
        'A smaller average day: big positions lose more than they win',
      ],
      answer: 0,
      why: 'Leverage multiplies every result, good and bad. The average day goes from about $1,760 at 2× to $14,100 at 20×, and the worst day from −$2,200 to −$17,300, more than two thirds of the account. At 20× the exchange also closed the position by force four times.',
    },
    tiers: [
      {
        title: 'What a trade type allows',
        paragraphs: [
          'A trade type is the account a bot trades through. It sets how big a position the bot may hold for each dollar of its own money, whether it may sell short, what holding the position costs, and when the exchange closes a losing position by force.',
          'This bot has $25,000. Its news desk reads the news wire with a word counter. It buys good news, sells bad news short, and holds until the next story says otherwise. The word counter is fooled by about one story in five here, and then the bot is on the wrong side of the move.',
          'Leverage is the size of the position against the bot’s own money. At 5× a 1% move in the price changes the account by 5%. The goals ask for an average day of at least $5,000, a worst day no worse than −$10,000, and no forced closes.',
        ],
      },
      {
        title: 'The same multiple on both sides',
        paragraphs: [
          'Start with the trade type, at a size of 1×. Cash only earns $626 a day: it cannot sell short, so it sits out every fall, and on 4 of the 12 days it does not trade at all. Margin at the same size earns $874 after a carrying cost of $13 a day, because bad news pays too. It also has a losing day that cash did not have, −$1,128: a fooled reader can now put the bot short into good news.',
          'Now the size, with futures. Every 1× adds about $860 to the average day and $1,900 to the best day, and makes the worst day about $1,100 worse. Nothing else changes: the bot makes the same calls at the same moments. Leverage does not make a trade better. It makes it bigger.',
          'Past 12× something new appears. A futures position is closed by force when the account is worth less than 3% of the position, and at 20× that is a move of about 2% the wrong way. On these days it happened four times at 20×, each time after the trade had cost roughly 40% of what the account held. The loss is then real: the bot sits out for 30 ticks and comes back with a smaller account. Margin never got there. At 2× that needs a move of nearly 30%.',
        ],
      },
      {
        title: 'Leverage, margin and ruin',
        paragraphs: [
          'With leverage L, the account’s return is L times the price’s return, less what the borrowing costs. The forced close comes when account ÷ position falls below a set level m. For a position bought at leverage L that is a fall of (1 ÷ L − m) ÷ (1 − m): about 2.1% at 20× with m = 3%, and 7.2% at 10×. Halving the leverage more than triples the room.',
          'Real accounts work the same way with gentler numbers. In the United States a share bought on margin needs half its price put down, under the Federal Reserve’s Regulation T, and brokers must see at least 25% kept behind it afterwards. Futures ask for a deposit of only a few percent of the contract. That is why a small account can hold a large futures position, and why futures brokers close losing positions fast.',
          'Average profit rises in a straight line with leverage, but the swing rises with it, and an account compounds: a 40% loss needs a 67% gain to undo. So the growth rate of an account peaks at a finite leverage and then falls, which is the result behind the Kelly criterion. In 1998 the investment firm LTCM was running at about 25 times its own money, and one bad summer was enough to end it. Size from the loss you can afford, as in the first chapter.',
        ],
      },
    ],
    explore: 5,
    goals: [
      { metric: 'mean', op: '>=', value: 5_000, label: 'Average day at least $5,000' },
      { metric: 'worst', op: '>=', value: -10_000, label: 'Worst day no worse than −$10,000' },
      { metric: 'forced', op: '<=', value: 0, label: 'No forced closes' },
    ],
  },
  {
    id: 'a17',
    chapter: 5,
    title: 'Tell your teammate',
    skill: 'Make one bot act on what another one knows, and price the time it spends out of the market.',
    levelId: 'L9',
    params: [
      {
        id: 'aside',
        label: 'Time aside',
        unit: 'ticks',
        min: 0,
        max: 60,
        step: 2,
        start: 2,
        hint: 'After it hears a call on the radio, the Maker stays out of the market for this many ticks. Then it goes back to quoting both sides.',
      },
      {
        id: 'close',
        label: 'On a call',
        unit: '',
        min: 0,
        max: 1,
        step: 1,
        start: 0,
        hint: 'What the Maker does when it hears a call. Pulls quotes: it cancels its waiting orders and holds. Also closes: first it closes the position the news is about to hurt, a short before good news or a long before bad.',
        names: { 0: 'Pulls quotes', 1: 'Also closes' },
      },
    ],
    fund: teamwork,
    metrics: ['bot2', 'bot1', 'teamDays', 'spread', 'swept', 'mean'],
    labels: { bot1: 'Scalper’s day', bot2: 'Maker’s day' },
    predict: {
      question:
        'The Maker quotes both sides all day and has no line to the news desk. At the start it steps aside for only two ticks when the Scalper calls a story. How does its average day end?',
      options: ['A small profit: the spread adds up', 'About even', 'A heavy loss: every story runs it over'],
      answer: 2,
      why: 'Two ticks are over almost before the price starts to move. The Maker is back in the market with its quotes out when the story hits, so they are picked off, and it is left holding the wrong side of the move. It earns about $3,600 of spread a day and loses about $9,700 in all.',
    },
    tiers: [
      {
        title: 'Two bots, one fund',
        paragraphs: [
          'A fund can run several bots, and they can talk. A bot says a number on a radio channel, and its teammates hear it on their next decision, one tick later. Here the Scalper reads the news desk and says every signal on channel 1. The Maker quotes both sides of Kernel Chips and cannot see the news desk at all.',
          'Left alone, the Maker is the bot from the market-making chapter on a day full of news: its quotes are still waiting when each story moves the price, and it is picked off. With nobody listening it loses on all 12 of these days, about $9,100 a day, while the Scalper beside it makes $22,000.',
          'The first knob is how long the Maker steps aside after a call. The second is what it does first. The goals ask for a Maker’s average day of at least $7,200, every bot in profit on at least 90% of days, and at least $3,000 of spread earned a day.',
        ],
      },
      {
        title: 'Long enough, and no longer',
        paragraphs: [
          'A story on these days starts to move the price four to six ticks after it is published and needs six to ten more to finish. The call reaches the Maker three ticks after publication: two for the classifier to read, one for the radio. So with the Maker also closing, 2 ticks aside is not enough: it still loses $6,400 a day. 4 ticks gets it to about even, 8 ticks to $7,100 a day, and from 10 ticks on it is out for almost all of every move, at about $7,600.',
          'Pulling quotes ends most of the pick-offs: Picked off falls from $4,000 a day to about $1,100 at 16 ticks. But the Maker still holds whatever it held when the story broke, and half the time that is the wrong side. Closing that position first is worth another $3,400 a day at 16 ticks. It costs the Scalper about $1,700: in those ticks both bots are taking the same shares from the Street, and the Scalper gets about 8% fewer. The fund still comes out about $1,650 ahead.',
          'Staying out is not free either. Every tick aside is a tick with no quotes, and the spread earned falls from $3,600 a day to $3,200 at 16 ticks, $2,500 at 30 and $1,500 at 60. Past about 30 ticks the Maker gives up more spread than it saves. Stay out for the move, then go back to work.',
        ],
      },
      {
        title: 'Quotes are options, and information has a clock',
        paragraphs: [
          'Copeland and Galai (1983) described a waiting quote as an option handed out for free: anyone who learns something first may trade at your old price, and you cannot refuse. The option is worth most in the seconds after news. A market maker’s first defence is to cancel, and real ones pull or widen their quotes around scheduled announcements for exactly this reason.',
          'The radio is the fund’s own wire, and its one-tick delay matters. The Maker hears each call three ticks after the story, at least one tick before the price moves. Give the reading to a slower model, or pass the call through a second bot, and that tick is gone. Inside real firms the same race is run in microseconds, between the machine that reads the news and the one that holds the quotes.',
          'Sharing is not always allowed. Banks keep information barriers between the people who hold private knowledge about a company and the traders who deal in its shares, and passing that knowledge across is illegal. What these bots share is public news, read quickly, which anyone may trade on. The skill is in the plumbing: who needs to know, how fast, and what they should do when they hear.',
        ],
      },
    ],
    explore: 5,
    goals: [
      { metric: 'bot2', op: '>=', value: 7_200, label: 'Maker’s average day at least $7,200' },
      { metric: 'teamDays', op: '>=', value: 90, label: 'Every bot in profit on at least 90% of days' },
      { metric: 'spread', op: '>=', value: 3_000, label: 'Spread earned at least $3,000 a day' },
    ],
  },
  // ── Chapter 6: Coin markets (coinLabs.ts) ──────────────────────────────────
  ...COIN_LESSONS,
];
