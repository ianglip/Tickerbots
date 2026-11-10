/**
 * Lesson 4: the board itself. Nothing new is built: the bot from the last lesson is muted, folded,
 * zoomed, saved as a part, reset, brought back, shared as a code and given a name, so the player has
 * used every option the board and its menus offer.
 */
import { asLoadout } from '@tb/content';
import { act, nodeCount, playbook, when } from '@tb/playbook';
import { versionsOf } from '../../store.ts';
import {
  board,
  boardMenu,
  check,
  click,
  closeMenu,
  field,
  look,
  menu,
  once,
  PIT,
  press,
  RUN,
  START,
  task,
  tick,
  type,
  until,
  wait,
} from '../kit.ts';
import { findIf, muted, tickets } from '../q.ts';
import type { Ctx, Walk } from '../types.ts';

/** The bot the last lesson ends with: a stop, a rule that banks a win, and one buy at the bell. */
const BOT = playbook('L1-banker', 'Bell buyer', 'scalper', [
  when('upnl', '<', '-20', [act('close')], { note: 'stop: sell if the loss passes 20 bp' }),
  when('upnl', '>', '50', [act('close')], { note: 'bank a win at 50 bp' }),
  when('clock', '==', '0', [act('take', { side: 'buy', size: '5' })], { note: 'buy at the bell' }),
]);

/**
 * The share code of that bot, for "Show me" to paste where the player pastes their own
 * (`toShareCode(BOT)`, from editor/share.ts).
 */
const CODE =
  'TB1.jdBLasMwEAbgq4h_rUDsxFmIpouue4PShSwrRFiVREZuSY3vXkYOdQwt7UZiHsx8zIh3qErCdVB4rjatDr29QCLoNwuFJ-u9aIdryRlPUCCjfSrxJcYMNX8SIXaWoMZbekTvQreUzRnqBaHizh0_DV4nyYml1Z0gUWYUz5CCxyQRExQeeOG5FA0UNvWWSyFmZlKOSQlirDuJfLbCRyKRNJElUW9FmxZCPS-u7xZrw0QNBeMj2TJ590_Y4xrW3Lv4nEKLDxeEzqJZO_azY_-Ho_ndYXw0_TfkeFxLVpDhygK-TGu9XxCHGXH4EZF1byGRuEiuuw1igvvkoME0TdMX';

const STOP = 'ticket:Open P&L < ';
const WIN = 'ticket:Open P&L > ';
const BOARD_MENU = '.board-menu-btn';
const OPTIONS = 'button[aria-label="Options"]';
/** The newest of the player's own parts: the one this lesson has them save. */
const MY_PART = '.parts .part-group[aria-label="My parts"] li:last-child .part';
const BRIEF = 'text:Mission brief@.mission';

const stop = (c: Ctx) => findIf(c.pb, 'upnl', (n) => n.op === '<' || n.op === '<=');
const win = (c: Ctx) => findIf(c.pb, 'upnl', (n) => n.op === '>' || n.op === '>=');
const bell = (c: Ctx) => findIf(c.pb, 'clock');
const menuOpen = (c: Ctx) => c.el('.menu') !== null;
/** What the board's status line says: "Share code copied.", "Imported.", and so on. */
const said = (c: Ctx) => c.el('.playbook .share-note')?.textContent ?? '';
const zoom = (s: Ctx['s']) => s.board?.zoom ?? 1;
const compact = (c: Ctx) => c.s.board?.compact === true;
const lifted = (c: Ctx) => c.s.prefs.liftSlots;
const FREE = 'text:Free play, no slot limit@.menu';
/** The newest entry of the Load a version page. */
const NEWEST = '.menu .menu-item:not(.menu-back)';
const saved = (c: Ctx) => versionsOf(c.s).length > versionsOf(c.was).length;
const newest = (c: Ctx) => versionsOf(c.s).at(-1);
const savedPart = (c: Ctx) => c.s.myParts.length > c.was.myParts.length;

/** A Close action hangs directly under the ticket. */
function closes(c: Ctx, id: string | null): boolean {
  const n = id ? c.pb.nodes[id] : undefined;
  if (!n || !('ch' in n)) return false;
  return n.ch.some((k) => {
    const kid = c.pb.nodes[k];
    return kid?.kind === 'act' && kid.a === 'close';
  });
}

/** The zoom at which the whole playbook just fits the board: what the percentage button sets. */
function fitZoom(c: Ctx): number | null {
  const pane = c.el('.playbook .tree-pane');
  const canvas = c.el('.playbook .tree-canvas');
  if (!(pane instanceof HTMLElement) || !(canvas instanceof HTMLElement)) return null;
  const w = Number.parseFloat(canvas.style.width);
  const h = Number.parseFloat(canvas.style.height);
  if (!w || !h) return null;
  const fit = Math.floor(Math.min(pane.clientWidth / w, pane.clientHeight / h) * 20) / 20;
  return Math.max(0.5, Math.min(1.5, fit));
}

/** The name the bot on the board had when the step began. */
function nameWas(c: Ctx): string {
  const space = c.was.walk ? `@${c.was.walk.id}/` : '';
  return c.was.drafts[`${space}${c.was.levelId}`]?.name ?? c.lv.starter.name;
}

export const walk: Walk = {
  id: 'your-board',
  unit: 1,
  title: 'Make the board yours',
  blurb: 'Mute and fold tickets, zoom the board, save parts of your own, name your bot and share it.',
  minutes: 6,
  levelId: 'L1',
  start: (lv) => asLoadout(lv, BOT),
  covers: [
    'ticket.mute',
    'board.fold',
    'board.zoom',
    'board.view',
    'options.open',
    'options.board',
    'board.parts',
    'board.reset',
    'board.versions',
    'board.free',
    'board.share',
    'mission.brief',
    'board.name',
  ],
  steps: [
    task(
      'yb-mute',
      'Mute a rule to test it',
      'What is the rule that banks a win worth? Click the Open P&L > 50bp ticket and tick Muted, in the editor below. A muted ticket stays on the board, but the bot reads past it, and the analyst measures the bot again without it.',
      "What's that second rule worth? Mute it, and find out. | The bot reads straight past a muted ticket.",
      {
        where: board(),
        target: (c) => (c.s.selected !== null && c.s.selected === win(c) ? field('Muted') : WIN),
        tag: (c) => (c.s.selected !== null && c.s.selected === win(c) ? 'Tick this' : 'Click this'),
        checks: [check('Mute the Open P&L > 50bp ticket', (c) => muted(c.pb, win(c)))],
        auto: [click(WIN), tick(field('Muted'), true)],
      },
    ),
    task(
      'yb-solo',
      'Let one rule run alone',
      'The analyst’s numbers have moved: that is what the rule was worth. Now the other way round. Right-click the stop and choose Mute the others beside it. Only the stop is live, so the bot never buys.',
      'Now the other way round. Right-click the stop, and mute the others beside it. | One rule, running alone.',
      {
        target: (c) => (menuOpen(c) ? 'text:Mute the others beside it@.menu' : STOP),
        tag: (c) => (menuOpen(c) ? null : 'Right-click this'),
        checks: [
          check(
            'Only the stop is left unmuted',
            (c) => !muted(c.pb, stop(c)) && muted(c.pb, win(c)) && muted(c.pb, bell(c)),
          ),
        ],
        auto: [menu(STOP, 'Mute the others beside it')],
      },
    ),
    task(
      'yb-unmute',
      'Bring them all back',
      'One rule at a time is how you find the one that hurts. To switch every rule back on, open the Board menu, above the board on the right, and choose Unmute every ticket.',
      "One rule at a time. That's how you find the one that hurts. | Now, board menu. Unmute every ticket.",
      {
        target: (c) => (menuOpen(c) ? 'text:Unmute every ticket@.menu' : BOARD_MENU),
        checks: [check('No ticket is muted', (c) => tickets(c.pb).every(([id]) => !muted(c.pb, id)))],
        auto: [...boardMenu('Unmute every ticket')],
      },
    ),
    task(
      'yb-fold',
      'Fold a branch shut',
      'A big bot gets crowded. Every ticket with others under it has a small tab on its lower edge. Click the tab under the stop: the branch folds away, and the tab counts what is tucked inside.',
      'Big bots get crowded. See the small tab under the stop? | Click it, and the branch folds away.',
      {
        target: '.playbook .fold-tab',
        checks: [check('Fold the stop’s branch', (c) => c.el('.playbook .fold-tab[data-folded]') !== null)],
        auto: [click('.playbook .fold-tab')],
      },
    ),
    task(
      'yb-unfold',
      'Open every branch',
      'Click a tab again to open its branch. The Board menu does it for the whole board: Fold every branch shuts them all, and Unfold every branch opens them all. Choose Unfold every branch.',
      'Click the tab again to open it. Or let the board menu do the lot. | Unfold every branch.',
      {
        target: (c) => (menuOpen(c) ? 'text:Unfold every branch@.menu' : BOARD_MENU),
        checks: [check('No branch is folded', (c) => c.el('.playbook .fold-tab[data-folded]') === null)],
        auto: [...boardMenu('Unfold every branch')],
      },
    ),
    task(
      'yb-zoom',
      'Zoom the board',
      'The buttons above the board zoom out and in, and the percentage between them fits the whole playbook to the board. Zoom out once, then press the percentage.',
      'Minus zooms out. Plus zooms in. | And the number between them fits the whole playbook to the board.',
      {
        target: (c) => (zoom(c.s) < zoom(c.was) ? '.board-tools .zoom-pct' : 'text:Zoom out@.board-tools'),
        checks: [
          once('Zoom out', (c) => zoom(c.s) < zoom(c.was)),
          check('Press the percentage to fit the playbook', (c) => {
            const fit = fitZoom(c);
            return fit !== null && Math.abs(zoom(c.s) - fit) < 0.011;
          }),
        ],
        auto: [click('text:Zoom out@.board-tools'), click('.board-tools .zoom-pct')],
      },
    ),
    task(
      'yb-view',
      'Change how tickets are drawn',
      'The Board menu also holds the view switches: Grid dots, Compact tickets for a big bot, and Firing meters, the bar on each ticket that shows how often it fired. Switch Compact tickets on.',
      'The board menu holds the view switches. Grid dots, firing meters, compact tickets. | Switch compact on.',
      {
        target: (c) => (menuOpen(c) ? 'text:Compact tickets@.menu' : BOARD_MENU),
        checks: [check('Compact tickets is on', compact)],
        auto: [...boardMenu('Compact tickets'), closeMenu()],
      },
    ),
    task(
      'yb-options',
      'The same switches, in Options',
      'Press the Options button at the top right. While a lesson plays it opens at the side. Under Workshop board are the same three switches: turn Compact tickets off there, then press Resume.',
      'The same switches live in options, top right. | Turn compact off there, then press resume.',
      {
        target: (c) => {
          if (!c.s.optionsOpen) return OPTIONS;
          return compact(c) ? 'switch:Compact tickets@.options' : 'text:Resume@.options';
        },
        checks: [
          once('Open Options', (c) => c.s.optionsOpen),
          check('Switch Compact tickets off', (c) => !compact(c)),
          check('Close Options with Resume', (c) => !c.s.optionsOpen && !compact(c)),
        ],
        auto: [
          click(OPTIONS, (c) => !c.s.optionsOpen),
          click('switch:Compact tickets@.options', compact),
          click('text:Resume@.options'),
        ],
      },
    ),
    task(
      'yb-part',
      'Save a rule as your own part',
      'A rule you will want again can be kept. Right-click the stop and choose Save as my part. A bar opens to name it: type a name and press Save name. It joins My parts, at the top of the parts list, on every level.',
      "A rule you'll want again, you can keep. Right-click the stop. Save as my part. | Then give it a name.",
      {
        target: (c) => {
          if (c.el('.ask-bar')) return 'label:Name this part@.ask-bar';
          return menuOpen(c) ? 'text:Save as my part@.menu' : STOP;
        },
        tag: (c) => (c.el('.ask-bar') || menuOpen(c) ? null : 'Right-click this'),
        checks: [
          check('Save the stop as a part', savedPart),
          check('Name it, and press Save name', (c) => savedPart(c) && c.el('.ask-bar') === null),
        ],
        auto: [
          menu(STOP, 'Save as my part'),
          type('label:Name this part@.ask-bar', 'My stop'),
          click('text:Save name@.ask-bar'),
        ],
      },
    ),
    task(
      'yb-run',
      'Run it once',
      'Send this bot into the pit. The board remembers the last bot you ran, and you will use that in a moment. Press Run session.',
      'Now send this one in. | The board remembers the last bot you ran.',
      {
        target: RUN,
        tag: 'Press this',
        checks: [check('Run the session', (c) => c.s.run?.levelId === 'L1' && c.s.screen === 'arena')],
        auto: [click(RUN), until('.pit')],
      },
    ),
    task(
      'yb-free',
      'Lift the slot limit',
      'Every level caps the tickets a bot may have. In the Board menu, Free play, no slot limit lifts the cap to 100 and keeps no stars while it is on. A lesson always keeps its own cap: switch it on, then off again.',
      'Levels cap your tickets. Free play lifts the cap to one hundred, and keeps no stars. | Switch it on, then off again.',
      {
        target: (c) => (menuOpen(c) ? FREE : BOARD_MENU),
        checks: [once('Switch free play on', lifted), check('Switch it off again', (c) => !lifted(c))],
        auto: [click(BOARD_MENU, (c) => !menuOpen(c)), click(FREE), wait(700), click(FREE), closeMenu()],
      },
    ),
    look(
      'yb-ran',
      'That is now your last run',
      'The session is playing. From here on this bot is “your last run”: the analyst compares your edits with it, and the board can go back to it. Next takes you back to the workshop.',
      "That's your last run now. | The analyst compares against it, and the board can go back to it.",
      { where: PIT, next: 'Back to the board' },
    ),
    task(
      'yb-reset',
      'Start again from the starter',
      'The last entry of the Board menu, Reset to starter, puts the level’s own starter bot on the board. Choose it. Nothing is lost: a reset is one step in the history, and Undo takes it back.',
      "Board menu, last entry. Reset to starter. | Nothing's lost. Undo takes it back.",
      {
        where: board(),
        target: (c) => (menuOpen(c) ? 'text:Reset to starter@.menu' : BOARD_MENU),
        checks: [
          check(
            'The starter bot is on the board',
            (c) => findIf(c.pb, 'position') !== null && findIf(c.pb, 'upnl') === null,
          ),
        ],
        auto: [...boardMenu('Reset to starter')],
      },
    ),
    task(
      'yb-use',
      'Drop your part in',
      'My parts sits at the top of the parts list. Click Start, then click your part: the stop and its Close land on the board in one move. Right-click a part of your own to rename it or delete it.',
      'Your part is at the top of the list. Click start, then click it. | The whole rule lands in one move.',
      {
        target: (c) => (c.s.selected === c.pb.root ? MY_PART : START),
        tag: (c) => (c.s.selected === c.pb.root ? 'Then this' : 'Click Start'),
        checks: [check('Your saved stop is on the board', (c) => closes(c, stop(c)))],
        auto: [click(START), click(MY_PART)],
      },
    ),
    task(
      'yb-save',
      'Save a version',
      'Every session you run keeps a version, and you can keep one whenever you like. In the Board menu, choose Save a version: the bot as it stands now is stored, ready to come back to.',
      'Every run keeps a version, and you can keep one any time. | Board menu. Save a version.',
      {
        target: (c) => (menuOpen(c) ? 'text:Save a version@.menu' : BOARD_MENU),
        checks: [check('A new version is saved', saved)],
        auto: [...boardMenu('Save a version')],
      },
    ),
    task(
      'yb-empty',
      'Start with an empty board',
      'Now clear the board. In the Board menu, Start with an empty board takes every ticket off, so you can build from nothing. Your versions are kept, and Undo brings the tickets back too.',
      'Want a blank page? Board menu. Start with an empty board. | Your versions are kept.',
      {
        target: (c) => (menuOpen(c) ? 'text:Start with an empty board@.menu' : BOARD_MENU),
        checks: [check('The board is empty', (c) => nodeCount(c.pb) === 0)],
        auto: [...boardMenu('Start with an empty board')],
      },
    ),
    task(
      'yb-load',
      'Load a version',
      'And back again. In the Board menu choose Load a version: it opens a list with the newest first. Pick the top one and the bot you saved lands on the board, ticket for ticket.',
      'And back again. Board menu. Load a version. | Pick the top one, the newest.',
      {
        target: (c) => {
          if (!menuOpen(c)) return BOARD_MENU;
          return c.el(NEWEST)?.closest('.menu')?.querySelector('.menu-back')
            ? NEWEST
            : 'text:Load a version@.menu';
        },
        checks: [
          check('The saved bot is on the board', (c) => {
            const v = newest(c);
            return !!v && nodeCount(c.pb) > 0 && JSON.stringify(v) === JSON.stringify(c.pb);
          }),
        ],
        auto: [click(BOARD_MENU, (c) => !menuOpen(c)), click('text:Load a version@.menu'), click(NEWEST)],
      },
    ),
    task(
      'yb-last',
      'Back to your last run',
      'One more way back. In the Board menu, Back to your last run puts the bot you last sent into the pit on the board again, whatever you have done to it since.',
      "One more way back. Board menu. Back to your last run. | Whatever you've done since.",
      {
        target: (c) => (menuOpen(c) ? 'text:Back to your last run@.menu' : BOARD_MENU),
        checks: [
          check(
            'The bot you ran is on the board',
            (c) => win(c) !== null && bell(c) !== null && findIf(c.pb, 'position') === null,
          ),
        ],
        auto: [...boardMenu('Back to your last run')],
      },
    ),
    task(
      'yb-share',
      'Share it as a code',
      'A whole bot fits in one line of text. In the Board menu, choose Copy share code. The code goes to your clipboard, ready to paste into a message to a friend.',
      'A whole bot fits in one line of text. | Board menu. Copy share code.',
      {
        target: (c) => (menuOpen(c) ? 'text:Copy share code@.menu' : BOARD_MENU),
        // Where the browser keeps the clipboard to itself, the board shows the code instead.
        checks: [once('Copy the share code', (c) => /^(Share code copied\.|TB1\.\S+)$/.test(said(c)))],
        auto: [...boardMenu('Copy share code')],
      },
    ),
    task(
      'yb-import',
      'Import a code',
      'Now be the friend. In the Board menu choose Import a share code, click in the bar that opens, paste the code with Ctrl+V and press Import. The bot in the code replaces the one on the board.',
      'Now be the friend. Import a share code, paste it in the bar, and press import.',
      {
        target: (c) => {
          if (c.el('.ask-bar')) return 'label:Paste a share code@.ask-bar';
          return menuOpen(c) ? 'text:Import a share code@.menu' : BOARD_MENU;
        },
        checks: [once('Import the code', (c) => said(c) === 'Imported.')],
        auto: [
          ...boardMenu('Import a share code'),
          type('label:Paste a share code@.ask-bar', CODE),
          click('text:Import@.ask-bar'),
        ],
      },
    ),
    task(
      'yb-brief',
      'Read the mission',
      'The chips under the level’s name say what market this is and what class of bot you are building. On later levels they name your rivals too. The small i beside them is the mission brief: point at it.',
      "The chips under the name tell you the market, and your bot's class. | The small i is the mission brief. Point at it.",
      {
        target: BRIEF,
        checks: [
          once('Read the mission brief', (c) => c.el('.tip-card .tip-title')?.textContent === c.lv.title),
        ],
        // The card opens for whatever has the keyboard's attention, and Escape puts it away.
        auto: [press('Shift', { at: BRIEF }), wait(1_400), press('Escape', { at: BRIEF })],
      },
    ),
    task(
      'yb-name',
      'Name your bot',
      'Last, the bot itself. Click Start: the editor shows a Bot name field. Type a name. It shows beside the word Playbook, and it travels with the bot in its share code.',
      "Last thing. Click start, and give your bot a name. | It's yours. It should sound like it.",
      {
        target: (c) => (c.s.selected === c.pb.root ? 'label:Bot name@.inspector' : START),
        tag: (c) => (c.s.selected === c.pb.root ? 'Type a name' : 'Click Start'),
        checks: [
          check('Give the bot a new name', (c) => c.pb.name.trim().length > 1 && c.pb.name !== nameWas(c)),
        ],
        auto: [click(START), type('label:Bot name@.inspector', 'Bell ringer')],
      },
    ),
  ],
};
