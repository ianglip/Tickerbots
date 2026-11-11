/**
 * Two bots in one fund, joined by the radio. The Scalper says each news signal the tick it lands; the
 * Maker, which has no line to the desk, hears it and pulls its quotes until the move is over. The fund
 * the lesson ends with earns the first two stars of level 9 and leaves the third to the player.
 */
import type { Playbook } from '@tb/playbook';
import {
  board,
  check,
  click,
  field,
  look,
  PIT,
  PLAY,
  part,
  pick,
  RESULTS,
  RUN,
  START,
  speed,
  TO_BELL,
  task,
  type,
  until,
} from '../kit.ts';
import { findIf, isChild, priority, tests, tickets } from '../q.ts';
import type { Ctx, Walk } from '../types.ts';

const scalper = (c: Ctx): Playbook => c.fund.bots[0]!.playbook;
const maker = (c: Ctx): Playbook => c.fund.bots[1]!.playbook;

/** A tab of the fund bar, counted from 1: the Scalper, the Maker, then the news desk. */
const tab = (n: number) => `.fund-tabs [role="tab"]:nth-child(${n})`;
/** A ticket on the board by its id: the sentence on a ticket changes while it is being set up. */
const tk = (id: string | null) => `.playbook .ticket[data-id="${id ?? ''}"]`;
const EARLIER = 'text:Move earlier@.inspector';
const BELOW = ['<'];
/** The tick just after the first story: the Scalper has made its call, and the Maker hears it. */
const afterCall = (c: Ctx): number | null => {
  const first = c.s.run?.says[0];
  return first ? first.i + 1 : null;
};

/** The check the Scalper calls from: a Signal age check holding nothing but the call. */
function call(c: Ctx): string | null {
  const pb = scalper(c);
  for (const [id, n] of tickets(pb)) {
    if (n.kind !== 'if' || n.s.id !== 'signal_age') continue;
    // The starter's two Signal age checks hold its trading rules.
    if (n.ch.every((k) => pb.nodes[k]?.kind === 'say')) return id;
  }
  return null;
}

/** The Say ticket under that check. */
function said(c: Ctx): string | null {
  const pb = scalper(c);
  const at = call(c);
  for (const [id, n] of tickets(pb)) if (n.kind === 'say' && isChild(pb, at, id)) return id;
  return null;
}

/** The Maker's check on how long ago the radio last spoke. */
const silence = (c: Ctx) => findIf(maker(c), 'heard_age');

/** Where an action stands under the Maker's radio check, counted from 1; 0 when it is not there. */
function under(c: Ctx, action: string): number {
  const pb = maker(c);
  const at = silence(c);
  for (const [id, n] of tickets(pb))
    if (n.kind === 'act' && n.a === action && isChild(pb, at, id)) return priority(pb, id);
  return 0;
}

const onBoard = (c: Ctx, bot: number) => c.s.screen === 'workshop' && !c.s.deskOpen && c.s.bot === bot;

export const walk: Walk = {
  id: 'two-bots',
  kind: 'hints',
  unit: 5,
  title: 'Two bots, one radio',
  blurb: 'Have one bot say what it hears on the radio, and the other act on it.',
  minutes: 7,
  levelId: 'L9',
  covers: ['ticket.say', 'ticket.args', 'fund.tabs', 'pit.bots', 'pit.news', 'pit.fund'],
  steps: [
    look(
      'tb-fund',
      'You run two bots now',
      'This level is a fund of two bots. The Scalper reads the news desk and trades every story. The Maker quotes both sides and cannot see the desk, so it loses money whenever a story moves the price. Each has a tab up here, and so does the desk they share.',
      "Two bots now, in one fund. The Scalper reads the news. | The Maker can't, and loses money on every story.",
      { where: board(0), target: '.fund-tabs' },
    ),
    task(
      'tb-fresh',
      'Catch the moment news lands',
      'The Scalper will call out each signal the tick it arrives. Click Start, then Signal age in the parts list. Set its Test to “is below” and its Value to 1. That is true only on the tick a new signal lands.',
      'First, catch the moment a signal lands. Start, then Signal age. | Is below, one. True on that one tick, and no other.',
      {
        target: (c) => {
          const id = call(c);
          if (!id) return c.s.selected === scalper(c).root ? part('Signal age') : START;
          if (c.s.selected !== id) return tk(id);
          return tests(scalper(c), id, BELOW) ? field('Value') : field('Test');
        },
        checks: [
          check('Add a Signal age check under Start', (c) => call(c) !== null),
          check('Test: is below', (c) => tests(scalper(c), call(c), BELOW)),
          check('Value: 1', (c) => tests(scalper(c), call(c), BELOW, 1)),
        ],
        auto: [click(START), click(part('Signal age')), pick(field('Test'), '<'), type(field('Value'), '1')],
      },
    ),
    task(
      'tb-say',
      'Say it on the radio',
      'With that ticket selected, click Say on radio, at the bottom of the parts list. A Say ticket is not an action: the bot says its number and keeps reading, so it can still trade on the same tick.',
      "Now, Say on radio. | It isn't an action. The bot says its number, and keeps reading.",
      {
        target: (c) => (c.s.selected === call(c) ? part('Say on radio') : tk(call(c))),
        checks: [check('Put a Say ticket under the Signal age check', (c) => said(c) !== null)],
        auto: [click('ticket:Signal age (A) < 1 tick'), click(part('Say on radio'))],
      },
    ),
    task(
      'tb-say-what',
      'Say what the desk said',
      'A Say ticket sends one number on one of four channels. Set Say to “one of my readings” and Reading to News signal. The Scalper now passes on the desk’s score: above zero for good news, below for bad. Times multiplies it. Leave that at 1.',
      "Say one of your readings. The news signal. | Now the Scalper passes on the desk's score. Up for good news, down for bad.",
      {
        target: (c) => {
          const id = said(c);
          const n = id ? scalper(c).nodes[id] : undefined;
          if (c.s.selected !== id) return tk(id);
          return n?.kind === 'say' && 'c' in n.v ? field('Say') : field('Reading');
        },
        checks: [
          check('Say: one of my readings', (c) => {
            const n = scalper(c).nodes[said(c) ?? ''];
            return n?.kind === 'say' && !('c' in n.v);
          }),
          check('Reading: News signal', (c) => {
            const n = scalper(c).nodes[said(c) ?? ''];
            return n?.kind === 'say' && !('c' in n.v) && n.v.s.id === 'signal';
          }),
        ],
        auto: [click('ticket:Say'), pick(field('Say'), 'reading'), pick(field('Reading'), 'signal')],
      },
    ),
    task(
      'tb-first',
      'Call before you trade',
      'A bot stops reading at the first action it reaches, and the call sits after the trading rules, so on the tick that matters it would never be reached. Select the Signal age < 1 ticket and press Move earlier until it is ticket 1.',
      "A bot stops at the first action it reaches. So the call goes first. | Move it earlier, until it's ticket one.",
      {
        target: (c) => (c.s.selected === call(c) ? EARLIER : tk(call(c))),
        checks: [check('The call is ticket 1', (c) => priority(scalper(c), call(c)) === 1)],
        auto: [
          click('ticket:Signal age (A) < 1 tick'),
          click(EARLIER, (c) => priority(scalper(c), call(c)) > 1),
          click(EARLIER, (c) => priority(scalper(c), call(c)) > 1),
        ],
      },
    ),
    task(
      'tb-to-maker',
      'Now the Maker',
      'Open the Maker’s tab. Every bot in a fund has a board of its own, and a trade type of its own.',
      'Now the Maker. Open its tab. | Every bot has a board of its own.',
      {
        target: tab(2),
        tag: 'Open this',
        checks: [check('Open the Maker’s board', (c) => onBoard(c, 1))],
        auto: [click(tab(2))],
      },
    ),
    look(
      'tb-noline',
      'No line to the desk',
      'The news desk’s parts are locked on this board: this bot has no line to the desk. What it does have is the radio. Whatever a teammate says on a channel, it hears one tick later.',
      'See the locks? No line to the news desk. | But it has the radio. What a teammate says, it hears a tick later.',
      { where: board(1), target: '.part-group[aria-label="Check the news desk"]' },
    ),
    task(
      'tb-silence',
      'Listen for the call',
      'Click Start, then Radio silence, near the bottom of the parts list. It counts the ticks since anything was said on a channel. Set its Test to “is below” and its Value to 16: true for 16 ticks after every call.',
      "So make it listen. Start, then Radio silence. | Is below, sixteen. That's sixteen ticks after every call.",
      {
        target: (c) => {
          const id = silence(c);
          if (!id) return c.s.selected === maker(c).root ? part('Radio silence') : START;
          if (c.s.selected !== id) return tk(id);
          return tests(maker(c), id, BELOW) ? field('Value') : field('Test');
        },
        checks: [
          check('Add a Radio silence check under Start', (c) => silence(c) !== null),
          check('Test: is below', (c) => tests(maker(c), silence(c), BELOW)),
          check('Value: 16', (c) => tests(maker(c), silence(c), BELOW, 16)),
        ],
        auto: [
          click(START),
          click(part('Radio silence')),
          pick(field('Test'), '<'),
          type(field('Value'), '16'),
        ],
      },
    ),
    task(
      'tb-aside',
      'Cancel quotes after a call',
      'With the Radio silence ticket selected, click Cancel in the parts list, then Hold. For 16 ticks after a call the Maker cancels its quotes and waits, so it does not trade against the move the news brings.',
      'When it hears a call, it cancels its quotes. Cancel, then Hold. | It waits until the move is over.',
      {
        target: (c) => {
          if (under(c, 'cancel') === 0) return c.s.selected === silence(c) ? part('Cancel') : tk(silence(c));
          return part('Hold');
        },
        // Cancel and Hold head the parts list, and the list was last scrolled down to the radio.
        enter: (c) => c.el('.parts-scroll')?.scrollTo({ top: 0 }),
        checks: [
          check('Cancel, under Radio silence', (c) => under(c, 'cancel') > 0),
          check('Hold, after Cancel', (c) => under(c, 'cancel') > 0 && under(c, 'hold') > under(c, 'cancel')),
        ],
        auto: [click('ticket:Radio silence'), click(part('Cancel')), click(part('Hold'))],
      },
    ),
    task(
      'tb-order',
      'Listen before you quote',
      'One more move. Quote is ticket 1 and it always acts, so the bot never reads as far as the radio rule. Select the Radio silence ticket and press Move earlier.',
      'One more move. Quote always acts, so nothing after it is ever read. | Put the radio rule first.',
      {
        target: (c) => (c.s.selected === silence(c) ? EARLIER : tk(silence(c))),
        checks: [check('Radio silence is ticket 1', (c) => priority(maker(c), silence(c)) === 1)],
        auto: [click('ticket:Radio silence'), click(EARLIER, (c) => priority(maker(c), silence(c)) > 1)],
      },
    ),
    look(
      'tb-heard',
      'Four channels',
      'Radio silence is how long ago the last call came. Its partner, Heard on radio, is the number that was said, so a bot can tell good news from bad. Both have a channel setting, 1 to 4: a fund can keep four conversations apart.',
      'Four channels, one to four. Radio silence tells you when. | Heard on radio tells you what was said.',
      {
        target: field('channel'),
        // The channel is a field of the ticket: show the one the Maker listens with.
        enter: (c) => c.s.select(silence(c)),
      },
    ),
    task(
      'tb-desk',
      'The desk they share',
      'Open the News desk tab. One desk serves the whole fund: its reader turns each headline into signal A. Only the Scalper can read that signal, and now the Scalper tells the Maker.',
      'And the third tab. The news desk. One desk, for the whole fund. | Only the Scalper reads it. Now it tells the Maker.',
      {
        target: tab(3),
        tag: 'Open this',
        checks: [check('Open the news desk', (c) => c.s.screen === 'workshop' && c.s.deskOpen)],
        auto: [click(tab(3))],
      },
    ),
    task(
      'tb-run',
      'Run the fund',
      'The fund is ready. Press Run session. Both bots trade the same session, and their profits and losses are added up as one fund.',
      'Back to the Scalper, and run it. | Both bots, one session, one fund.',
      {
        where: board(0),
        target: RUN,
        tag: 'Press this',
        checks: [check('Run the session', (c) => c.s.run?.levelId === 'L9' && c.s.screen === 'arena')],
        auto: [click(RUN), until('.pit')],
      },
    ),
    look(
      'tb-news',
      'The call, on the feed',
      'The session is paused just after the first story. This feed lists each headline with what the desk made of it and, marked Radio 1, the Scalper’s call. The Maker hears it on the next tick.',
      "Paused, right after the first story. There's the headline. There's the desk's call. | And on radio one, the Scalper.",
      {
        where: PIT,
        target: '.tape',
        pit: { at: afterCall },
      },
    ),
    task(
      'tb-follow',
      'Follow the Maker',
      'The Decision panel follows one bot at a time, and the lanes and numbers follow with it. Press Maker to see what the other bot did on this tick.',
      'This panel follows one bot at a time. | Switch it to the Maker.',
      {
        target: '.trace-bots',
        pit: { at: afterCall },
        checks: [
          check(
            'Follow the Maker',
            (c) => c.el('.trace-bots button[aria-pressed="true"]')?.textContent === 'Maker',
          ),
        ],
        auto: [click('text:Maker@.trace-bots')],
      },
    ),
    look(
      'tb-trace',
      'It cancelled its quotes',
      'The Maker heard the call: Radio silence is below 16, so it cancels its quotes instead of quoting. For the next 16 ticks it stays out, and the move goes by without it.',
      'It heard the call, and cancelled its quotes. | The price moves while it has nothing in the book.',
      { target: '.trace-pane', pit: { at: afterCall } },
    ),
    task(
      'tb-end',
      'Play to the closing bell',
      'Set the speed to 1000× and press Play. The results open when the session ends.',
      'Now run it out. A thousand times, and play.',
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
      'tb-report',
      'The fund’s report',
      'The results now have a section for the fund: what each bot made, and how often the desk’s calls were right. Both bots should be in profit. If the third star is still dark, on some days the Maker held the wrong side when news landed. Heard on radio can tell it which side to close.',
      "Both bots in profit. That's the fund working. | The third star wants more. Teach the Maker which side to close.",
      { target: '.res-fund', pit: RESULTS, next: 'Finish' },
    ),
  ],
};
