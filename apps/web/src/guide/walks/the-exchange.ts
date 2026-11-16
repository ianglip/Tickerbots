/**
 * Crypto level 6: everything at once. The hints begin with the Scalper that Cascade's hints build, on
 * the level's 50×, beside the starter Maker, which quotes straight through the waves. They give the
 * Scalper more room, take its profit with Posts that only reduce a position, and have the Maker quote
 * wider and step aside while anything is being closed by force. The fund earns every star.
 */
import { starterLoadout } from '@tb/content';
import { act, playbook, s, when } from '@tb/playbook';
import { botOf, childOf, endStep, leverage, pbOf, resultStep, runStep, tk, turnAt } from '../coinkit.ts';
import { botTab } from '../deskkit.ts';
import {
  board,
  check,
  click,
  field,
  look,
  menu,
  menuOpen,
  PIT,
  part,
  pick,
  press,
  START,
  task,
  ticket,
  type,
} from '../kit.ts';
import { amount, findAct, ifAt, priority, setting, tests } from '../q.ts';
import type { Ctx, Walk } from '../types.ts';

const SCALPER = 0;
const MAKER = 1;

/**
 * The bot Cascade's hints end with, the waves named in its notes. Its tickets are n1 to n11 in the
 * order they read: the steps below point at the profit check (n8) and its Close (n9) by id.
 */
const WAVES = playbook('c6-waves', 'Trade what comes back', 'scalper', [
  when(s('position'), '==', '0', [
    when(
      s('forced', { n: 20 }),
      '<',
      '-300',
      [when(s('forced', { n: 10 }), '>', '-20', [act('take', { side: 'buy', size: '100' })])],
      { note: 'a wave of forced selling' },
    ),
    when(
      s('forced', { n: 20 }),
      '>',
      '300',
      [when(s('forced', { n: 10 }), '<', '20', [act('take', { side: 'sell', size: '100' })])],
      { note: 'a wave of forced buying' },
    ),
  ]),
  when(s('upnl'), '>', '250', [act('close', { pct: '100', mode: 'take' })], { note: 'take the profit' }),
  when(s('forced', { n: 60 }), '==', '0', [act('close')], { note: 'the waves are over' }),
]);
const PROFIT = 'n8';
const TAKEN = 'n9';

/** Early in the first wave of forced selling: the Maker has stepped aside. */
const WAVE = 282;
const FOLLOWED = '.trace-bots button[aria-pressed="true"]';
/** Two ticks after the Scalper first goes long: it buys once the first wave has stopped. */
const bought = (c: Ctx) => {
  const t = turnAt(c, SCALPER, 1);
  return t === null ? null : t + 2;
};
const WIDTH = 'width (× Street half-spread)';
const MAY = 'the order may';

const onBoard = (c: Ctx, bot: number) => c.s.screen === 'workshop' && !c.s.deskOpen && c.s.bot === bot;

/** The Posts under the Scalper's profit check, in order. */
function posts(c: Ctx): string[] {
  const pb = pbOf(c, SCALPER);
  const n = pb.nodes[PROFIT];
  if (!n || !('ch' in n)) return [];
  return n.ch.filter((id) => {
    const x = pb.nodes[id];
    return x?.kind === 'act' && x.a === 'post';
  });
}
/** A Post of the Scalper's that sells (or buys) 100% and only reduces a position. */
const reduces = (c: Ctx, id: string | undefined, side: 'buy' | 'sell') => {
  const pb = pbOf(c, SCALPER);
  return (
    !!id &&
    setting(pb, id, 'side') === side &&
    amount(pb, id, 'size') === 100 &&
    setting(pb, id, 'only') === 'reduce'
  );
};
/** The field of a Post that still needs its setting. */
function postField(c: Ctx, id: string, side: 'buy' | 'sell'): string {
  const pb = pbOf(c, SCALPER);
  if (setting(pb, id, 'side') !== side) return field('side');
  if (amount(pb, id, 'size') !== 100) return field('size');
  return field(MAY);
}

/** The Maker's check on forced closes, and what it does under it. */
const aside = (c: Ctx) => {
  const pb = pbOf(c, MAKER);
  return childOf(pb, pb.root, (n) => n.kind === 'if' && n.s.id === 'forced');
};
const asideDoes = (c: Ctx): string[] => {
  const pb = pbOf(c, MAKER);
  const n = aside(c) ? pb.nodes[aside(c)!] : undefined;
  if (!n || !('ch' in n)) return [];
  return n.ch.map((id) => {
    const x = pb.nodes[id];
    return x?.kind === 'act' ? x.a : '';
  });
};
const quote = (c: Ctx) => findAct(pbOf(c, MAKER), 'quote');

export const walk: Walk = {
  id: 'the-exchange',
  kind: 'hints',
  unit: 6,
  title: 'A fund for the waves',
  blurb:
    'Give each bot of a coin fund its leverage, take profits with orders that only reduce, and step aside in a wave.',
  minutes: 8,
  levelId: 'C6',
  start: (lv) => {
    const base = starterLoadout(lv);
    return { ...base, bots: [{ ...base.bots[SCALPER]!, playbook: WAVES }, base.bots[MAKER]!] };
  },
  covers: [
    'fund.leverage',
    'action.reduce',
    'action.post',
    'action.quote',
    'board.delete',
    'pit.bots',
    'pit.fund',
  ],
  steps: [
    look(
      'xc-fund',
      'Everything at once',
      'Two bots trade bitcoin here, each on a perpetual. The Scalper is the bot the hints of Cascade build: it trades what comes back after a wave of forced closes. The Maker quotes both sides straight through the waves, and loses money whenever one hits.',
      { where: board(SCALPER), target: '.fund-tabs' },
    ),
    task(
      'xc-room',
      'Room for the Scalper',
      'The Scalper is on 50×: a move of about 1.5% against its position closes it by force. Its rules wait for a wave to stop, and on these days that is enough. Press 20×, as on Cascade: it earns less, and has three times the room on a day that goes the other way.',
      {
        target: leverage(20),
        tag: 'Press this',
        checks: [check('Leverage: 20×', (c) => botOf(c, SCALPER)?.leverage === 20)],
        auto: [click(leverage(20))],
      },
    ),
    task(
      'xc-close',
      'Take the profit another way',
      'The Close under “Open P&L > 250bp” takes, and pays 0.03% of the trade. An order that waits in the book pays nothing when it is filled. Select that Close and press the Delete key: two Posts will take its place.',
      {
        target: tk(TAKEN),
        tag: (c) => (c.s.selected === TAKEN ? 'Press Delete' : 'Click this'),
        checks: [
          check('Delete the Close under “Open P&L > 250bp”', (c) => {
            const pb = pbOf(c, SCALPER);
            return !!pb.nodes[PROFIT] && !pb.nodes[TAKEN];
          }),
        ],
        auto: [click(tk(TAKEN)), press('Delete', { at: tk(TAKEN) })],
      },
    ),
    task(
      'xc-sell',
      'A Post that only reduces',
      'Select “Open P&L > 250bp” and click Post. Set its side to sell, its size to 100 and “the order may” to “only reduce a position”. It sells what a long holds and nothing more, so it can never leave the bot short.',
      {
        target: (c) => {
          const id = posts(c)[0];
          if (!id) return c.s.selected === PROFIT ? part('Post') : tk(PROFIT);
          return c.s.selected === id ? postField(c, id, 'sell') : tk(id);
        },
        checks: [
          check('Put a Post under “Open P&L > 250bp”', (c) => posts(c).length > 0),
          check('Its side: sell', (c) => setting(pbOf(c, SCALPER), posts(c)[0] ?? null, 'side') === 'sell'),
          check('Its size: 100', (c) => amount(pbOf(c, SCALPER), posts(c)[0] ?? null, 'size') === 100),
          check('Only reduce a position', (c) => reduces(c, posts(c)[0], 'sell')),
        ],
        auto: [
          click(tk(PROFIT)),
          click(part('Post')),
          pick(field('side'), 'sell'),
          type(field('size'), '100'),
          pick(field(MAY), 'reduce'),
        ],
      },
    ),
    task(
      'xc-buy',
      'And one for a short',
      'Select “Open P&L > 250bp” again and click Post. Leave its side on buy, and set its size to 100 and “the order may” to “only reduce a position”. It buys back what a short owes, and nothing more.',
      {
        target: (c) => {
          const id = posts(c)[1];
          if (!id) return c.s.selected === PROFIT ? part('Post') : tk(PROFIT);
          return c.s.selected === id ? postField(c, id, 'buy') : tk(id);
        },
        checks: [
          check('Put a second Post under it', (c) => posts(c).length > 1),
          check('Its size: 100', (c) => amount(pbOf(c, SCALPER), posts(c)[1] ?? null, 'size') === 100),
          check('Only reduce a position', (c) => reduces(c, posts(c)[1], 'buy')),
        ],
        auto: [
          click(tk(PROFIT)),
          click(part('Post')),
          type(field('size'), '100'),
          pick(field(MAY), 'reduce'),
        ],
      },
    ),
    look(
      'xc-reduce',
      'Each closes its own side',
      'A Post that only reduces is not placed when there is nothing for it to reduce, and the bot reads on. With a long, the sell is placed. With a short, the sell has nothing to reduce and the buy is placed. Each is cut back to the position, and taken out of the book when nothing is left.',
      { target: tk(PROFIT) },
    ),
    task(
      'xc-maker',
      'Now the Maker',
      'Press the Maker’s tab. It has a board of its own, and settings of its own.',
      {
        target: botTab(2),
        tag: 'Press this',
        checks: [check('Open the Maker’s board', (c) => onBoard(c, MAKER))],
        auto: [click(botTab(2))],
      },
    ),
    task(
      'xc-wide',
      'Quote wider',
      'Select the Quote ticket and set its width to 3. The Maker’s quotes now sit three of the Street’s half-spreads from the price, so the price has to move further before they are filled on the wrong side.',
      {
        where: board(MAKER),
        target: (c) => (c.s.selected === quote(c) ? field(WIDTH) : tk(quote(c))),
        checks: [check('Width: 3', (c) => amount(pbOf(c, MAKER), quote(c), 'width') === 3)],
        auto: [click(ticket('Quote')), type(field(WIDTH), '3')],
      },
    ),
    task(
      'xc-aside',
      'Know when a wave is on',
      'Click Start, then Forced closes. Set its ticks to 12 and its Test to “is not”, and leave its Value at 0. It passes while anything has been closed by force in the last 12 ticks.',
      {
        target: (c) => {
          const id = aside(c);
          if (!id) return c.s.selected === pbOf(c, MAKER).root ? part('Forced closes') : START;
          if (c.s.selected !== id) return tk(id);
          return ifAt(pbOf(c, MAKER), id)?.s.a?.n === 12 ? field('Test') : field('ticks');
        },
        checks: [
          check('Add a Forced closes check under Start', (c) => aside(c) !== null),
          check('ticks: 12', (c) => ifAt(pbOf(c, MAKER), aside(c))?.s.a?.n === 12),
          check('Is not 0', (c) => tests(pbOf(c, MAKER), aside(c), ['!='], 0)),
        ],
        auto: [
          click(START),
          click(part('Forced closes')),
          type(field('ticks'), '12'),
          pick(field('Test'), '!='),
        ],
      },
    ),
    task(
      'xc-step',
      'Step aside',
      'With it selected, click Close, then Cancel, then Hold. While a wave is on, the Maker closes what it holds, cancels its quotes and waits.',
      {
        target: (c) => {
          const did = asideDoes(c);
          if (did.length === 0) return c.s.selected === aside(c) ? part('Close') : tk(aside(c));
          if (did.length === 1) return part('Cancel');
          return part('Hold');
        },
        checks: [
          check('Close, under Forced closes', (c) => asideDoes(c)[0] === 'close'),
          check('Cancel, after Close', (c) => asideDoes(c)[1] === 'cancel'),
          check('Hold, after Cancel', (c) => asideDoes(c)[2] === 'hold'),
        ],
        auto: [
          click(ticket('Forced closes (12t)')),
          click(part('Close')),
          click(part('Cancel')),
          click(part('Hold')),
        ],
      },
    ),
    task(
      'xc-first',
      'Read it before you quote',
      'Quote is ticket 1 and it always acts, so the Maker never reads as far as the new rule. Right-click the Forced closes ticket and choose Move earlier.',
      {
        target: (c) => (menuOpen(c) ? 'text:Move earlier@.menu' : tk(aside(c))),
        tag: (c) => (menuOpen(c) ? null : 'Right-click this'),
        checks: [check('Forced closes is ticket 1', (c) => priority(pbOf(c, MAKER), aside(c)) === 1)],
        auto: [
          menu(ticket('Forced closes (12t)'), 'Move earlier', (c) => priority(pbOf(c, MAKER), aside(c)) > 1),
        ],
      },
    ),
    runStep('xc-run', 'Run the fund', 'Press Run session. Both bots trade the same session, as one fund.'),
    look(
      'xc-trace',
      'The Maker steps aside',
      'Paused early in the first wave of forced selling. The panels follow the Maker, whose board you ran from. Forced closes is not 0, so it closed what it held, cancelled its quotes, and holds. It quotes again once 12 ticks have passed with nothing closed by force.',
      { where: PIT, target: '.trace-pane', pit: { at: WAVE } },
    ),
    task(
      'xc-follow',
      'Follow the Scalper',
      'Paused just after the Scalper bought, once the forced selling had stopped. The panels follow one bot at a time: press Scalper, beside Decision.',
      {
        target: '.trace-bots',
        pit: { at: bought },
        checks: [check('Follow the Scalper', (c) => c.el(FOLLOWED)?.textContent === 'Scalper')],
        auto: [click('text:Scalper@.trace-bots')],
      },
    ),
    look(
      'xc-long',
      'Long, with room',
      'The Scalper is long at 20×, with about 4.5% of room before a forced close. Once its position is 2.5% up, its sell Post waits in the book just above the price, and pays nothing when it is filled.',
      { target: '.hud-bottom', pit: { at: bought } },
    ),
    endStep('xc-end', 'Set the speed to 1000× and press Play. The results open when the session ends.'),
    resultStep(
      'xc-result',
      'A fund for the waves',
      'Your fund’s report shows both bots in profit, with no forced close. On these practice days the funding rate follows the day’s script and a wave gives back about half its move. A real market makes no such promise.',
      '.res-fund',
    ),
  ],
};
