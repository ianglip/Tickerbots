/**
 * Plain-English cards for the ticket editor and the board: what each setting of a ticket means, what
 * each choice in a list does, and what a whole ticket says, with its sizes worked out in shares.
 * They are the cards a player gets by pointing at a field, a choice or a ticket.
 *
 * On a coin level (`coin`) the same cards speak of coins and price steps: a size is worked out in
 * coins, and a distance says what it comes to in dollars on that coin.
 */
import { ACTION_BY_ID, type Node, SENSOR_BY_ID, type SensorRef, type ValueUnit } from '@tb/playbook';
import { partInfo } from '../analyst/glossary.ts';
import { type Coin, marketWords, sizeWithUnit, stepsAsUsd, stepText, stepUsd } from '../ui/market.ts';
import type { TipInfo } from '../ui/Tip.tsx';
import { describe, radioName, sensorText } from './describe.ts';

/** A setting's card, and a line for each of its choices when it is a list. */
interface SettingInfo extends TipInfo {
  options?: Record<string, string>;
}

const SIDE: SettingInfo = {
  title: 'Side',
  what: 'Which way the order trades. Buy adds shares to what the bot holds, and sell takes them away.',
  why: 'Selling more than the bot holds is selling short, and only a trade type that borrows allows it.',
  options: {
    buy: 'Buy shares.',
    sell: 'Sell shares. With none to sell this is a short sale, if the bot’s trade type allows one.',
  },
};

const SIZE: SettingInfo = {
  title: 'Size',
  what: 'How much one order asks for.',
  why: 'A bigger size wins more and loses more on every move, and reaches the cap sooner.',
};

const SIZE_IN: SettingInfo = {
  title: 'Size in',
  what: 'How the size is counted.',
  options: {
    pct: 'Percent of your cap: a share of the most the bot may hold. The same ticket then fits any level.',
    shares: 'Shares: an exact number of shares, whatever the cap is.',
  },
};

const EXPIRES: SettingInfo = {
  title: 'Expires after',
  what: 'How many ticks the order waits before it removes itself. 0 means it stays until it is filled or cancelled.',
  why: 'An order left in the book goes stale when the price moves, and stale orders are picked off.',
};

const SETTINGS: Record<string, SettingInfo> = {
  'take.side': SIDE,
  'take.size': SIZE,
  'take.unit': SIZE_IN,
  'take.vs': {
    title: 'Limit measured from',
    what: 'The price the limit is counted from.',
    options: {
      street:
        'The Street price: what the Street asks when you buy, and what it bids when you sell. With a limit of 0 the order trades there at once.',
      real: 'The real price: what the stock is worth right now, between the Street’s two prices. A limit under 0 then only takes an order priced better than the stock is worth.',
    },
  },
  'take.limit': {
    title: 'Limit',
    what: 'The worst price the order accepts, in cents past the price it is measured from. 0 trades at that price, 2 pays up to 2¢ more, and -1 only trades when the price is 1¢ better.',
    why: 'A tighter limit trades less often, and pays less each time it does.',
  },
  'post.side': SIDE,
  'post.size': SIZE,
  'post.unit': SIZE_IN,
  'post.off': {
    title: 'Distance behind the real price',
    what: 'How far from the real price the order waits: a buy waits that many cents under it, and a sell that many over it.',
    why: 'Further out, an order is filled less often and earns more each time. A distance under 0 puts it in front of the real price.',
  },
  'post.ttl': EXPIRES,
  'post.only': {
    title: 'The order may',
    what: 'Whether the order may open a position or add to one, or may only make the position the bot holds smaller.',
    why: 'A bot can leave an order waiting to take its profit with no risk of opening a new position the other way.',
    options: {
      any: 'Open or add to a position: the order trades its whole size, whatever the bot holds.',
      reduce:
        'Only reduce a position: a sell only closes what the bot holds long, and a buy only what it holds short. The order is cut back to that, and is not placed when there is nothing to close.',
    },
  },
  'quote.vs': {
    title: 'Price against',
    what: 'What the two quotes are placed against.',
    options: {
      real: 'The real price: both quotes sit a set width either side of what the stock is worth.',
      rival: 'The best rival quote: each side steps just in front of the best price a rival is showing.',
    },
  },
  'quote.width': {
    title: 'Width',
    what: 'How far each quote sits from the real price, counted in Street half-spreads. At 1 you stand level with the Street, and at 2 twice as far out.',
    why: 'Wider quotes are filled less often, earn more on each fill and are harder to pick off.',
  },
  'quote.improve': {
    title: 'Step in front of rivals by',
    what: 'How many cents better than the best rival quote yours is placed.',
    why: 'The best price is first in line, so one cent in front is enough.',
  },
  'quote.floor': {
    title: 'Never closer than',
    what: 'The closest your quotes may come to the real price, in Street half-spreads, however tight a rival quotes.',
    why: 'It stops a rival from pulling you into quotes that lose money.',
  },
  'quote.skew': {
    title: 'Inventory skew',
    what: 'How hard both quotes lean away from what the bot already holds. When it is long they move down, so it sells sooner and buys later.',
    why: 'It walks the position back towards zero without paying the spread to get there.',
  },
  'quote.size': SIZE,
  'quote.unit': SIZE_IN,
  'quote.ttl': EXPIRES,
  'cancel.side': {
    title: 'Side',
    what: 'Which of the bot’s waiting orders to pull out of the book.',
    options: {
      both: 'Both sides: every order the bot has waiting.',
      buy: 'Buy: only its bids, the orders waiting to buy.',
      sell: 'Sell: only its offers, the orders waiting to sell.',
    },
  },
  'close.pct': {
    title: 'Percent of position',
    what: 'How much of what the bot holds to trade away. 100 closes all of it, and 50 closes half.',
    why: 'Leaving in two halves moves the price less than leaving all at once.',
  },
  'close.mode': {
    title: 'How',
    what: 'How the bot gets out of its position.',
    options: {
      take: 'Taking now: trade at once at the Street price, and pay the spread.',
      post: 'Posting at the real price: wait in the book at what the stock is worth, for someone to trade with you.',
      street:
        'Posting at the Street price: wait level with the Street’s own quote. It is slower, and it is paid the spread instead of paying it.',
    },
  },
};

/** What a unit of measure is, as the end of a sentence. */
const UNIT_WORDS: Record<ValueUnit, string> = {
  cents: 'in cents',
  bps: 'in basis points (bp). 100 bp is 1%',
  pct: 'in percent',
  shares: 'in shares',
  ticks: 'in ticks. A tick is 5 seconds of the session',
  count: 'as a plain number',
  usd: 'in dollars',
  x: 'as a multiple: 2 is twice as much',
};

/** The other fields of the editor, by their label. */
const FIELDS: Record<string, TipInfo> = {
  Against: {
    title: 'Against',
    what: 'What the reading is compared with: a number you type, or another reading measured the same way.',
  },
  Times: {
    title: 'Times',
    what: 'The other reading is multiplied by this before the two are compared. 1 compares them as they are, and 0.5 compares with half of it.',
  },
  Invert: {
    title: 'Invert',
    what: 'Turns the check into its opposite: it passes exactly when it would have failed.',
    why: 'It is the quickest way to try a rule the other way round.',
  },
  Note: {
    title: 'Note',
    what: 'Words for you, shown on the ticket. The bot never reads them.',
  },
  Chance: {
    title: 'Chance to open this branch',
    what: 'How often, in percent, the bot goes into the tickets under this one. The coin is tossed afresh on every tick.',
    why: 'A bot that does not always do the same thing is harder for a rival to read.',
  },
  Memory: {
    title: 'Memory',
    what: 'Whose memory the ticket writes to: this bot’s own, or one the whole fund shares.',
  },
  Slot: {
    title: 'Slot',
    what: 'Which of the eight numbers in that memory, 0 to 7. A Memory check reads the same slot back.',
  },
  Operation: {
    title: 'Operation',
    what: 'Add puts the value on top of what the slot holds. Set to replaces it.',
  },
  MemoryValue: {
    title: 'Value',
    what: 'The whole number to add to the slot, or to set it to. A negative number counts down.',
  },
  Channel: {
    title: 'Channel',
    what: 'Which of the fund’s four radio channels the bot speaks on. Teammates listening to that channel hear it one tick later.',
  },
  Say: {
    title: 'Say',
    what: 'What the bot says: a number you type, or one of its own readings as it stands on that tick.',
  },
  Number: {
    title: 'Number',
    what: 'The whole number the bot says on the radio.',
  },
};

/** The card for one of the editor's own fields, by name. */
export function fieldInfo(name: string): TipInfo | null {
  return FIELDS[name] ?? null;
}

/** What a unit of measure is on a coin level, where it differs from a stock's. */
function coinUnitWords(unit: ValueUnit, coin: NonNullable<Coin>): string | null {
  if (unit === 'cents') return `in price steps. One step is ${stepUsd(coin)} on ${coin.name}`;
  if (unit === 'shares') return `in ${coin.coin}`;
  return null;
}

/** The card for the value a check compares its reading with. */
export function valueInfo(sensor: SensorRef, coin: Coin = null): TipInfo {
  const def = SENSOR_BY_ID.get(sensor.id);
  const unit = def ? ((coin && coinUnitWords(def.unit, coin)) ?? UNIT_WORDS[def.unit]) : UNIT_WORDS.count;
  return {
    title: 'Value',
    what: `The number ${def ? def.label : 'the reading'} is compared with, ${unit}.`,
  };
}

/** A setting of a reading: which side, how far back, whose, which signal or channel. */
export function argInfo(kind: string, label: string): SettingInfo {
  if (kind === 'side') {
    return {
      title: 'Side',
      what: 'Which side of the book the reading looks at.',
      options: {
        '1': 'Bids: the orders waiting to buy.',
        '-1': 'Asks: the orders waiting to sell.',
        '0': 'Both sides together.',
      },
    };
  }
  if (kind === 'scope') {
    return {
      title: 'Whose',
      what: 'Whether the reading is this bot’s own, or one the whole fund shares.',
      options: { '0': 'This bot only.', '1': 'Every bot of the fund together.' },
    };
  }
  if (kind === 'signal') {
    return {
      title: 'Signal',
      what: 'Which of the news desk’s four signals, A to D, the reading takes. Each reader on the desk writes its score to one of them.',
    };
  }
  if (kind === 'radio') {
    return {
      title: 'Channel',
      what: 'Which of the fund’s four radio channels the reading listens to.',
    };
  }
  return {
    title: label.charAt(0).toUpperCase() + label.slice(1),
    what: 'How many ticks back the reading looks. A tick is 5 seconds of the session.',
    why: 'A short look reacts fast and jumps about. A long one is steadier, and slower to notice a change.',
  };
}

/** A number of shares, or on a coin level a number of lots said as coins: "481 shares", "2.50 BTC". */
const sizeOf = (n: number, coin: Coin = null) =>
  coin ? sizeWithUnit(coin, Math.round(n)) : `${Math.round(n).toLocaleString('en-US')} shares`;

/** A size as the player set it, worked out in shares: "25% of your cap, about 480 shares". */
function sizeWords(size: string, unit: string, cap: number | null, coin: Coin = null): string {
  if (unit === 'shares') return sizeOf(Number(size), coin);
  const n = cap === null ? '' : `, about ${sizeOf((cap * Number(size)) / 100, coin)} here`;
  return `${size}% of your cap${n}`;
}

/** A setting's card said for a coin market: coins for shares, price steps for cents, no closing bell. */
function forCoin(info: SettingInfo, coin: Coin): SettingInfo {
  if (!coin) return info;
  const say = (t: string) => marketWords(t, coin);
  return {
    ...info,
    what: say(info.what),
    ...(info.why === undefined ? {} : { why: say(info.why) }),
    ...(info.options
      ? { options: Object.fromEntries(Object.entries(info.options).map(([k, v]) => [k, say(v)])) }
      : {}),
  };
}

/** The card for one setting of an action, with what the chosen value comes to on this level. */
export function settingInfo(
  action: string,
  name: string,
  value: string,
  unit: string,
  cap: number | null,
  coin: Coin = null,
): SettingInfo | null {
  const base = SETTINGS[`${action}.${name}`];
  if (!base) return null;
  const info = forCoin(base, coin);
  if (coin && name === 'unit') {
    return {
      ...info,
      options: { ...info.options, shares: `${coin.coin}: an exact number of coins, whatever the cap is.` },
    };
  }
  // A distance on a coin is a number of price steps: say what that comes to in dollars.
  const spec = ACTION_BY_ID.get(action)?.params.find((x) => x.name === name);
  if (coin && spec?.unit === 'cents') {
    return {
      ...info,
      also: `On ${coin.name} one price step is ${stepUsd(coin)}, so ${stepText(coin, value)} is ${stepsAsUsd(coin, Number(value))}.`,
    };
  }
  if (name !== 'size') return info;
  const whole = cap === null ? '' : ` On this level the cap is about ${sizeOf(cap, coin)}.`;
  return {
    ...info,
    what:
      unit === 'shares'
        ? `How much one order asks for: ${sizeWords(value, unit, cap, coin)}. An order is cut down to what the cap still leaves room for.${whole}`
        : `How much one order asks for, as a percentage of your cap: the most ${coin ? 'coins' : 'shares'} the bot may hold.${whole} So ${value}% is about ${cap === null ? 'that share of it' : sizeOf((cap * Number(value)) / 100, coin)}.`,
  };
}

/** The card for the choice made in a list: the setting's own card, with the line for that choice. */
export function choiceInfo(info: SettingInfo | null, value: string, label: string): TipInfo | null {
  if (!info) return null;
  const line = info.options?.[value];
  return line ? { title: `${info.title}: ${label}`, what: line, why: info.why } : info;
}

const OP_WORDS: Record<string, string> = {
  '>': 'is above',
  '>=': 'is at least',
  '<': 'is below',
  '<=': 'is at most',
  '==': 'equals',
  '!=': 'is not',
};

/**
 * The card for a whole ticket on the board: what it reads or does, in a sentence, with its sizes
 * worked out in shares. `cap` is about how many shares the bot may hold on this level.
 */
export function ticketInfo(node: Node, cap: number | null, coin: Coin = null): TipInfo | null {
  const title = describe(node, coin);
  if (node.kind === 'if') {
    const part = partInfo(node.s.id, coin);
    const rhs =
      'c' in node.rhs ? title.split(/ [<>≤≥=≠] /).pop() : `${sensorText(node.rhs.s)} times ${node.rhs.k}`;
    const passes = `${sensorText(node.s)} ${OP_WORDS[node.op]} ${rhs}`;
    return {
      title,
      what: part.what,
      also: node.not
        ? `This check is inverted: it passes on every tick when it is not true that ${passes}. The tickets under it are read only then.`
        : `This check passes on every tick when ${passes}. The tickets under it are read only then.`,
      why: part.why,
    };
  }
  if (node.kind === 'act') {
    const def = ACTION_BY_ID.get(node.a);
    if (!def) return null;
    const p = (k: string) => node.p?.[k] ?? def.params.find((x) => x.name === k)?.def ?? '';
    const size = () => sizeWords(p('size'), p('unit'), cap, coin);
    const life = () => (Number(p('ttl')) > 0 ? `, and removes itself after ${p('ttl')} ticks` : '');
    // A distance: cents on a stock; on a coin, price steps and what they come to in dollars.
    const far = (n: string | number) =>
      coin ? `${stepText(coin, n)} (${stepsAsUsd(coin, Number(n))})` : `${n}¢`;
    let what = marketWords(def.help, coin);
    if (node.a === 'take') {
      const price =
        p('vs') === 'real'
          ? `only at ${far(-Number(p('limit')))} or more better than the real price`
          : Number(p('limit')) > 0
            ? `at the Street price or up to ${far(p('limit'))} worse`
            : 'at the Street price';
      what = `${p('side') === 'sell' ? 'Sells' : 'Buys'} ${size()}, at once, ${price}. Whatever cannot trade at that price is dropped.`;
    } else if (node.a === 'post') {
      const reduce =
        p('only') === 'reduce'
          ? ' It may only reduce a position: it is cut back to what the bot holds the other way, and is not placed when there is nothing to close.'
          : '';
      what = `Leaves an order to ${p('side')} ${size()} waiting in the book, ${far(p('off'))} ${p('side') === 'sell' ? 'over' : 'under'} the real price${life()}.${reduce}`;
    } else if (node.a === 'quote') {
      what =
        p('vs') === 'rival'
          ? `Keeps a bid and an offer of ${size()} each, ${far(p('improve'))} in front of the best rival quote, and never closer to the real price than ${p('floor')} Street half-spreads${life()}.`
          : `Keeps a bid and an offer of ${size()} each, ${p('width')} Street half-spreads either side of the real price${life()}.`;
    } else if (node.a === 'close') {
      const how =
        p('mode') === 'post'
          ? 'by waiting in the book at the real price'
          : p('mode') === 'street'
            ? 'by waiting in the book at the Street price'
            : 'at once, at the Street price';
      what = `Trades away ${p('pct')}% of what the bot holds, ${how}.`;
    } else if (node.a === 'cancel') {
      what =
        p('side') === 'both'
          ? 'Pulls every order the bot has waiting in the book.'
          : `Pulls the bot’s waiting orders to ${p('side')}.`;
    }
    return {
      title,
      what,
      why:
        partInfo(node.a, coin).why ??
        'An action ends the bot’s turn: it does the first one it reaches on each tick.',
    };
  }
  if (node.kind === 'chance') {
    return {
      title,
      what: `On each tick a coin is tossed: ${node.p} times in 100 the bot goes on to the tickets under this one, and the rest of the time it reads past them.`,
      why: partInfo('chance').why,
    };
  }
  if (node.kind === 'mem') {
    return {
      title,
      what:
        node.op === 'set'
          ? `Writes ${node.v} into slot ${node.slot} of the ${node.scope === 'fund' ? 'fund’s shared' : 'bot’s own'} memory, and reads on. A Memory check can read the number back on a later tick.`
          : `Adds ${node.v} to slot ${node.slot} of the ${node.scope === 'fund' ? 'fund’s shared' : 'bot’s own'} memory, and reads on. A Memory check can read the number back on a later tick.`,
      why: partInfo('memory').why,
    };
  }
  if (node.kind === 'say') {
    const what = 'c' in node.v ? `the number ${node.v.c}` : `its ${sensorText(node.v.s)} reading`;
    return {
      title,
      what: `Says ${what} on radio channel ${radioName(node.chan)}, and reads on. Teammates hear it one tick later.`,
      why: partInfo('say').why,
    };
  }
  return null;
}
