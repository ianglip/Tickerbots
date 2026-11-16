/**
 * Lesson 1: build a bot that buys at the bell and sells when the loss gets deep. It starts from the
 * level's own starter and ends with a bot that earns all three stars of level 1.
 */
import {
  board,
  check,
  click,
  field,
  hover,
  look,
  menu,
  menuOpen,
  once,
  PIT,
  PLAYS_OUT,
  part,
  pick,
  RUN,
  START,
  scene,
  task,
  ticket,
  type,
  until,
} from '../kit.ts';
import { amount, findAct, findIf, isChild, noteOf, priority, tests, value } from '../q.ts';
import type { Ctx, Walk } from '../types.ts';

const BELOW = ['<', '<='];
/** The first market word in the step's own words, on the lesson's strip. */
const WORD = '.coach .coach-body .term';
const picked = (c: Ctx) => (c.s.selected ? c.pb.nodes[c.s.selected] : undefined);
const stop = (c: Ctx) => findIf(c.pb, 'upnl');
/** The Take ticket the player is working on: the selected one, or the first on the board. */
const take = (c: Ctx) => {
  const n = picked(c);
  return n?.kind === 'act' && n.a === 'take' ? c.s.selected : findAct(c.pb, 'take');
};
/** A check on the clock that is only true around the opening bell. */
const bell = (c: Ctx) =>
  findIf(
    c.pb,
    'clock',
    (n) => (n.op === '==' && value(n) === 0) || ((n.op === '<' || n.op === '<=') && value(n) <= 5),
  );

export const walk: Walk = {
  id: 'first-bot',
  kind: 'tutorial',
  unit: 1,
  title: 'Your first bot',
  blurb: 'Build a bot that buys at the opening bell and sells when its loss passes a limit you set.',
  minutes: 5,
  levelId: 'L1',
  covers: [
    'help.words',
    'help.read',
    'board.select',
    'board.add',
    'board.order',
    'ticket.sensor',
    'ticket.test',
    'ticket.value',
    'ticket.note',
    'action.close',
    'mission.stars',
    'mission.slots',
    'analyst',
    'run',
  ],
  steps: [
    scene(
      'fb-welcome',
      'Bots do the trading',
      'In Tickerbots you do not trade by hand. You build a bot, and the bot trades for you on every tick of the session.',
      { next: 'Begin' },
    ),
    scene(
      'fb-pit',
      'A real stock, and rival bots',
      'Your bot trades a market modelled on a real stock, against other bots trading the same stock. The pit is the screen where they trade. This lesson builds your first bot, one ticket at a time.',
      { next: 'Open the workshop' },
    ),
    look(
      'fb-playbook',
      'The playbook',
      'This board is your bot’s playbook: the rules it trades by. On every tick the bot starts at Start, reads its tickets from left to right, and does the first action it reaches.',
      { where: board(), target: '.playbook .tree-canvas' },
    ),
    task(
      'fb-words',
      'Point at a word for its meaning',
      'Any word with a dotted line under it is a market word. Point at one, such as “tick” in this sentence, and a card says what it means in plain English.',
      {
        target: WORD,
        tag: 'Point here',
        checks: [once('Point at an underlined word', (c) => c.el('.tip-card') !== null)],
        auto: [hover(WORD)],
      },
    ),
    look(
      'fb-read',
      'Hear a step read aloud',
      'The speaker before each step’s title reads that step aloud, in an AI-generated voice. Nothing plays unless you ask: click it to listen, and click it again to stop.',
      { target: '.coach .read-aloud-btn' },
    ),
    task(
      'fb-select',
      'Pick a ticket',
      'Click the pale ticket that says Position = 0%. A pale ticket is a check: what hangs under it only counts while the check is true.',
      {
        target: ticket('Position'),
        tag: 'Click this',
        checks: [check('Select the check', (c) => picked(c)?.kind === 'if')],
        auto: [click(ticket('Position'))],
      },
    ),
    look(
      'fb-sentence',
      'The ticket editor',
      'The editor under the board shows the selected ticket as a sentence you can change: a sensor, a test and a value. This one says “if my position is zero”, so the bot buys whenever it holds nothing.',
      { target: '.inspector' },
    ),
    task(
      'fb-size',
      'Buy a smaller position',
      'Now click the yellow ticket under it. Yellow tickets are actions. This one buys 25% of what the bot is allowed to hold. A big position wins big and loses big: set its size to 5.',
      {
        target: (c) => (picked(c)?.kind === 'act' ? field('size') : ticket('Take')),
        tag: (c) => (picked(c)?.kind === 'act' ? 'Type 5' : 'Click this'),
        checks: [
          once('Select the Take ticket', (c) => picked(c)?.kind === 'act'),
          check('Set its size to 5', (c) => amount(c.pb, take(c), 'size') === 5),
        ],
        auto: [click(ticket('Take')), type(field('size'), '5')],
      },
    ),
    task(
      'fb-stop-add',
      'Add a loss check',
      'Click Start, then click Open P&L in the parts list on the left. Open P&L is the profit or loss on what the bot holds right now. A new check lands on the board.',
      {
        target: (c) => (c.s.selected === c.pb.root ? part('Open P&L') : START),
        tag: (c) => (c.s.selected === c.pb.root ? 'Then this' : 'Click Start'),
        checks: [check('Add an Open P&L check', (c) => stop(c) !== null)],
        auto: [click(START), click(part('Open P&L'))],
      },
    ),
    task(
      'fb-stop-set',
      'Make it a loss limit',
      'The new ticket is selected. Set its Test to “is below” and its Value to -20. It now reads: if my open loss is worse than 20 bp, which is 0.2%.',
      {
        target: (c) => {
          if (c.s.selected !== stop(c)) return ticket('Open P&L');
          return tests(c.pb, stop(c), BELOW) ? field('Value') : field('Test');
        },
        checks: [
          check('Test: is below', (c) => tests(c.pb, stop(c), BELOW)),
          check('Value: -20', (c) => tests(c.pb, stop(c), BELOW, -20)),
        ],
        auto: [click(ticket('Open P&L')), pick(field('Test'), '<'), type(field('Value'), '-20')],
      },
    ),
    task(
      'fb-stop-act',
      'Give the check an action',
      'A check does nothing by itself. With the Open P&L ticket selected, click Close in the parts list. Close sells everything the bot holds.',
      {
        target: (c) => (c.s.selected === stop(c) ? part('Close') : ticket('Open P&L')),
        checks: [
          check('Put Close under the Open P&L check', (c) => isChild(c.pb, stop(c), findAct(c.pb, 'close'))),
        ],
        auto: [click(ticket('Open P&L')), click(part('Close'))],
      },
    ),
    task(
      'fb-stop-first',
      'Put the stop first',
      'The number on a ticket is its priority: the bot reads ticket 1 first. A stop belongs in front of everything else. Right-click the Open P&L ticket: its menu holds every move a ticket can make. Choose Move earlier.',
      {
        target: (c) => (menuOpen(c) ? 'text:Move earlier@.menu' : ticket('Open P&L')),
        tag: (c) => (menuOpen(c) ? null : 'Right-click this'),
        checks: [check('Open P&L is ticket 1', (c) => priority(c.pb, stop(c)) === 1)],
        auto: [menu(ticket('Open P&L'), 'Move earlier')],
      },
    ),
    task(
      'fb-bell',
      'Buy once, at the bell',
      'One problem is left. After the stop sells, the bot holds nothing, so “Position = 0%” buys straight back. Select that ticket and change its Sensor to Clock. Clock = 0 is the opening bell, and no other tick.',
      {
        target: (c) =>
          picked(c)?.kind === 'if' && c.s.selected !== stop(c) ? field('Sensor') : ticket('Position'),
        checks: [check('The Take ticket hangs under a Clock check', (c) => isChild(c.pb, bell(c), take(c)))],
        auto: [click(ticket('Position')), pick(field('Sensor'), 'clock')],
      },
    ),
    task(
      'fb-note',
      'Leave yourself a note',
      'That ticket still carries its old note, “if flat, buy”. Every ticket has a Note field. Type what this one is for now, such as “buy at the bell”. Notes are for you: the bot never reads them.',
      {
        target: (c) => (c.s.selected === bell(c) ? field('Note') : ticket('Clock')),
        checks: [
          check('Write a new note on the Clock ticket', (c) => {
            const text = noteOf(c.pb, bell(c)).trim();
            return text.length > 2 && text !== 'if flat, buy';
          }),
        ],
        auto: [click(ticket('Clock')), type(field('Note'), 'buy at the bell')],
      },
    ),
    look(
      'fb-stars',
      'Three stars on every level',
      'Every level has three stars: one for the result, one for how you play, and one for days you have never seen. The mark beside each is a forecast for the bot on the board right now.',
      { target: '.goals' },
    ),
    look(
      'fb-slots',
      'Each ticket uses a slot',
      'Each ticket uses one slot, and this level allows 6. Small bots are easier to read and break less on new days. The second star here asks for 4 tickets or fewer.',
      { target: '.slots-readout' },
    ),
    look(
      'fb-analyst',
      'The analyst tests every edit',
      'After each change the analyst replays your bot on 20 hidden days and says what it found in plain words. Read it before you run.',
      { target: '.analyst' },
    ),
    task('fb-run', 'Run the session', 'The bot is ready. Press Run session to send it into the pit.', {
      target: RUN,
      tag: 'Press this',
      checks: [check('Run the session', (c) => c.s.run?.levelId === 'L1' && c.s.screen === 'arena')],
      auto: [click(RUN), until('.pit')],
    }),
    look(
      'fb-done',
      'Your bot is trading',
      'This is the pit, and the gold lane is yours. Let it play to the closing bell and the results will show your stars. The next lesson, Watch it trade, shows how to read everything on this screen.',
      { where: PIT, pit: PLAYS_OUT, next: 'Finish' },
    ),
  ],
};
