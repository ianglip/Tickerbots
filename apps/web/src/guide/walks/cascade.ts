/**
 * Crypto level 5: waves of forced closes. The starter buys as soon as dogecoin falls, at 20×, and is
 * closed by force before the fall is over. The hints read Forced closes instead: wait for a wave of
 * forced selling, wait for it to stop, then buy what comes back; the same the other way after forced
 * buying; take a bigger profit; and get out once nothing has been closed by force for a while. The fund
 * earns every star at the starter's 20×.
 */
import { checksOn, childOf, endStep, resultStep, runStep, tk, turnAt } from '../coinkit.ts';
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
import { amount, findIf, ifAt, isChild, setting, tests } from '../q.ts';
import type { Ctx, Walk } from '../types.ts';

const ABOVE = ['>', '>='];
const BELOW = ['<', '<='];
const FORCED = 'Forced closes';

/** The ticks a Forced closes check counts over (6 when it was never set). */
const span = (c: Ctx, id: string | null) => ifAt(c.pb, id)?.s.a?.n ?? 6;
const forcedCheck = (c: Ctx, id: string | null) => ifAt(c.pb, id)?.s.id === 'forced';

/** The starter's gate: buy only with nothing held. */
const flat = (c: Ctx) => findIf(c.pb, 'position');
/** Its first branch: once the starter's Return check, now the wave of forced selling. */
const down = (c: Ctx) => childOf(c.pb, flat(c), (n) => n.kind === 'if');
/** Under it, the check that the wave has stopped. */
const downCalm = (c: Ctx) => childOf(c.pb, down(c), (n) => n.kind === 'if' && n.s.id === 'forced');
/** The buy, and the second branch for a wave of forced buying with its own calm and sell. */
const buy = (c: Ctx) => takeOn(c, 'buy');
const up = (c: Ctx) => childOf(c.pb, flat(c), (n, id) => n.kind === 'if' && id !== down(c));
const upCalm = (c: Ctx) => childOf(c.pb, up(c), (n) => n.kind === 'if' && n.s.id === 'forced');
const sell = (c: Ctx) => childOf(c.pb, upCalm(c), (n) => n.kind === 'act' && n.a === 'take');
/** The profit to take, and the way out once the waves are over. */
const profit = (c: Ctx) => findIf(c.pb, 'upnl');
const over = (c: Ctx) => checksOn(c.pb, 'forced').find((id) => isChild(c.pb, c.pb.root, id)) ?? null;
const out = (c: Ctx) => childOf(c.pb, over(c), (n) => n.kind === 'act' && n.a === 'close');

/** A Take on one side, wherever it is. */
function takeOn(c: Ctx, side: 'buy' | 'sell'): string | null {
  for (const [id, n] of Object.entries(c.pb.nodes))
    if (n.kind === 'act' && n.a === 'take' && setting(c.pb, id, 'side') === side) return id;
  return null;
}

/** The field a Forced closes check still needs, in the order the step gives them; null when it is set. */
function nextField(c: Ctx, id: string | null, n: number, ops: string[], value: number): string | null {
  if (span(c, id) !== n) return field('ticks');
  if (!tests(c.pb, id, ops)) return field('Test');
  if (!tests(c.pb, id, ops, value)) return field('Value');
  return null;
}

export const walk: Walk = {
  id: 'cascade',
  kind: 'hints',
  unit: 6,
  title: 'After the wave',
  blurb: 'Read the forced closes, wait for a wave to stop, and trade what comes back, either way.',
  minutes: 8,
  levelId: 'C5',
  covers: ['ticket.sensor', 'ticket.args', 'ticket.value', 'board.drag', 'pit.chart', 'pit.results'],
  steps: [
    look(
      'wv-fall',
      'It buys too soon',
      'Dogecoin falls 9% in two and a half minutes, as one forced close sets off the next. The starter buys as soon as the price has fallen 0.6% in 6 ticks, at 20×. The fall goes on, and its position is closed by force before the fall is over.',
      { where: board(), target: '.playbook .tree-canvas' },
    ),
    look(
      'wv-reading',
      'A reading for forced closes',
      'Forced closes, under Check the coin market, counts the positions of other traders closed by force over the last few ticks, against a normal tick’s trading. Below zero is forced selling: longs being closed. Above zero is forced buying: shorts being closed.',
      { target: part(FORCED) },
    ),
    task(
      'wv-wave',
      'Wait for a wave',
      'Select the Return ticket. Set its Sensor to Forced closes, its ticks to 20 and its Value to -300. It passes after a wave: when the last 20 ticks held forced selling of more than three normal ticks’ trading.',
      {
        target: (c) => {
          const id = down(c);
          if (c.s.selected !== id) return tk(id);
          if (!forcedCheck(c, id)) return field('Sensor');
          return nextField(c, id, 20, BELOW, -300) ?? field('Value');
        },
        checks: [
          check('Sensor: Forced closes', (c) => forcedCheck(c, down(c))),
          check('ticks: 20', (c) => forcedCheck(c, down(c)) && span(c, down(c)) === 20),
          check('Value: -300', (c) => forcedCheck(c, down(c)) && tests(c.pb, down(c), BELOW, -300)),
        ],
        auto: [
          click(ticket('Return')),
          pick(field('Sensor'), 'forced'),
          type(field('ticks'), '20'),
          type(field('Value'), '-300'),
        ],
      },
    ),
    task(
      'wv-calm',
      'Then wait for it to stop',
      'With it selected, click Forced closes again. Set the new ticket’s ticks to 10, its Test to “is above” and its Value to -20. It passes once the last 10 ticks have held almost no forced selling: the wave has stopped.',
      {
        target: (c) => {
          const id = downCalm(c);
          if (!id) return c.s.selected === down(c) ? part(FORCED) : tk(down(c));
          if (c.s.selected !== id) return tk(id);
          return nextField(c, id, 10, ABOVE, -20) ?? field('Value');
        },
        checks: [
          check('Add a Forced closes check under it', (c) => downCalm(c) !== null),
          check('ticks: 10', (c) => span(c, downCalm(c)) === 10),
          check('Is above -20', (c) => tests(c.pb, downCalm(c), ABOVE, -20)),
        ],
        auto: [
          click(ticket(`${FORCED} (20t) < -300%`)),
          click(part(FORCED)),
          type(field('ticks'), '10'),
          pick(field('Test'), '>'),
          type(field('Value'), '-20'),
        ],
      },
    ),
    task(
      'wv-nest',
      'Buy when it has stopped',
      'Drag the Take ticket onto the new Forced closes ticket. The bot now buys only after a wave of forced selling, once it has stopped.',
      {
        target: (c) => tk(buy(c)),
        tag: 'Drag this onto the new ticket',
        checks: [
          check('The Take hangs under the second Forced closes check', (c) =>
            isChild(c.pb, downCalm(c), buy(c)),
          ),
        ],
        auto: [drag(ticket('Take'), ticket(`${FORCED} (10t) > -20%`), 'into')],
      },
    ),
    task(
      'wv-up',
      'The other way',
      'A wave of forced buying pushes the price too far up in the same way. Select the “Position = 0%” ticket and click Forced closes. Set the new ticket’s ticks to 20 and its Value to 300.',
      {
        target: (c) => {
          const id = up(c);
          if (!id) return c.s.selected === flat(c) ? part(FORCED) : tk(flat(c));
          if (c.s.selected !== id) return tk(id);
          return nextField(c, id, 20, ABOVE, 300) ?? field('Value');
        },
        checks: [
          check('Add a Forced closes check under “Position = 0%”', (c) => forcedCheck(c, up(c))),
          check('ticks: 20', (c) => span(c, up(c)) === 20),
          check('Is above 300', (c) => tests(c.pb, up(c), ABOVE, 300)),
        ],
        auto: [
          click(ticket('Position = 0%')),
          click(part(FORCED)),
          type(field('ticks'), '20'),
          type(field('Value'), '300'),
        ],
      },
    ),
    task(
      'wv-up-calm',
      'Wait for that to stop too',
      'With it selected, click Forced closes again. Set the new ticket’s ticks to 10, its Test to “is below” and its Value to 20.',
      {
        target: (c) => {
          const id = upCalm(c);
          if (!id) return c.s.selected === up(c) ? part(FORCED) : tk(up(c));
          if (c.s.selected !== id) return tk(id);
          return nextField(c, id, 10, BELOW, 20) ?? field('Value');
        },
        checks: [
          check('Add a Forced closes check under it', (c) => upCalm(c) !== null),
          check('ticks: 10', (c) => span(c, upCalm(c)) === 10),
          check('Is below 20', (c) => tests(c.pb, upCalm(c), BELOW, 20)),
        ],
        auto: [
          click(ticket(`${FORCED} (20t) > 300%`)),
          click(part(FORCED)),
          type(field('ticks'), '10'),
          pick(field('Test'), '<'),
          type(field('Value'), '20'),
        ],
      },
    ),
    task(
      'wv-sell',
      'Sell what comes back',
      'With it selected, click Take. Set its side to sell and its size to 100, the same as the buy.',
      {
        target: (c) => {
          const id = sell(c);
          if (!id) return c.s.selected === upCalm(c) ? part('Take') : tk(upCalm(c));
          if (c.s.selected !== id) return tk(id);
          return setting(c.pb, id, 'side') === 'sell' ? field('size') : field('side');
        },
        checks: [
          check('Put a Take under it', (c) => sell(c) !== null),
          check('Its side: sell', (c) => setting(c.pb, sell(c), 'side') === 'sell'),
          check('Its size: 100', (c) => amount(c.pb, sell(c), 'size') === 100),
        ],
        auto: [
          click(ticket(`${FORCED} (10t) < 20%`)),
          click(part('Take')),
          pick(field('side'), 'sell'),
          type(field('size'), '100'),
        ],
      },
    ),
    task(
      'wv-profit',
      'Wait for more of it',
      'Select the “Open P&L > 80bp” ticket and set its Value to 250: the bot takes its profit at 2.5%, not 0.8%. On these practice days a wave gives back about half its move once it stops. A real market makes no such promise.',
      {
        target: (c) => (c.s.selected === profit(c) ? field('Value') : tk(profit(c))),
        checks: [check('Open P&L is above 250', (c) => tests(c.pb, profit(c), ABOVE, 250))],
        auto: [click(ticket('Open P&L')), type(field('Value'), '250')],
      },
    ),
    task(
      'wv-over',
      'Out when it is over',
      'Click Start, then Forced closes. Set its ticks to 60 and its Test to “equals”, and leave its Value at 0. With it selected, click Close: once 60 ticks have passed with nothing closed by force, the bot gets out of what it holds.',
      {
        target: (c) => {
          const id = over(c);
          if (!id) return c.s.selected === c.pb.root ? part(FORCED) : START;
          if (out(c)) return tk(out(c));
          if (c.s.selected !== id) return tk(id);
          return nextField(c, id, 60, ['=='], 0) ?? part('Close');
        },
        checks: [
          check('Add a Forced closes check under Start', (c) => over(c) !== null),
          check('ticks: 60', (c) => span(c, over(c)) === 60),
          check('Equals 0', (c) => tests(c.pb, over(c), ['=='], 0)),
          check('Put a Close under it', (c) => out(c) !== null),
        ],
        auto: [
          click(START),
          click(part(FORCED)),
          type(field('ticks'), '60'),
          pick(field('Test'), '=='),
          click(part('Close')),
        ],
      },
    ),
    runStep('wv-run', 'Run it', 'The bot waits for each wave to stop before it trades. Press Run session.'),
    look(
      'wv-band',
      'Bought after the wave',
      'Paused just after the bot bought. The two dark bands on the chart are the wave, in two legs: longs being closed by force, and their selling pushing the price down. The bot waited until the second leg had stopped.',
      {
        where: PIT,
        target: '.chart-cell',
        pit: {
          at: (c) => {
            const t = turnAt(c, 0, 1);
            return t === null ? null : t + 2;
          },
        },
      },
    ),
    endStep('wv-end', 'Set the speed to 1000× and press Play. The results open when the session ends.'),
    resultStep(
      'wv-result',
      'What came back',
      'The bot earned on what came back after each wave, with no forced close. On these practice days a wave gives back about half its move once it stops. A real market makes no such promise: there, a fall can go on.',
      '.res-bridge',
    ),
  ],
};
