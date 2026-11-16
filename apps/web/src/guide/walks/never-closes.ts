/**
 * Crypto level 1: a market that never shuts. The starter buys bitcoin once and holds it, and with no
 * closing bell to end the trade it gives the whole rise back. The hints give it a rule for getting in and
 * one for getting out, both on the price against its average, and the fund they end with earns every
 * star. They also say what the crypto campaign is, since there is no coin tutorial.
 */
import { checksOn, endStep, resultStep, runStep, tk, turnAt } from '../coinkit.ts';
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
import { findAct, findIf, isChild, noteOf, tests } from '../q.ts';
import type { Ctx, Walk } from '../types.ts';

const ABOVE = ['>', '>='];
const BELOW = ['<', '<='];
const AVERAGE = 'Distance from average';

/** The checks on the price against its average that hang from Start: the way in, then the way out. */
const average = (c: Ctx) => checksOn(c.pb, 'ma_dist').filter((id) => isChild(c.pb, c.pb.root, id));
const into = (c: Ctx) => average(c)[0] ?? null;
const outOf = (c: Ctx) => average(c)[1] ?? null;
/** The starter's check on the position, and the Close of the way out. */
const held = (c: Ctx) => findIf(c.pb, 'position');
const sold = (c: Ctx) => findAct(c.pb, 'close', () => true);

export const walk: Walk = {
  id: 'never-closes',
  kind: 'hints',
  unit: 6,
  title: 'Your own way out',
  blurb: 'Give a bot on a market that never shuts its own rules for getting in and getting out.',
  minutes: 5,
  levelId: 'C1',
  covers: ['campaign.market', 'fund.account', 'ticket.sensor', 'ticket.test', 'action.close', 'pit.results'],
  steps: [
    look(
      'nc-coins',
      'The crypto campaign',
      'This is the crypto campaign: six levels on coin markets, numbered from 1 like the stock campaign’s. The Campaign list on the main menu switches between Stocks and Crypto. A coin market never shuts. There is no opening bell and no closing bell: the session simply ends.',
      { where: board(), target: '.mission-text' },
    ),
    look(
      'nc-hold',
      'It buys once and holds',
      'The starter buys bitcoin when it holds none, on Spot: with its own money, and long only. Then it holds. Bitcoin rises through the first part of this session and falls back further than it rose. No bell closes the trade, so the bot gives the whole rise back.',
      { target: '.playbook .tree-canvas' },
    ),
    task(
      'nc-trend',
      'Buy only while it rises',
      'Click Start, then Distance from average in the parts list. It reads how far the price is from its average over the last 60 ticks. Set the new ticket’s Value to 10: it passes while the price is 10 basis points, or 0.1%, above that average.',
      {
        target: (c) => {
          const id = into(c);
          if (!id) return c.s.selected === c.pb.root ? part(AVERAGE) : START;
          return c.s.selected === id ? field('Value') : tk(id);
        },
        checks: [
          check('Add a Distance from average check under Start', (c) => into(c) !== null),
          check('Value: 10', (c) => tests(c.pb, into(c), ABOVE, 10)),
        ],
        auto: [click(START), click(part(AVERAGE)), type(field('Value'), '10')],
      },
    ),
    task(
      'nc-nest',
      'Put the buy under it',
      'Drag the “Position = 0%” ticket onto the new Distance from average ticket. The buy goes with it, so the bot now buys only while the price is above its average.',
      {
        target: (c) => tk(held(c)),
        tag: 'Drag this onto Distance from average',
        checks: [
          check('The Position check hangs under Distance from average', (c) =>
            isChild(c.pb, into(c), held(c)),
          ),
        ],
        auto: [drag(ticket('Position = 0%'), ticket(AVERAGE), 'into')],
      },
    ),
    task(
      'nc-fill',
      'Buy until the account is full',
      'A Take fills only what is offered at the Street price on that tick, so one buy fills part of the account. Select the Position ticket. Set its Test to “is below”, its Value to 100 and its Note to “buy until full”: the bot now buys on every tick until the account is full.',
      {
        target: (c) => {
          const id = held(c);
          if (c.s.selected !== id) return tk(id);
          if (!tests(c.pb, id, BELOW)) return field('Test');
          return tests(c.pb, id, BELOW, 100) ? field('Note') : field('Value');
        },
        checks: [
          check('Test: is below', (c) => tests(c.pb, held(c), BELOW)),
          check('Value: 100', (c) => tests(c.pb, held(c), BELOW, 100)),
          check('Note: buy until full', (c) => noteOf(c.pb, held(c)) === 'buy until full'),
        ],
        auto: [
          click(ticket('Position')),
          pick(field('Test'), '<'),
          type(field('Value'), '100'),
          type(field('Note'), 'buy until full'),
        ],
      },
    ),
    task(
      'nc-exit',
      'A rule for getting out',
      'Click Start, then Distance from average again. Set this one’s Test to “is below” and its Value to -10: it passes once the price has fallen 0.1% under its average.',
      {
        target: (c) => {
          const id = outOf(c);
          if (!id) return c.s.selected === c.pb.root ? part(AVERAGE) : START;
          if (c.s.selected !== id) return tk(id);
          return tests(c.pb, id, BELOW) ? field('Value') : field('Test');
        },
        checks: [
          check('Add a second Distance from average check under Start', (c) => outOf(c) !== null),
          check('Test: is below', (c) => tests(c.pb, outOf(c), BELOW)),
          check('Value: -10', (c) => tests(c.pb, outOf(c), BELOW, -10)),
        ],
        auto: [click(START), click(part(AVERAGE)), pick(field('Test'), '<'), type(field('Value'), '-10')],
      },
    ),
    task(
      'nc-close',
      'Sell it all',
      'With that ticket selected, click Close in the parts list. When the price turns down, the bot sells everything it holds, without waiting for a bell that never comes.',
      {
        target: (c) => (c.s.selected === outOf(c) ? part('Close') : tk(outOf(c))),
        checks: [check('Put a Close under the second check', (c) => isChild(c.pb, outOf(c), sold(c)))],
        auto: [click(ticket(`${AVERAGE} (60t) < -10bp`)), click(part('Close'))],
      },
    ),
    runStep('nc-run', 'Run it', 'The bot has a way in and a way out. Press Run session.'),
    look(
      'nc-out',
      'Out when it turns',
      'Paused where the bot sold. It bought while bitcoin was above its average and sold when the price fell under it, so it kept most of the rise.',
      { where: PIT, target: '.chart-cell', pit: { at: (c) => turnAt(c, 0, 0, 150) } },
    ),
    endStep(
      'nc-end',
      'Set the speed to 1000× and press Play. The results open when the session ends: whatever the bot still holds then is sold at the Street’s price.',
    ),
    resultStep(
      'nc-fees',
      'What trading cost',
      'Fees, in “Where your P&L came from”, is what taking cost: 0.03% of the value of every trade. An order that waits in the book and is filled pays nothing. A bot that trades too often here pays for it.',
      '.res-bridge',
    ),
  ],
};
