/**
 * Lesson 3: rearrange a bot quickly. It starts from the first lesson's bot with its rules tangled, and
 * untangles it with everything that moves a ticket: the right-click menu, dragging, the keyboard, copy
 * and paste, duplicate, and undo. It ends with a stop, a rule that takes a profit, and one buy at the bell.
 */
import { asLoadout } from '@tb/content';
import { act, playbook, when } from '@tb/playbook';
import {
  board,
  check,
  click,
  drag,
  field,
  look,
  menu,
  PIT,
  PLAYING,
  part,
  press,
  RUN,
  task,
  ticket,
  type,
  until,
} from '../kit.ts';
import { count, findAct, findIf, isChild, priority, tests, tickets } from '../q.ts';
import type { Ctx, Walk } from '../types.ts';

/** The first lesson's bot, put together badly: the stop is trapped under the bell, and a Hold trails behind. */
const BOT = playbook('L1-tangled', 'Bell buyer', 'scalper', [
  when(
    'clock',
    '==',
    '0',
    [
      act('take', { side: 'buy', size: '5' }),
      when('upnl', '<', '-20', [act('close')], { note: 'stop: sell if the loss passes 20 bp' }),
    ],
    { note: 'buy at the bell' },
  ),
  act('hold'),
]);

const BELOW = ['<', '<='];
const ABOVE = ['>', '>='];
/** The ticket for the rule that takes a profit, wherever it stands. */
const WIN = 'ticket:Open P&L > ';
const STOP = 'ticket:Open P&L < ';

const picked = (c: Ctx) => (c.s.selected ? c.pb.nodes[c.s.selected] : undefined);
const stop = (c: Ctx) => findIf(c.pb, 'upnl', (n) => BELOW.includes(n.op));
/** Every check that fires on a profit: the rule that takes a profit, and any copy of it. */
const wins = (c: Ctx) =>
  tickets(c.pb)
    .filter(([, n]) => n.kind === 'if' && n.s.id === 'upnl' && ABOVE.includes(n.op))
    .map(([id]) => id);
const hold = (c: Ctx) => findAct(c.pb, 'hold');
const atStart = (c: Ctx, id: string | null) => isChild(c.pb, c.pb.root, id);
/** True when a Close action hangs directly under the ticket. */
function closes(c: Ctx, id: string): boolean {
  const n = c.pb.nodes[id];
  if (!n || !('ch' in n)) return false;
  return n.ch.some((k) => {
    const kid = c.pb.nodes[k];
    return kid?.kind === 'act' && kid.a === 'close';
  });
}
const menuOpen = (c: Ctx) => c.el('.menu') !== null;
const UNDO = 'text:Undo@.board-tools';
const REDO = 'text:Redo@.board-tools';
/**
 * A button of the board's tools is switched off: Undo or Redo with nothing in the board's history. A
 * lesson picked up at one of these steps, or reached from the list of steps, has no history at all.
 */
const spent = (at: string) => (c: Ctx) => (c.el(at) as HTMLButtonElement | null)?.disabled === true;
/** Nothing to redo, and the Hold ticket still on the board: it has to go the way it first went. */
const noRedo = (c: Ctx) => spent(REDO)(c) && hold(c) !== null;
/** One of the rules that take a profit is the selected ticket. */
const onWin = (c: Ctx) => c.s.selected !== null && wins(c).includes(c.s.selected);
const byId = (id: string) => `.playbook .tree-canvas .ticket[data-id="${id}"]`;

/**
 * The board says "Copied 1 ticket" for a few seconds and keeps no other trace of a copy, so the copy
 * step remembers having seen it: its ring moves from the ticket to copy to the one to paste under.
 */
let copied = false;
function sawCopy(c: Ctx): boolean {
  if (/^(Copied|Cut) /.test(c.el('.playbook .share-note')?.textContent ?? '')) copied = true;
  return copied;
}

export const walk: Walk = {
  id: 'edit-faster',
  kind: 'tutorial',
  unit: 1,
  title: 'Edit faster',
  blurb: 'Rearrange a bot quickly: drag tickets, use the right-click menu, copy, undo, and the keyboard.',
  minutes: 5,
  levelId: 'L1',
  start: (lv) => asLoadout(lv, BOT),
  covers: [
    'board.menu',
    'board.nest',
    'board.drag',
    'board.delete',
    'action.hold',
    'board.undo',
    'board.copy',
    'board.duplicate',
  ],
  steps: [
    look(
      'ef-tangle',
      'A bot in the wrong order',
      'This is the first lesson’s bot, put together badly. The stop hangs under the Clock check, so the bot only reads it at the opening bell, when there is nothing to lose yet. This lesson is about moving tickets around.',
      "Same bot, built badly. The stop hangs under the clock, so it's only read at the bell. | Let's move some tickets.",
      { where: board(), target: '.playbook .tree-canvas' },
    ),
    task(
      'ef-out',
      'Move the stop out a level',
      'Right-click the Open P&L ticket: its menu holds every move a ticket can make. Choose Move out a level, and the stop becomes a rule of its own, read on every tick. Move under the ticket before does the opposite.',
      'Right-click the stop. Every move a ticket can make is in that menu. | Choose, move out a level.',
      {
        target: (c) => (menuOpen(c) ? 'text:Move out a level@.menu' : STOP),
        tag: (c) => (menuOpen(c) ? null : 'Right-click this'),
        checks: [check('Move the stop out a level', (c) => atStart(c, stop(c)))],
        auto: [menu(STOP, 'Move out a level')],
      },
    ),
    task(
      'ef-drag',
      'Drag it to the front',
      'A stop belongs first in line. Press on the Open P&L ticket, carry it to the left of the Clock ticket, and let go when the slot lights up. Whatever hangs under a ticket travels with it.',
      'A stop comes first. Press on it, carry it left of the clock, and let go when the slot lights up.',
      {
        target: STOP,
        tag: 'Drag this to the left',
        checks: [check('The stop is ticket 1', (c) => atStart(c, stop(c)) && priority(c.pb, stop(c)) === 1)],
        auto: [drag(STOP, ticket('Clock'), 'before')],
      },
    ),
    task(
      'ef-delete',
      'Delete a ticket',
      'Hold means: do nothing this tick. As the last ticket it changes nothing, because a bot that reaches no action waits anyway. Click the Hold ticket and press the Delete key.',
      'Hold means, do nothing this tick. As the last ticket, it changes nothing. | Click it, and press delete.',
      {
        target: ticket('Hold'),
        tag: (c) => (c.s.selected !== null && c.s.selected === hold(c) ? 'Press Delete' : 'Click this'),
        checks: [check('Delete the Hold ticket', (c) => hold(c) === null)],
        auto: [click(ticket('Hold')), press('Delete', { at: ticket('Hold') })],
      },
    ),
    task(
      'ef-undo',
      'Undo it',
      'Changed your mind? Press Ctrl+Z, or the bent arrow above the board. Every edit can be taken back, one step at a time.',
      'Changed your mind? Control Z. | Every edit can be taken back, one step at a time.',
      {
        target: UNDO,
        // With no history there is nothing to undo: the step is passed over.
        skip: spent(UNDO),
        checks: [check('Bring the Hold ticket back', (c) => hold(c) !== null)],
        auto: [click(UNDO)],
        also: ['key:Ctrl+Z'],
      },
    ),
    task(
      'ef-redo',
      'And redo it',
      'The arrow beside it is Redo: it puts back what Undo took away. Press it, or Ctrl+Shift+Z, and the Hold ticket is gone again.',
      'The arrow beside it puts back what undo took away. Press it, and the hold is gone again.',
      {
        // With no history the Hold ticket is deleted from its own menu instead, so the bot is the one
        // the rest of the lesson builds on. With no Hold ticket either, there is nothing left to do.
        target: (c) => (!noRedo(c) ? REDO : menuOpen(c) ? 'text:Delete@.menu' : ticket('Hold')),
        tag: (c) => (noRedo(c) && !menuOpen(c) ? 'Right-click this' : null),
        skip: (c) => spent(REDO)(c) && hold(c) === null,
        checks: [check('Redo the delete', (c) => hold(c) === null)],
        auto: [click(REDO, (c) => !spent(REDO)(c)), menu(ticket('Hold'), 'Delete', (c) => hold(c) !== null)],
        also: ['key:Ctrl+Shift+Z', 'key:Ctrl+Y'],
      },
    ),
    task(
      'ef-part',
      'Drag a part onto the board',
      'Now a rule to take a profit. Drag Open P&L from the parts list to the slot just after the stop. It arrives reading “Open P&L > 0bp”. Set its Value to 50: a profit of half a percent.',
      'Now a rule to take a profit. Drag open P and L from your parts, to the slot after the stop. | Then make its value fifty.',
      {
        target: (c) => {
          if (wins(c).length === 0) return part('Open P&L');
          return c.s.selected !== null && wins(c).includes(c.s.selected) ? field('Value') : WIN;
        },
        tag: (c) => (wins(c).length === 0 ? 'Drag this to the board' : null),
        checks: [
          check('Drop an Open P&L check beside the stop', (c) => wins(c).some((id) => atStart(c, id))),
          check('Set its value to 50', (c) => wins(c).some((id) => tests(c.pb, id, ABOVE, 50))),
        ],
        auto: [drag(part('Open P&L'), STOP, 'after'), type(field('Value'), '50')],
      },
    ),
    task(
      'ef-copy',
      'Copy an action across',
      'The new check has nothing under it yet. Click the Close ticket under the stop and press Ctrl+C. Then click the new check and press Ctrl+V: a copy of Close lands under it.',
      'It has nothing under it yet. Click the close ticket. Control C. | Click the new check. Control V.',
      {
        enter: () => {
          copied = false;
        },
        // First the ticket to copy, then, once the board says it was copied, the one to paste under.
        target: (c) => (sawCopy(c) ? WIN : ticket('Close')),
        tag: (c) => {
          if (sawCopy(c)) return wins(c).includes(c.s.selected ?? '') ? 'Ctrl+V' : 'Click this';
          return picked(c)?.kind === 'act' ? 'Ctrl+C' : 'Click this';
        },
        checks: [
          check('Put a copy of Close under the new check', (c) => wins(c).some((id) => closes(c, id))),
        ],
        auto: [
          click(ticket('Close')),
          press('c', { ctrl: true, at: ticket('Close') }),
          click(WIN),
          press('v', { ctrl: true, at: WIN }),
        ],
      },
    ),
    task(
      'ef-dup',
      'Duplicate a whole rule',
      'Ctrl+D copies a ticket with everything under it, and puts the copy right beside it. Click the Open P&L > 50bp ticket and press Ctrl+D.',
      'Control D copies a ticket, and everything under it. | Try it on the new rule.',
      {
        target: WIN,
        tag: (c) => (wins(c).includes(c.s.selected ?? '') ? 'Ctrl+D' : 'Click this'),
        checks: [check('Duplicate the new rule', (c) => wins(c).length >= 2)],
        auto: [click(WIN), press('d', { ctrl: true, at: WIN })],
      },
    ),
    look(
      'ef-budget',
      'Too many tickets',
      'The copy took two more slots. That makes 8 tickets, and this level allows 6. The line under Run session says what stops the bot from running. Something has to go.',
      "Eight tickets. This level allows six. | The bot can't run until something goes.",
      { target: '.mission-run' },
    ),
    task(
      'ef-cut',
      'Cut the copy out',
      'Click one of the two matching Open P&L > 50bp tickets and press Ctrl+X. Cut takes a ticket off the board, with everything under it, and keeps it ready to paste somewhere else.',
      'Click one of the two copies. Control X. | Cut takes it off the board, and keeps it ready to paste.',
      {
        // The copy is still selected when the step begins: the ring stays on whichever twin is.
        target: (c) => (onWin(c) ? byId(c.s.selected!) : WIN),
        tag: (c) => (onWin(c) ? 'Ctrl+X' : 'Click this'),
        checks: [
          check(
            'One copy is gone, and the bot fits its slots',
            (c) => wins(c).length === 1 && count(c.pb) <= 6,
          ),
        ],
        auto: [click(WIN, (c) => !onWin(c)), press('x', { ctrl: true })],
      },
    ),
    task(
      'ef-run',
      'Run it',
      'Six tickets, in the right order: a stop, a rule that takes a profit, and one buy at the bell. Every move in this lesson is in the right-click menu too, with its shortcut beside it. Press Run session.',
      'A stop, a rule that takes a profit, and one buy at the bell. | Run it.',
      {
        target: RUN,
        tag: 'Press this',
        checks: [check('Run the session', (c) => c.s.run?.levelId === 'L1' && c.s.screen === 'arena')],
        auto: [click(RUN), until('.pit')],
      },
    ),
    look(
      'ef-done',
      'Moved, copied, cut and undone',
      'The bot trades as before, and now it takes a profit at 50 bp. You moved, copied, cut and undid tickets without building any of them twice. The next lesson covers the board’s own tools: muting, folding, zoom, versions and sharing.',
      "There it goes. | You moved, copied, cut and undid tickets. Next, the board's own tools.",
      { where: PIT, pit: PLAYING, next: 'Finish' },
    ),
  ],
};
