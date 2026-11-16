/**
 * Crypto level 3: funding. Nearly everyone is long on solana, so longs pay shorts at every payment,
 * and the starter, which buys and holds, pays more than the rise gives it. The hints read the funding
 * rate and take the side that is paid, and get out if the rate turns. The fund earns every star.
 */
import { checksOn, childOf, endStep, resultStep, runStep, tk } from '../coinkit.ts';
import {
  board,
  check,
  click,
  drag,
  field,
  look,
  PIT,
  part,
  pick,
  START,
  task,
  ticket,
  type,
} from '../kit.ts';
import { findAct, findIf, isChild, noteOf, setting, tests } from '../q.ts';
import type { Ctx, Walk } from '../types.ts';

const ABOVE = ['>', '>='];
const BELOW = ['<', '<='];
const RATE = 'Funding rate';
/** About halfway through the session, short and between two payments. */
const MIDWAY = 250;

/** The checks on the funding rate that hang from Start: who pays, then whether it has turned. */
const rates = (c: Ctx) => checksOn(c.pb, 'funding').filter((id) => isChild(c.pb, c.pb.root, id));
const pays = (c: Ctx) => rates(c)[0] ?? null;
const turned = (c: Ctx) => rates(c)[1] ?? null;
const held = (c: Ctx) => findIf(c.pb, 'position');
const take = (c: Ctx) => findAct(c.pb, 'take');
const out = (c: Ctx) => childOf(c.pb, turned(c), (n) => n.kind === 'act' && n.a === 'close');

export const walk: Walk = {
  id: 'funding',
  kind: 'hints',
  unit: 6,
  title: 'Be paid the funding',
  blurb: 'Read the funding rate, hold the side of a perpetual that is paid, and get out when the rate turns.',
  minutes: 6,
  levelId: 'C3',
  covers: ['ticket.sensor', 'ticket.test', 'action.take', 'action.close', 'analyst', 'pit.results'],
  steps: [
    look(
      'fd-pays',
      'Nearly everyone is long',
      'Solana is rising, and nearly everyone is long, so the funding rate is high. Every 60 ticks the holders of the perpetual pay one another: while the rate is above zero, longs pay shorts that share of their position. The starter buys and holds at 5×, so it pays at every payment.',
      { where: board(), target: '.playbook .tree-canvas' },
    ),
    look(
      'fd-card',
      'What funding costs',
      'Give the analyst a moment. Its Funding card adds up what funding paid the bot and cost it on the practice days. Here it costs more than the rise gives. On these practice days the funding rate follows the day’s script. A real market makes no such promise.',
      { target: '.tool-card[aria-label="Funding"]' },
    ),
    look(
      'fd-parts',
      'Two readings for funding',
      'Under Check the coin market are two new parts. Funding rate is what a long pays a short at the next payment, in basis points of the position: below zero, shorts pay longs. Time to funding counts the ticks to that payment.',
      { target: part(RATE) },
    ),
    task(
      'fd-rate',
      'Ask who pays',
      'Click Start, then Funding rate in the parts list. The new ticket reads “Funding rate > 0bp”: it passes while longs pay shorts. Leave it so.',
      {
        target: (c) => (pays(c) ? tk(pays(c)) : c.s.selected === c.pb.root ? part(RATE) : START),
        checks: [
          check('Add a Funding rate check under Start', (c) => pays(c) !== null),
          check('Funding rate is above 0', (c) => tests(c.pb, pays(c), ABOVE, 0)),
        ],
        auto: [click(START), click(part(RATE))],
      },
    ),
    task(
      'fd-nest',
      'Put the trade under it',
      'Drag the “Position = 0%” ticket onto the Funding rate ticket. The trade goes with it, so the bot trades only while longs pay.',
      {
        target: (c) => tk(held(c)),
        tag: 'Drag this onto Funding rate',
        checks: [
          check('The Position check hangs under Funding rate', (c) => isChild(c.pb, pays(c), held(c))),
        ],
        auto: [drag(ticket('Position = 0%'), ticket(RATE), 'into')],
      },
    ),
    task(
      'fd-sell',
      'Take the side that is paid',
      'Select the Take ticket and set its side to sell. On a perpetual a bot can sell what it does not hold, and a short is paid the funding rate at each payment.',
      {
        target: (c) => (c.s.selected === take(c) ? field('side') : tk(take(c))),
        checks: [check('Its side: sell', (c) => setting(c.pb, take(c), 'side') === 'sell')],
        auto: [click(ticket('Take')), pick(field('side'), 'sell')],
      },
    ),
    task(
      'fd-full',
      'Sell until the short is full',
      'A Take fills only what is offered at that moment. Select the Position ticket. Set its Test to “is above”, its Value to -100 and its Note to “sell until full”: the bot sells on every tick until its short is as big as the account allows.',
      {
        target: (c) => {
          const id = held(c);
          if (c.s.selected !== id) return tk(id);
          if (!tests(c.pb, id, ABOVE)) return field('Test');
          return tests(c.pb, id, ABOVE, -100) ? field('Note') : field('Value');
        },
        checks: [
          check('Test: is above', (c) => tests(c.pb, held(c), ABOVE)),
          check('Value: -100', (c) => tests(c.pb, held(c), ABOVE, -100)),
          check('Note: sell until full', (c) => noteOf(c.pb, held(c)) === 'sell until full'),
        ],
        auto: [
          click(ticket('Position')),
          pick(field('Test'), '>'),
          type(field('Value'), '-100'),
          type(field('Note'), 'sell until full'),
        ],
      },
    ),
    task(
      'fd-turn',
      'Out if the rate turns',
      'Click Start, then Funding rate again, and set its Test to “is below”. With it selected, click Close. Below zero shorts pay longs, so the bot gets out.',
      {
        target: (c) => {
          const id = turned(c);
          if (!id) return c.s.selected === c.pb.root ? part(RATE) : START;
          if (c.s.selected !== id) return tk(id);
          return tests(c.pb, id, BELOW) ? part('Close') : field('Test');
        },
        checks: [
          check('Add a second Funding rate check under Start', (c) => turned(c) !== null),
          check('Test: is below 0', (c) => tests(c.pb, turned(c), BELOW, 0)),
          check('Put a Close under it', (c) => out(c) !== null),
        ],
        auto: [click(START), click(part(RATE)), pick(field('Test'), '<'), click(part('Close'))],
      },
    ),
    runStep('fd-run', 'Run it', 'The bot is short while longs pay. Press Run session.'),
    look(
      'fd-hud',
      'The funding readout',
      'Paused partway through the session. The readout beside Rank says when the next payment is made, the rate, and who pays whom. A position not held on the tick of a payment pays nothing, and is paid nothing.',
      { where: PIT, target: '.hud-funding', pit: { at: MIDWAY } },
    ),
    look(
      'fd-feed',
      'Every payment, in the feed',
      'The feed under the chart lists each payment as it is made: here, what your bot was paid for holding its short. On these practice days the funding rate follows the day’s script. A real market makes no such promise.',
      { target: '.tape', pit: { at: MIDWAY } },
    ),
    endStep('fd-end', 'Set the speed to 1000× and press Play. The results open when the session ends.'),
    resultStep(
      'fd-result',
      'Paid to hold',
      'Funding, in “Where your P&L came from”, is what the bot was paid: more than the rise in the price cost its short. On these practice days the funding rate follows the day’s script. A real market makes no such promise.',
      '.res-bridge',
    ),
  ],
};
