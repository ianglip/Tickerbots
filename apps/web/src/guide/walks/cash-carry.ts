/**
 * Crypto level 4: cash and carry. One bot holds bitcoin on Spot, the other sells the perpetual short
 * against it, and the fund is paid the funding. On isolated margin the short is closed by force when the
 * price jumps; on cross margin the whole account stands behind it. Both bots then trade only while the
 * rate pays the short, so the days it does not are left alone. The fund earns every star.
 */

import { botOf, checksOn, endStep, margin, pbOf, resultStep, runStep, tk } from '../coinkit.ts';
import { botTab } from '../deskkit.ts';
import { board, check, click, drag, look, PIT, part, START, task, ticket } from '../kit.ts';
import { findIf, isChild, tests } from '../q.ts';
import type { Ctx, Walk } from '../types.ts';

const ABOVE = ['>', '>='];
const RATE = 'Funding rate';
const COIN = 0;
const PERP = 1;
/** Just after the price has jumped, with the forced buying that came with it marked on the chart. */
const JUMP = 275;
/** The bot the pit's panels follow. */
const FOLLOWED = '.trace-bots button[aria-pressed="true"]';

const onBoard = (c: Ctx, bot: number) => c.s.screen === 'workshop' && !c.s.deskOpen && c.s.bot === bot;
/** A bot's check on the funding rate under Start, and its starter's check on the position. */
const rate = (c: Ctx, bot: number) => {
  const pb = pbOf(c, bot);
  return checksOn(pb, 'funding').find((id) => isChild(pb, pb.root, id)) ?? null;
};
const held = (c: Ctx, bot: number) => findIf(pbOf(c, bot), 'position');
/** A funding check that passes while longs pay shorts, with the starter's rule under it. */
const gated = (c: Ctx, bot: number) => isChild(pbOf(c, bot), rate(c, bot), held(c, bot));

/** Add a Funding rate check under Start, on the board that is open. */
function addRate(id: string, bot: number, body: string) {
  return task(id, 'Only while funding pays', body, {
    where: board(bot),
    target: (c) => {
      const at = rate(c, bot);
      if (at) return tk(at);
      return c.s.selected === c.pb.root ? part(RATE) : START;
    },
    checks: [
      check('Add a Funding rate check under Start', (c) => rate(c, bot) !== null),
      check('Funding rate is above 0', (c) => tests(pbOf(c, bot), rate(c, bot), ABOVE, 0)),
    ],
    auto: [click(START), click(part(RATE))],
  });
}

/** Drag the starter's rule onto that check. */
function nest(id: string, bot: number, says: string, body: string) {
  return task(id, 'Put the trade under it', body, {
    target: (c) => tk(held(c, bot)),
    tag: 'Drag this onto Funding rate',
    checks: [check(`The “${says}” check hangs under Funding rate`, (c) => gated(c, bot))],
    auto: [drag(ticket(says), ticket(RATE), 'into')],
  });
}

export const walk: Walk = {
  id: 'cash-carry',
  kind: 'hints',
  unit: 6,
  title: 'Hold it, and sell it short',
  blurb:
    'Hold a coin against a short on its perpetual, give the short cross margin, and trade only while funding pays.',
  minutes: 6,
  levelId: 'C4',
  covers: ['fund.tabs', 'fund.account', 'fund.margin', 'board.drag', 'pit.fund', 'pit.results'],
  steps: [
    look(
      'cy-pair',
      'A coin, and a short against it',
      'Two bots trade bitcoin. Coin holds the coin, on Spot. Perpetual sells the same amount of the perpetual short. When the price moves, one gains what the other loses, and while the funding rate is above zero the short is paid. On these practice days the rate follows the day’s script. A real market makes no such promise.',
      { where: board(COIN), target: '.fund-tabs' },
    ),
    task(
      'cy-perp',
      'Open the Perpetual',
      'Press the Perpetual tab. Each bot has a board of its own, and settings of its own.',
      {
        target: botTab(2),
        tag: 'Press this',
        checks: [check('Open the Perpetual’s board', (c) => onBoard(c, PERP))],
        auto: [click(botTab(2))],
      },
    ),
    look(
      'cy-isolated',
      'Only its margin stands behind it',
      'The short is on 20× and isolated margin: only the margin set aside for it, a twentieth of the position, stands behind it. A rise of about 4.5% closes it by force. In this session the price jumps 6%, and the coin is left with nothing against it.',
      { where: board(PERP), target: '.trade-type' },
    ),
    task(
      'cy-cross',
      'Cross margin',
      'Press Cross. On cross margin the bot’s whole account stands behind its position. This short is only as big as the account, so the price would have to nearly double to close it by force.',
      {
        target: margin('Cross'),
        tag: 'Press this',
        checks: [check('Margin: cross', (c) => botOf(c, PERP)?.margin === 'cross')],
        auto: [click(margin('Cross'))],
      },
    ),
    addRate(
      'cy-rate',
      PERP,
      'Click Start, then Funding rate, under Check the coin market. The new ticket passes while the rate is above zero: while longs pay shorts.',
    ),
    nest(
      'cy-nest',
      PERP,
      'Position > -5%',
      'Drag the “Position > -5%” ticket onto the Funding rate ticket. The Perpetual now sells short only while the short is paid.',
    ),
    task(
      'cy-coin',
      'Now the Coin',
      'Press the Coin tab. The coin should be held only while the short is on beside it.',
      {
        target: botTab(1),
        tag: 'Press this',
        checks: [check('Open the Coin’s board', (c) => onBoard(c, COIN))],
        auto: [click(botTab(1))],
      },
    ),
    addRate(
      'cy-rate2',
      COIN,
      'Click Start, then Funding rate. The Coin reads the same rate as the Perpetual.',
    ),
    nest(
      'cy-nest2',
      COIN,
      'Position < 100%',
      'Drag the “Position < 100%” ticket onto the Funding rate ticket. On a day the rate is below zero, neither bot trades.',
    ),
    runStep('cy-run', 'Run the fund', 'Press Run session. Both bots trade the same session, as one fund.'),
    look(
      'cy-jump',
      'The jump',
      'Paused just after the price jumped 6%. The band marked Forced buying is other traders’ shorts being closed by force, and their buying pushed the price further. The Coin gained about what the Perpetual’s short lost.',
      { where: PIT, target: '.chart-cell', pit: { at: JUMP } },
    ),
    task(
      'cy-follow',
      'Follow the Perpetual',
      'The panels follow one bot at a time. Press Perpetual, beside Decision, to see the short.',
      {
        target: '.trace-bots',
        pit: { at: JUMP },
        checks: [check('Follow the Perpetual', (c) => c.el(FOLLOWED)?.textContent === 'Perpetual')],
        auto: [click('text:Perpetual@.trace-bots')],
      },
    ),
    look(
      'cy-room',
      'Still standing',
      'The Perpetual is still short, with plenty of room before a forced close: on cross margin the whole account stands behind its short. On isolated margin at 20×, this jump closed it by force.',
      { target: '.hud-bottom', pit: { at: JUMP } },
    ),
    endStep('cy-end', 'Set the speed to 1000× and press Play. The results open when the session ends.'),
    resultStep(
      'cy-result',
      'Paid, and hedged',
      'Your fund’s report shows each bot. One gained about what the other lost, and funding paid the short: that is the fund’s profit. On these practice days the funding rate follows the day’s script. A real market makes no such promise.',
      '.res-fund',
    ),
  ],
};
