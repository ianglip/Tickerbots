/**
 * Unit 2, lesson 1: stop taking, start posting. It turns the level's churn bot into one that keeps a bid
 * and an offer resting in the book, gives each order a life, and pulls both when they have gone stale.
 * The bot it ends with earns all three stars of level 2.
 */

import { thereAndBack } from '../deskkit.ts';
import {
  board,
  check,
  click,
  drag,
  field,
  look,
  PIT,
  PLAY,
  part,
  pick,
  RESULTS,
  RUN,
  START,
  scene,
  speed,
  TO_BELL,
  task,
  ticket,
  type,
  until,
  wait,
} from '../kit.ts';
import { amount, findAct, findIf, ifAt, isChild, parentOf, quotedAt, setting, tests, tickets } from '../q.ts';
import type { Ctx, Walk } from '../types.ts';

const DISTANCE = 'distance behind real price';
const EXPIRES = 'expires after (ticks, 0 = never)';
/** The side setting of the Open orders reading, as the editor labels it. */
const SIDE = 'side (0 = both)';
const BIDS = 1;
const ASKS = -1;

/** The ticket with this id on the board: a ring can follow it whatever its sentence says. */
const at = (id: string | null) => (id ? `.playbook .tree-canvas .ticket[data-id="${id}"]` : null);
const posts = (c: Ctx) =>
  tickets(c.pb)
    .filter(([, n]) => n.kind === 'act' && n.a === 'post')
    .map(([id]) => id);
const post = (c: Ctx, side: 'buy' | 'sell') => findAct(c.pb, 'post', (n) => (n.p?.side ?? 'buy') === side);
const bid = (c: Ctx) => post(c, 'buy');
const offer = (c: Ctx) => post(c, 'sell');
/** The check the bid hangs under. */
const bidCheck = (c: Ctx) => {
  const id = bid(c);
  return id ? parentOf(c.pb, id) : null;
};
/** The other Open orders check: the one made for the offer. */
const askCheck = (c: Ctx) =>
  tickets(c.pb).find(([id, n]) => n.kind === 'if' && n.s.id === 'open_orders' && id !== bidCheck(c))?.[0] ??
  null;
const sideOf = (c: Ctx, id: string | null) => ifAt(c.pb, id)?.s.a?.side ?? 0;
const sensorOf = (c: Ctx, id: string | null) => ifAt(c.pb, id)?.s.id ?? null;
/** The check on how long the bot's own bid has waited. */
const staleCheck = (c: Ctx) => findIf(c.pb, 'my_age', (n) => (n.s.a?.side ?? BIDS) === BIDS);
/** A Post with the three settings the lesson asks for. */
const set = (c: Ctx, id: string | null, name: string, want: number) => amount(c.pb, id, name) === want;

/** The bid's size counted in shares for a moment, then as a percentage of the cap again. */
const counted = thereAndBack(
  (c) => setting(c.pb, bid(c), 'unit') === 'shares',
  (c) => setting(c.pb, bid(c), 'unit') === 'pct',
);

/** The field of a Post that still needs its setting, in the order the lesson gives them. */
function nextPostField(c: Ctx, id: string | null): string | null {
  if (!id) return null;
  if (c.s.selected !== id) return at(id);
  if (!set(c, id, 'off', 3)) return field(DISTANCE);
  if (!set(c, id, 'size', 10)) return field('size');
  return field(EXPIRES);
}

export const walk: Walk = {
  id: 'orders-wait',
  kind: 'hints',
  unit: 2,
  title: 'Orders that wait',
  blurb: 'Stop paying the spread: post orders that wait to be filled, and cancel the ones that go stale.',
  minutes: 6,
  levelId: 'L2',
  covers: ['action.take', 'action.post', 'action.unit', 'action.cancel', 'ticket.args'],
  steps: [
    scene(
      'ow-toll',
      'Taking pays the spread',
      'Every time a bot takes, it buys at the Street’s higher price or sells at its lower one. The gap between the two is the spread, and taking pays it every time. An order that waits in the book turns that round: the trader who comes to it pays the spread to you.',
      'Every take pays the spread. | Post an order that waits, and the trader who fills it pays the spread to you.',
      { next: 'Open the workshop' },
    ),
    look(
      'ow-churn',
      'A bot that never stops taking',
      'This is the starter, Churn. With nothing in hand it takes to buy, and the tick after it takes to sell. On the day you will watch it loses about $13,700, nearly all of it the spread.',
      'Meet Churn. It buys, then it sells, then it buys again. Always taking. | It loses thirteen thousand dollars a day to the spread.',
      { where: board(), target: '.playbook .tree-canvas' },
    ),
    look(
      'ow-take',
      'A Take’s settings',
      'The Take that buys is selected. Its side and size say what to trade. The two limit settings say the worst price it accepts: 0¢ worse than the Street means it pays whatever the Street asks, so every trade pays the spread.',
      "Look at the take's settings. Side, size, and a limit. | Zero cents worse than the Street: it pays whatever the Street asks.",
      {
        target: '.inspector',
        enter: (c) => {
          const id = findAct(c.pb, 'take', (n) => (n.p?.side ?? 'buy') === 'buy');
          if (id) c.s.select(id);
        },
      },
    ),
    task(
      'ow-post',
      'Make it an order that waits',
      'Change its Action from Take to Post. A Post does not trade now. It rests in the book as a bid, a little under the real price, until a seller comes to it.',
      "Change its action to Post. | A post doesn't trade now. It waits in the book, until someone comes to it.",
      {
        target: (c) => {
          if (bid(c)) return null;
          const n = c.s.selected ? c.pb.nodes[c.s.selected] : undefined;
          return n?.kind === 'act' && n.a === 'take' ? field('Action') : ticket('Take: buy');
        },
        checks: [check('Change the Action to Post', (c) => bid(c) !== null)],
        auto: [click(ticket('Take: buy')), pick(field('Action'), 'post')],
      },
    ),
    task(
      'ow-settings',
      'Where it waits, and for how long',
      '“distance behind real price” is how far under the real price your bid waits: set it to 3. Size is the share of your cap one order asks for: set it to 10. “expires after” is the order’s life in ticks: set it to 4, so none is left forgotten in the book.',
      'Three settings. Three cents behind the price. Ten percent of your cap. | And it expires after four ticks, so nothing gets forgotten.',
      {
        target: (c) => nextPostField(c, bid(c)),
        checks: [
          check('Distance behind real price: 3', (c) => set(c, bid(c), 'off', 3)),
          check('Size: 10', (c) => set(c, bid(c), 'size', 10)),
          check('Expires after: 4', (c) => set(c, bid(c), 'ttl', 4)),
        ],
        auto: [
          click(ticket('Post: buy')),
          type(field(DISTANCE), '3'),
          type(field('size'), '10'),
          type(field(EXPIRES), '4'),
        ],
      },
    ),
    task(
      'ow-count',
      'Percent of your cap, or shares',
      'Size is a percentage of your cap, the most shares the bot may hold. “size in” can count plain shares instead. Switch it to shares and read the ticket, then switch it back to “percent of your cap”.',
      'Size is a share of your cap. | It can be a plain count of shares, too. Try it, then switch it back.',
      {
        target: (c) => (c.s.selected === bid(c) ? field('size in') : at(bid(c))),
        enter: counted.enter,
        checks: [
          check('Count the size in shares', counted.there),
          check('Then back to percent of your cap', counted.back),
        ],
        auto: [
          click(ticket('Post: buy')),
          pick(field('size in'), 'shares'),
          wait(1_200),
          pick(field('size in'), 'pct'),
        ],
      },
    ),
    task(
      'ow-one',
      'One bid at a time',
      'The check above still asks about your position, so the bot would post a new bid every tick. Select it. Set its Sensor to Open orders, its side to “bids (buyers)” and its Test to “equals”. It now reads: if no bid of mine is waiting.',
      'One bid at a time. Change the check: Open orders, on the bid side, equals zero. | If none of mine is waiting, post one.',
      {
        target: (c) => {
          const id = bidCheck(c);
          if (!ifAt(c.pb, id)) return null;
          if (c.s.selected !== id) return at(id);
          if (sensorOf(c, id) !== 'open_orders') return field('Sensor');
          return sideOf(c, id) === BIDS ? field('Test') : field(SIDE);
        },
        checks: [
          check('Sensor: Open orders', (c) => sensorOf(c, bidCheck(c)) === 'open_orders'),
          check(
            'Side: bids (buyers)',
            (c) => sensorOf(c, bidCheck(c)) === 'open_orders' && sideOf(c, bidCheck(c)) === BIDS,
          ),
          check(
            'Test: equals',
            (c) => sensorOf(c, bidCheck(c)) === 'open_orders' && tests(c.pb, bidCheck(c), ['=='], 0),
          ),
        ],
        auto: [
          click(ticket('Position')),
          pick(field('Sensor'), 'open_orders'),
          pick(field(SIDE), String(BIDS)),
          pick(field('Test'), '=='),
        ],
      },
    ),
    task(
      'ow-sell',
      'Post an offer to sell',
      'The other Take still sells at the Street’s price. Select it, change its Action to Post, and set its side to sell. A Post that sells is an offer: it waits above the real price for a buyer.',
      "Now the other side. Turn the take that sells into a post, and set its side to sell. | That's your offer.",
      {
        target: (c) => {
          if (offer(c)) return null;
          const second = posts(c).find((id) => id !== bid(c)) ?? null;
          if (second) return c.s.selected === second ? field('side') : at(second);
          const n = c.s.selected ? c.pb.nodes[c.s.selected] : undefined;
          return n?.kind === 'act' && n.a === 'take' ? field('Action') : ticket('Take: sell');
        },
        checks: [
          check('Change the other Take to a Post', (c) => posts(c).length >= 2),
          check('Side: sell', (c) => offer(c) !== null),
        ],
        auto: [click(ticket('Take: sell')), pick(field('Action'), 'post'), pick(field('side'), 'sell')],
      },
    ),
    task(
      'ow-match',
      'Match the bid',
      'Give the offer the same three settings: 3 for the distance, 10 for the size and 4 for “expires after”. The pair now sits 3¢ either side of the real price.',
      'Same settings as the bid. Three cents back, ten percent, four ticks. | Now you have a price on both sides.',
      {
        target: (c) => nextPostField(c, offer(c)),
        checks: [
          check('Distance behind real price: 3', (c) => set(c, offer(c), 'off', 3)),
          check('Size: 10', (c) => set(c, offer(c), 'size', 10)),
          check('Expires after: 4', (c) => set(c, offer(c), 'ttl', 4)),
        ],
        auto: [
          click(ticket('Post: sell')),
          type(field(DISTANCE), '3'),
          type(field('size'), '10'),
          type(field(EXPIRES), '4'),
        ],
      },
    ),
    task(
      'ow-ask-check',
      'A check for the offer',
      'The offer needs a check of its own. Click Start, then Open orders in the parts list. On the new check set side to “asks (sellers)” and Test to “equals”: if no offer of mine is waiting.',
      'The offer needs its own check. Start, then Open orders. Side, asks. Test, equals. | If no offer of mine is waiting.',
      {
        target: (c) => {
          const id = askCheck(c);
          if (!id) return c.s.selected === c.pb.root ? part('Open orders') : START;
          if (c.s.selected !== id) return at(id);
          return sideOf(c, id) === ASKS ? field('Test') : field(SIDE);
        },
        checks: [
          check('Add a second Open orders check', (c) => askCheck(c) !== null),
          check('Side: asks (sellers)', (c) => askCheck(c) !== null && sideOf(c, askCheck(c)) === ASKS),
          check('Test: equals', (c) => tests(c.pb, askCheck(c), ['=='], 0)),
        ],
        auto: [
          click(START),
          click(part('Open orders')),
          pick(field(SIDE), String(ASKS)),
          pick(field('Test'), '=='),
        ],
      },
    ),
    task(
      'ow-under',
      'Put the offer under its check',
      'Drag the “Post: sell” ticket onto the new check and let go. It now waits for that check, the way the bid waits for its own. If you would rather not drag, right-click has Cut and Paste.',
      'Drag the sell post onto its check, and let go. | Now each side waits for its own check.',
      {
        target: (c) => at(offer(c)),
        tag: 'Drag this onto the new check',
        checks: [
          check('Put the Post that sells under the asks check', (c) => isChild(c.pb, askCheck(c), offer(c))),
        ],
        auto: [drag(ticket('Post: sell'), ticket('Open orders (asks)'), 'into')],
        // The other way the step's words offer: cut the Post, and paste it under the check.
        also: [
          `menu:${ticket('Post: sell')}`,
          'text:Cut@.menu',
          `menu:${ticket('Open orders (asks)')}`,
          'text:Paste@.menu',
        ],
      },
    ),
    task(
      'ow-cancel',
      'Cancel orders that have gone stale',
      'The longer an order waits, the more likely the price has moved on. Drag My quote age from the parts list to the front of the board and set its Value to 1. Then click Cancel. A bid over 1 tick old now cancels both orders, and new ones are posted after.',
      'Orders go stale. Drag My quote age to the front. Value, one. Then Cancel under it. | An old bid cancels both, and new ones are posted.',
      {
        target: (c) => {
          const id = staleCheck(c);
          if (!id) return part('My quote age');
          if (c.s.selected !== id) return at(id);
          return tests(c.pb, id, ['>'], 1) ? part('Cancel') : field('Value');
        },
        tag: (c) => (staleCheck(c) ? null : 'Drag this to the front'),
        checks: [
          check('Add My quote age, with Value 1', (c) => tests(c.pb, staleCheck(c), ['>'], 1)),
          check('Put Cancel under it', (c) => isChild(c.pb, staleCheck(c), findAct(c.pb, 'cancel'))),
        ],
        auto: [
          drag(part('My quote age'), ticket('Open orders (bids)'), 'before'),
          type(field('Value'), '1'),
          click(part('Cancel')),
        ],
      },
    ),
    look(
      'ow-cancel-side',
      'Which side to cancel',
      'Cancel has one setting: side. “both sides” cancels the bid and the offer together, which is what this bot wants, because the two are posted a tick apart. “buy” or “sell” would cancel one and leave the other.',
      'Cancel has one setting: which side to cancel. | Both, here. The bid and the offer are posted a tick apart.',
      {
        target: field('side'),
        enter: (c) => {
          const id = findAct(c.pb, 'cancel');
          if (id) c.s.select(id);
        },
      },
    ),
    task(
      'ow-run',
      'Run the session',
      'Give the analyst a moment. The three stars should each show a tick: the loss is gone, every fill is passive, and the hidden days hold up. Then press Run session.',
      'Check the stars. A tick on each. | Then run it, and watch a bot that waits.',
      {
        target: RUN,
        tag: 'Press this',
        read: ['.goals'],
        checks: [check('Run the session', (c) => c.s.run?.levelId === 'L2' && c.s.screen === 'arena')],
        auto: [click(RUN), until('.pit')],
      },
    ),
    look(
      'ow-ladder',
      'Your orders, waiting in the book',
      'The ladder lists the prices around the real price: buyers on the left, sellers on the right. The badges ringed in gold are your bid and your offer, a few cents out. Each time one fills or expires, a fresh one takes its place.',
      "There's the ladder. Your bid and your offer sit in it, a few cents out, waiting to be filled.",
      // Held at a moment when the bot has an order waiting on each side.
      { where: PIT, target: '.ladder', pit: { at: (c) => quotedAt(c.s.run, 12) } },
    ),
    task(
      'ow-end',
      'Play to the closing bell',
      'Set the speed to 1000× and let the session run out. The results open by themselves.',
      'Run it out. A thousand times. | The results open at the bell.',
      {
        ...TO_BELL,
        target: (c) => (c.s.speed === 1000 ? PLAY : speed(1000)),
        checks: [check('Let the session finish', (c) => c.el('.results') !== null)],
        auto: [
          click(speed(1000), (c) => c.s.speed !== 1000),
          click(PLAY, (c) => !c.s.playing),
          until('.results'),
        ],
      },
    ),
    look(
      'ow-bridge',
      'Spread earned, and picked off',
      '“Spread earned” is what other traders paid you for waiting. “Picked off” is what your orders lost when the price moved through them. Churn paid the spread on every trade. A bot that posts makes money only while the first number is bigger than the second.',
      'Spread earned: what they paid you to wait. Picked off: what stale orders cost. | Keep the first one bigger.',
      { target: '.res-bridge', pit: RESULTS, next: 'Finish' },
    ),
  ],
};
