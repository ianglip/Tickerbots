/**
 * Level 7: a trade type that can sell short and borrow. The bot learns to sell bad news short and to
 * buy it back, first on margin and then on futures, where a guard gets it out before a forced close.
 * It ends with the first star: the other two ask for a better desk and a steadier hand.
 */
import { PLAY, speed, tradeType } from '../deskkit.ts';
import {
  board,
  check,
  click,
  field,
  look,
  nav,
  PIT,
  part,
  pick,
  RESULTS,
  RUN,
  START,
  TO_BELL,
  task,
  ticket,
  type,
  until,
} from '../kit.ts';
import { amount, findIf, isChild, priority, setting, tests, tickets, value } from '../q.ts';
import type { Ctx, Walk } from '../types.ts';

const BELOW = ['<', '<='];
const account = (c: Ctx) => c.fund.bots[0]?.account;
const ran = (c: Ctx) => c.s.run?.levelId === 'L7' && c.s.screen === 'arena';
const results = (c: Ctx) => c.el('.results') !== null;
/** A ticket on the board, by its id. */
const byId = (id: string) => `.playbook .tree-canvas .ticket[data-id="${id}"]`;

/** The check that asks whether the news has only just landed. */
const fresh = (c: Ctx) => findIf(c.pb, 'signal_age', (n) => BELOW.includes(n.op));
/**
 * The check for bad news: the News signal check that is not the starter's "above 20". A check fresh
 * from the parts list reads "above 0", so it counts from the moment it lands.
 */
const bad = (c: Ctx) => findIf(c.pb, 'signal', (n) => BELOW.includes(n.op) || n.op === '!=' || value(n) <= 0);
/** The action of a kind that hangs directly under a ticket. */
const actUnder = (c: Ctx, parent: string | null, action: string) =>
  tickets(c.pb).find(([id, n]) => n.kind === 'act' && n.a === action && isChild(c.pb, parent, id))?.[0] ??
  null;
/** The Take that hangs under the bad-news check. */
const short = (c: Ctx) => actUnder(c, bad(c), 'take');
/** The way out: the check on the position. */
const exit = (c: Ctx) => findIf(c.pb, 'position');
/** The guard: a check on the room left before a forced close, and the Close under it. */
const room = (c: Ctx) => findIf(c.pb, 'liq_dist');
const bail = (c: Ctx) => actUnder(c, room(c), 'close');

export const walk: Walk = {
  id: 'short-it',
  kind: 'hints',
  unit: 5,
  title: 'Short it',
  blurb: 'Choose a trade type that can sell short and borrow, and trade bad news as well as good.',
  minutes: 7,
  levelId: 'L7',
  covers: ['fund.account', 'ticket.test', 'action.take', 'analyst', 'pit.results', 'pit.fund'],
  steps: [
    look(
      'si-type',
      'Every bot has a trade type',
      'Bad news is half the news, and this bot can only buy. The reason is its trade type, the account it trades through. Cash only buys with its own $25,000 and cannot sell what it does not own. The line beside the buttons says what the chosen type allows.',
      'Bad news is half the news, and this bot can only buy. | Its trade type is the reason.',
      { where: board(), target: '.trade-type' },
    ),
    task(
      'si-margin',
      'Borrow, and sell short',
      'Press Margin. A margin account borrows: it can hold up to twice its own money, and it can sell short, which means selling shares it does not own and buying them back later. A short earns when the price falls. Point at a button to read its rules.',
      'Press margin. Now it can borrow, and it can sell short. | A short earns when the price falls.',
      {
        target: tradeType('Margin'),
        tag: 'Press this',
        checks: [check('Trade type: Margin', (c) => account(c) === 'margin')],
        auto: [click(tradeType('Margin'))],
      },
    ),
    task(
      'si-bad',
      'A rule for bad news',
      'Select the ticket “Signal age (A) < 4 ticks” and click News signal in the parts list. Then set the new ticket’s Test to “is below” and its Value to -20. It passes when the desk calls the news bad.',
      'Now a rule for bad news. A News signal check, under the first ticket. | Is below, minus twenty.',
      {
        target: (c) => {
          const id = bad(c);
          if (!id) return c.s.selected === fresh(c) ? part('News signal') : ticket('Signal age (A) <');
          if (c.s.selected !== id) return byId(id);
          return tests(c.pb, id, BELOW) ? field('Value') : field('Test');
        },
        checks: [
          check('Add a second News signal check under “Signal age”', (c) => isChild(c.pb, fresh(c), bad(c))),
          check('Test: is below', (c) => tests(c.pb, bad(c), BELOW)),
          check('Value: -20', (c) => tests(c.pb, bad(c), BELOW, -20)),
        ],
        auto: [
          click(ticket('Signal age (A) <')),
          click(part('News signal')),
          pick(field('Test'), '<'),
          type(field('Value'), '-20'),
        ],
      },
    ),
    task(
      'si-sell',
      'Sell it short',
      'With the new check selected, click Take in the parts list. Then set the Take ticket’s side to sell and its size to 100, the same size as the buy. On bad news the bot now sells shares it does not own.',
      'Under it, a Take. Side, sell. Size, one hundred. | On bad news, it now sells short.',
      {
        target: (c) => {
          const id = short(c);
          if (!id) return c.s.selected === bad(c) ? part('Take') : ticket('News signal (A) < -20');
          if (c.s.selected !== id) return byId(id);
          return setting(c.pb, id, 'side') === 'sell' ? field('size') : field('side');
        },
        checks: [
          check('Put a Take under the bad-news check', (c) => short(c) !== null),
          check('Its side: sell', (c) => setting(c.pb, short(c), 'side') === 'sell'),
          check('Its size: 100', (c) => amount(c.pb, short(c), 'size') === 100),
        ],
        auto: [
          click(ticket('News signal (A) < -20')),
          click(part('Take')),
          pick(field('side'), 'sell'),
          type(field('size'), '100'),
        ],
      },
    ),
    task(
      'si-exit',
      'A way out, both ways',
      'The exit rule only closes a long position: “Position > 0%”. A short is a position below zero. Select that ticket and change its Test to “is not”, so the bot closes whatever it holds once the story is old.',
      'The way out only handles a long. A short is a position below zero. | Change the test to, is not.',
      {
        target: (c) => (c.s.selected === exit(c) ? field('Test') : ticket('Position')),
        checks: [check('Position is not 0', (c) => tests(c.pb, exit(c), ['!='], 0))],
        auto: [click(ticket('Position')), pick(field('Test'), '!=')],
      },
    ),
    task(
      'si-run',
      'Run it on margin',
      'Press Run session, and watch what the bot does with a bad story now.',
      'Run it. Watch what it does with bad news now.',
      {
        target: RUN,
        tag: 'Press this',
        checks: [check('Run the session', ran)],
        auto: [click(RUN), until('.pit')],
      },
    ),
    look(
      'si-hud',
      'Short, on borrowed shares',
      'Paused a few ticks after a bad story. The bar under the lanes shows the position left of the middle: the bot is short, and it earns as the price falls. Beside it, Leverage is the size of the position against the account’s own money.',
      'Paused, just after bad news. The bot is short, and the price is falling. | Leverage is your position, against your own money.',
      {
        where: PIT,
        target: '.hud-bottom',
        pit: { at: 176 },
      },
    ),
    task(
      'si-end',
      'Play to the closing bell',
      'Set the speed to 1000× and press Play. The results open when the session ends.',
      'Play it out to the closing bell.',
      {
        ...TO_BELL,
        target: (c) => (c.s.speed === 1000 ? PLAY : speed(1000)),
        checks: [check('Let the session finish', results)],
        auto: [
          click(speed(1000), (c) => c.s.speed !== 1000),
          click(PLAY, (c) => !c.s.playing),
          until('.results'),
        ],
      },
    ),
    look(
      'si-borrow',
      'What borrowing cost',
      '“Where your P&L came from” has a new line, Borrowing: the carrying cost of the shares the bot borrowed to sell, charged on every tick it held them. It is a few dollars here, because the bot holds each short for about a minute.',
      'A new line. Borrowing. The fee for shares you borrowed, on every tick you held them. | A few dollars, here.',
      { target: '.res-bridge', pit: RESULTS },
    ),
    task(
      'si-back',
      'Back to the board',
      'Press Edit playbook. There is a bigger trade type to try.',
      'Back to the board. There is a bigger account to try.',
      {
        target: (c) => (results(c) ? 'text:Edit playbook@.res-actions' : nav('workshop')),
        tag: 'Press this',
        pit: RESULTS,
        checks: [check('Open the workshop', (c) => c.s.screen === 'workshop')],
        auto: [
          click('text:Edit playbook@.res-actions', results),
          click(nav('workshop'), (c) => c.s.screen !== 'workshop'),
        ],
      },
    ),
    task(
      'si-futures',
      'Twenty times your money',
      'Press Futures. A futures account holds up to 20 times its own money, long or short, and pays nothing to hold. The price for that: when a trade goes about 2% against a full position, the exchange closes it by force, and the bot sits out for 30 ticks.',
      'Now futures. Twenty times your money, either way. | And a forced close, if a trade goes two percent against you.',
      {
        where: board(),
        target: tradeType('Futures'),
        tag: 'Press this',
        checks: [check('Trade type: Futures', (c) => account(c) === 'futures')],
        auto: [click(tradeType('Futures'))],
      },
    ),
    look(
      'si-analyst',
      'The analyst counts forced closes',
      'Give the analyst a moment to measure. Its Borrowing card counts every forced close on the practice days. A word counter gets about one call in four wrong on this news, and at 20 times one wrong call is enough to be closed out.',
      'Give the analyst a moment. | It counts every forced close. At twenty times, one wrong call is enough.',
      { target: '.tool-card[aria-label="Borrowing"]' },
    ),
    look(
      'si-readings',
      'Two readings for borrowed money',
      'Borrowing brings two new parts, under Check yourself. Leverage is the size of your position against what the account is worth. Room before forced close is how far the price can still move against you before the exchange steps in.',
      'Two new parts come with borrowed money. Leverage. And room before a forced close.',
      { target: part('Room before forced close') },
    ),
    task(
      'si-guard',
      'A guard on the room left',
      'Click Start, then click Room before forced close. Set the new ticket’s Test to “is below” and its Value to 2. It passes when a move of 2% more against you would end in a forced close.',
      'Click Start, then room before forced close. | Is below, two percent. That is your warning.',
      {
        target: (c) => {
          const id = room(c);
          if (!id) return c.s.selected === c.pb.root ? part('Room before forced close') : START;
          if (c.s.selected !== id) return ticket('Room before forced close');
          return tests(c.pb, id, BELOW) ? field('Value') : field('Test');
        },
        checks: [
          check('Add a Room before forced close check', (c) => room(c) !== null),
          check('Test: is below', (c) => tests(c.pb, room(c), BELOW)),
          check('Value: 2', (c) => tests(c.pb, room(c), BELOW, 2)),
        ],
        auto: [
          click(START),
          click(part('Room before forced close')),
          pick(field('Test'), '<'),
          type(field('Value'), '2'),
        ],
      },
    ),
    task(
      'si-guard-act',
      'Get out first',
      'With that ticket selected, click Close in the parts list: the bot gets out by itself, before the exchange does it and charges for it. Then select the ticket again and press Move earlier until it is ticket 1. A guard is read first.',
      'Give it a Close, and move it to the front. | Your bot gets out first. Before the exchange does it for you.',
      {
        target: (c) => {
          if (c.s.selected !== room(c)) return ticket('Room before forced close');
          return bail(c) ? 'text:Move earlier@.inspector' : part('Close');
        },
        checks: [
          check('Put a Close under the guard', (c) => bail(c) !== null),
          check('The guard is ticket 1', (c) => priority(c.pb, room(c)) === 1),
        ],
        auto: [
          click(ticket('Room before forced close')),
          click(part('Close')),
          click(ticket('Room before forced close')),
          click('text:Move earlier@.inspector', (c) => priority(c.pb, room(c)) > 1),
          click('text:Move earlier@.inspector', (c) => priority(c.pb, room(c)) > 1),
        ],
      },
    ),
    task(
      'si-run2',
      'Run it on futures',
      'Press Run session. The same bot, the same news, ten times the size.',
      'Run it again. Same bot, same news. Ten times the size.',
      {
        target: RUN,
        tag: 'Press this',
        checks: [
          check('Run the session on futures', (c) => ran(c) && c.s.run?.bots[0]?.account === 'futures'),
        ],
        auto: [click(RUN), until('.pit')],
      },
    ),
    task(
      'si-end2',
      'Play it out',
      'Let the session play to the closing bell. At 1000× it is over in a moment.',
      'Let it play to the bell.',
      {
        ...TO_BELL,
        where: PIT,
        target: (c) => (c.s.speed === 1000 ? PLAY : speed(1000)),
        checks: [check('Let the session finish', results)],
        auto: [
          click(speed(1000), (c) => c.s.speed !== 1000),
          click(PLAY, (c) => !c.s.playing && !results(c)),
          until('.results'),
        ],
      },
    ),
    look(
      'si-result',
      'Leverage makes a trade bigger',
      'The report on your fund lists the bot’s trade type, its borrowing and its forced closes: none, because the guard got out first. Leverage does not make a trade better, only bigger. The wrong call that cost a little on margin costs ten times as much here.',
      'No forced close. The guard got out first. | Leverage does not make a trade better. It makes it bigger.',
      { target: '.res-fund', pit: RESULTS, next: 'Finish' },
    ),
  ],
};
