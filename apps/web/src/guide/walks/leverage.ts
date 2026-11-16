/**
 * Crypto level 2: a perpetual's leverage setting. The starter buys every fall of ether at 20× and is
 * closed by force. At 5× the same bot is not, and earns two stars; trading with the trend both ways
 * earns the third. The hints end there, and say what 20× would have done to the new bot.
 */
import { botOf, checksOn, childOf, endStep, leverage, resultStep, runStep, tk } from '../coinkit.ts';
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
  START,
  task,
  ticket,
  type,
} from '../kit.ts';
import { isChild, noteOf, setting, tests } from '../q.ts';
import type { Ctx, Walk } from '../types.ts';

const ABOVE = ['>', '>='];
const BELOW = ['<', '<='];
const AVERAGE = 'Distance from average';
const EDIT = 'text:Edit playbook@.res-actions';

const lev = (c: Ctx) => botOf(c)?.leverage;
const results = (c: Ctx) => c.el('.results') !== null;
/** The starter's check, turned from the fall to the trend: the first ticket under Start. */
const first = (c: Ctx) => childOf(c.pb, c.pb.root, (n) => n.kind === 'if');
const trend = (c: Ctx) => {
  const id = first(c);
  const n = id ? c.pb.nodes[id] : undefined;
  return n?.kind === 'if' && n.s.id === 'ma_dist' ? id : null;
};
/** The second branch: a check on the average under Start that is not the first. */
const fall = (c: Ctx) =>
  checksOn(c.pb, 'ma_dist').find((id) => id !== first(c) && isChild(c.pb, c.pb.root, id)) ?? null;
/** The check on the position under it, and the Take under that. */
const room = (c: Ctx) => childOf(c.pb, fall(c), (n) => n.kind === 'if' && n.s.id === 'position');
const sell = (c: Ctx) => childOf(c.pb, room(c), (n) => n.kind === 'act' && n.a === 'take');

export const walk: Walk = {
  id: 'leverage',
  kind: 'hints',
  unit: 6,
  title: 'How much leverage',
  blurb: 'Set a perpetual’s leverage so that the price has room to move, and trade with the trend both ways.',
  minutes: 7,
  levelId: 'C2',
  covers: ['fund.account', 'fund.leverage', 'analyst', 'ticket.sensor', 'action.take', 'pit.results'],
  steps: [
    look(
      'lv-perp',
      'A perpetual, at 20×',
      'This bot trades a perpetual: a contract on the price of ether that can be long or short, and bigger than your money. Its leverage setting is 20×: it can hold twenty times its money. The line beside the settings says what that costs. A move of about 4.5% against the position closes it by force.',
      { where: board(), target: '.trade-type' },
    ),
    look(
      'lv-card',
      'The analyst counts forced closes',
      'Give the analyst a moment to measure. Its Leverage card counts every forced close on the practice days. This bot buys every fall, and ether falls further than 4.5% this morning. A forced close loses the margin behind the position, costs 0.5% of it, and benches the bot for 30 ticks.',
      { target: '.tool-card[aria-label="Leverage"]' },
    ),
    task(
      'lv-five',
      'Lower the leverage',
      'Press 5×. The bot can now hold at most five times its money, and the price has to move about 19.5% against the position before it is closed by force. Point at a button to read what it allows.',
      {
        target: leverage(5),
        tag: 'Press this',
        checks: [check('Leverage: 5×', (c) => lev(c) === 5)],
        auto: [click(leverage(5))],
      },
    ),
    runStep('lv-run', 'Run it at 5×', 'The same bot, with a quarter of the leverage. Press Run session.'),
    look(
      'lv-room',
      'Room before a forced close',
      'Paused near the bottom of the fall. Leverage, under the lanes, is the size of the bot’s position against its money, and beside it the room: how far the price can still move against the position. At 20× there was no room left by now.',
      { where: PIT, target: '.hud-perp', pit: { at: 200 } },
    ),
    endStep('lv-end', 'Set the speed to 1000× and press Play. The results open when the session ends.'),
    look(
      'lv-two',
      'Two stars',
      'A profit, and no forced close: two stars. The third asks for no forced close on any hidden day and a profit on 6 of 10. On some of those days the price rises instead, and a bot that only buys the fall loses there.',
      { target: '.res-days', pit: RESULTS },
    ),
    task('lv-back', 'Back to the board', 'Press Edit playbook. The bot needs a rule for the other way.', {
      target: (c) => (results(c) ? EDIT : nav('workshop')),
      tag: 'Press this',
      pit: RESULTS,
      checks: [check('Open the workshop', (c) => c.s.screen === 'workshop')],
      auto: [click(EDIT, results), click(nav('workshop'), (c) => c.s.screen !== 'workshop')],
    }),
    task(
      'lv-trend',
      'Buy the rise instead',
      'Select the Return ticket. Set its Sensor to Distance from average, its Test to “is above”, its Value to 30 and its Note to “buy the rise”. The bot now buys while the price is 0.3% above its average over 60 ticks: with the trend, not against it.',
      {
        where: board(),
        target: (c) => {
          const id = first(c);
          if (c.s.selected !== id) return tk(id);
          if (!trend(c)) return field('Sensor');
          if (!tests(c.pb, id, ABOVE)) return field('Test');
          return tests(c.pb, id, ABOVE, 30) ? field('Note') : field('Value');
        },
        checks: [
          check('Sensor: Distance from average', (c) => trend(c) !== null),
          check('Test: is above', (c) => tests(c.pb, trend(c), ABOVE)),
          check('Value: 30', (c) => tests(c.pb, trend(c), ABOVE, 30)),
          check('Note: buy the rise', (c) => noteOf(c.pb, trend(c)) === 'buy the rise'),
        ],
        auto: [
          click(ticket('Return')),
          pick(field('Sensor'), 'ma_dist'),
          pick(field('Test'), '>'),
          type(field('Value'), '30'),
          type(field('Note'), 'buy the rise'),
        ],
      },
    ),
    task(
      'lv-fall',
      'Sell the fall',
      'Click Start, then Distance from average. Set its Test to “is below” and its Value to -30: it passes while the price is 0.3% under its average.',
      {
        target: (c) => {
          const id = fall(c);
          if (!id) return c.s.selected === c.pb.root ? part(AVERAGE) : START;
          if (c.s.selected !== id) return tk(id);
          return tests(c.pb, id, BELOW) ? field('Value') : field('Test');
        },
        checks: [
          check('Add a second Distance from average check under Start', (c) => fall(c) !== null),
          check('Test: is below', (c) => tests(c.pb, fall(c), BELOW)),
          check('Value: -30', (c) => tests(c.pb, fall(c), BELOW, -30)),
        ],
        auto: [click(START), click(part(AVERAGE)), pick(field('Test'), '<'), type(field('Value'), '-30')],
      },
    ),
    task(
      'lv-short',
      'Up to a full short',
      'With it selected, click Position. Set its Test to “is above” and its Value to -100. A short is a position below zero, so this passes until the short is as big as the account allows.',
      {
        target: (c) => {
          const id = room(c);
          if (!id) return c.s.selected === fall(c) ? part('Position') : tk(fall(c));
          if (c.s.selected !== id) return tk(id);
          return tests(c.pb, id, ABOVE) ? field('Value') : field('Test');
        },
        checks: [
          check('Add a Position check under it', (c) => room(c) !== null),
          check('Test: is above', (c) => tests(c.pb, room(c), ABOVE)),
          check('Value: -100', (c) => tests(c.pb, room(c), ABOVE, -100)),
        ],
        auto: [
          click(ticket(`${AVERAGE} (60t) < -30bp`)),
          click(part('Position')),
          pick(field('Test'), '>'),
          type(field('Value'), '-100'),
        ],
      },
    ),
    task(
      'lv-sell',
      'Sell short',
      'With the Position ticket selected, click Take, and set its side to sell. On a perpetual a bot can sell what it does not hold, and earn as the price falls.',
      {
        target: (c) => {
          const id = sell(c);
          if (!id) return c.s.selected === room(c) ? part('Take') : tk(room(c));
          return c.s.selected === id ? field('side') : tk(id);
        },
        checks: [
          check('Put a Take under it', (c) => sell(c) !== null),
          check('Its side: sell', (c) => setting(c.pb, sell(c), 'side') === 'sell'),
        ],
        auto: [click(ticket('Position > -100%')), click(part('Take')), pick(field('side'), 'sell')],
      },
    ),
    runStep('lv-run2', 'Run it', 'The bot now trades with the trend, long or short. Press Run session.'),
    look(
      'lv-short-pit',
      'Short while it falls',
      'Paused as the first fall begins. The bar under the lanes shows the position left of the middle: the bot is short, and it earns as ether falls. When the price climbs back over its average, it buys.',
      { where: PIT, target: '.hud-bottom', pit: { at: 70 } },
    ),
    endStep('lv-end2', 'Play the session to its end. At 1000× it is over in a moment.'),
    resultStep(
      'lv-result',
      'Leverage decides the room',
      'At 5× this bot was never closed by force, on the day you watched or on a hidden one. At 20× the jump in the middle of the fall, 6.5% in half a minute, would have closed its short. Leverage makes a position bigger. It does not make a trade better.',
      '.res-stars',
    ),
  ],
};
