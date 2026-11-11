/**
 * The logic lesson, on level 5: a maker that Quick Quinn snipes about a hundred times a day is made
 * harder to catch with a Chance ticket, a memory that counts down after a bad fill, and a check that
 * weighs one reading against another. Inverting that check then shows the opposite idea doing better
 * still, which is the real lesson: build it, and let the analyst judge.
 *
 * The numbers the steps quote were measured on the level's 20 practice days: sniped about 113 times a
 * day as it starts, 59 with a fair coin, 25 with the coin at 80%, 9 with the memory, 2 once inverted.
 */
import type { Node } from '@tb/playbook';
import {
  board,
  check,
  click,
  drag,
  field,
  look,
  once,
  PIT,
  PLAYS_OUT,
  part,
  pick,
  RUN,
  resultsUp,
  scene,
  task,
  tick,
  ticket,
  type,
  until,
} from '../kit.ts';
import { findIf, findKind, ifAt, isChild, priority, tests } from '../q.ts';
import type { Ctx, Walk } from '../types.ts';

const CHANCE_PART = '.parts .part[aria-label="Add logic: Chance"]';
const MEMORY_PART = '.parts .part[aria-label="Add logic: Memory"]';
const MEMORY_CHECK_PART = '.parts .part[aria-label="Add condition: Memory"]';
const WIDTH = field('width (× Street half-spread)');
const COIN = ticket('% chance');
const TRIGGER = ticket('Markout');
const READER = ticket('Memory (unit');
const COUNT = ticket('to unit memory');
const PICKED_OFF = '.analyst .tool-card[aria-label="Picked off"]';
const SCOUTING = '.analyst .scouting';

const byId = (id: string) => `.playbook .tree-canvas .ticket[data-id="${id}"]`;
const coin = (c: Ctx) => findKind(c.pb, 'chance');
const trigger = (c: Ctx) => findIf(c.pb, 'markout');
const reader = (c: Ctx) => findIf(c.pb, 'mem');
const atStart = (c: Ctx, id: string | null) => isChild(c.pb, c.pb.root, id);
/** Where a ticket stands among the tickets directly under Start: 1 is read first. */
const place = (c: Ctx, id: string | null) => (atStart(c, id) ? priority(c.pb, id) : 0);

const isQuote = (n: Node) => n.kind === 'act' && n.a === 'quote';
const isWide = (n: Node) => n.kind === 'act' && n.a === 'quote' && Number(n.p?.width) === 3;
const sets = (n: Node) =>
  n.kind === 'mem' && n.scope === 'unit' && n.slot === 0 && n.op === 'set' && n.v === 20;
const counts = (n: Node) =>
  n.kind === 'mem' && n.scope === 'unit' && n.slot === 0 && n.op === 'add' && n.v === -1;

/** The tickets directly under one, in order. */
function kids(c: Ctx, id: string | null): string[] {
  const n = id ? c.pb.nodes[id] : undefined;
  return n && 'ch' in n ? n.ch : [];
}

/** The first ticket directly under `id` that passes `test`, or null. */
function under(c: Ctx, id: string | null, test: (n: Node) => boolean): string | null {
  return kids(c, id).find((k) => test(c.pb.nodes[k]!)) ?? null;
}

/** The check compares with the Spread reading, times `k` when one is given. */
function againstSpread(c: Ctx, k?: number): boolean {
  const n = ifAt(c.pb, trigger(c));
  if (!n || 'c' in n.rhs || n.rhs.s.id !== 'spread') return false;
  return k === undefined || Number(n.rhs.k) === k;
}

/** The level's scouting report opens its rivals' playbooks once the level has a star. */
const scouted = (c: Ctx) => (c.s.progress[c.s.levelId] ?? []).some(Boolean);

export const walk: Walk = {
  id: 'chance-memory',
  kind: 'hints',
  unit: 4,
  title: 'Chance and memory',
  blurb:
    'Make a bot harder to read: a coin flip, a memory it keeps, and one reading weighed against another.',
  minutes: 7,
  levelId: 'L5',
  covers: [
    'ticket.chance',
    'ticket.memory',
    'ticket.args',
    'ticket.against',
    'ticket.invert',
    'analyst.scouting',
  ],
  steps: [
    scene(
      'cm-prey',
      'A rival that snipes your quotes',
      'Quick Quinn watches every quote in the pit, and takes any that the real price has left behind. Your maker quotes all day, so she trades against it more than anyone. Three new parts make a bot harder to snipe: chance, memory, and one reading weighed against another.',
      'Quinn takes any quote the price leaves behind, and your maker quotes all day. | Three new parts make it harder to snipe.',
      { next: 'Open the workshop' },
    ),
    look(
      'cm-starter',
      'One tight quote, all day',
      'The starter bot is one ticket: it quotes close to the real price on every tick. Close quotes trade often, and go stale fast. The Picked off card counts the cost: sniped about a hundred times a day.',
      'One ticket. It quotes close to the price, every tick. | And it gets sniped about a hundred times a day.',
      { where: board(), target: PICKED_OFF },
    ),
    task(
      'cm-coin',
      'Flip a coin',
      'Drag Chance, from the Logic parts at the foot of the parts list, to the front of the board. A Chance ticket opens its branch only some of the time: at 50% it is a fair coin, tossed fresh on every tick.',
      'Scroll down to the logic parts. Drag chance to the front of the board. | Fifty percent. A fair coin, every tick.',
      {
        target: (c) => (coin(c) ? COIN : CHANCE_PART),
        tag: (c) => (coin(c) ? 'Drag this to the front' : 'Drag this to the board'),
        checks: [check('A Chance ticket is first in line', (c) => place(c, coin(c)) === 1)],
        auto: [drag(CHANCE_PART, ticket('Quote'), 'before')],
      },
    ),
    task(
      'cm-wide',
      'Put a wide quote under it',
      'With the Chance ticket selected, click Quote in the parts list, then set its width to 3. That quote sits three times as far from the real price, where Quinn can rarely reach it. The coin now picks: wide, or the old tight quote.',
      'Now give the coin something to do. A quote, three times as wide. | Out there, Quinn can rarely reach it.',
      {
        target: (c) => {
          const q = under(c, coin(c), isQuote);
          if (!q) return c.s.selected !== null && c.s.selected === coin(c) ? part('Quote') : COIN;
          return c.s.selected === q ? WIDTH : byId(q);
        },
        checks: [
          check('Add a Quote under the Chance ticket', (c) => under(c, coin(c), isQuote) !== null),
          check('Set its width to 3', (c) => under(c, coin(c), isWide) !== null),
        ],
        auto: [click(COIN), click(part('Quote')), type(WIDTH, '3')],
      },
    ),
    task(
      'cm-odds',
      'Change the odds',
      'Give the analyst a moment: with a fair coin, the Picked off card falls by about half. Wide more often is safer still. Click the Chance ticket and set its chance to 80: wide four ticks in five.',
      'Half the snipes, gone. Wide more often is safer still. | Set the chance to eighty. Four ticks in five.',
      {
        target: (c) =>
          c.s.selected !== null && c.s.selected === coin(c) ? field('Chance to open this branch') : COIN,
        checks: [
          check('Set the chance to 80', (c) => {
            const n = coin(c) ? c.pb.nodes[coin(c)!] : undefined;
            return n?.kind === 'chance' && Number(n.p) === 80;
          }),
        ],
        auto: [click(COIN), type(field('Chance to open this branch'), '80')],
        read: [PICKED_OFF],
      },
    ),
    task(
      'cm-trigger',
      'Notice a bad fill',
      'Markout reads what your recent fills are worth now: below zero, you were picked off. Drag Markout, under Check yourself in the parts list, to the front of the board, and set its Test to “is below”.',
      'Markout tells you what your last fills are worth now. Below zero, you were picked off. | Drag it to the front. Test, is below.',
      {
        target: (c) => {
          if (!trigger(c)) return part('Markout');
          return c.s.selected === trigger(c) ? field('Test') : TRIGGER;
        },
        tag: (c) => (trigger(c) ? null : 'Drag this to the front'),
        checks: [
          check('A Markout check is first in line', (c) => place(c, trigger(c)) === 1),
          check('Test: is below', (c) => tests(c.pb, trigger(c), ['<', '<=']) || againstSpread(c)),
        ],
        auto: [drag(part('Markout'), COIN, 'before'), pick(field('Test'), '<')],
      },
    ),
    task(
      'cm-against',
      'Weigh it against the spread',
      'How bad is bad? Compare the loss with the spread you quote for. Set Against to “another reading”, and Reading becomes Spread. Then set Times to -0.5. The check now says: my fills are losing more than half a spread.',
      'How bad is bad? Weigh it against the spread. | Against, another reading. Times, minus point five.',
      {
        target: (c) => {
          if (c.s.selected !== trigger(c)) return TRIGGER;
          return againstSpread(c) ? field('Times') : field('Against');
        },
        checks: [
          check('Against: another reading, Spread', (c) => againstSpread(c)),
          check('Times: -0.5', (c) => againstSpread(c, -0.5)),
        ],
        auto: [click(TRIGGER), pick(field('Against'), 'reading'), type(field('Times'), '-0.5')],
      },
    ),
    task(
      'cm-remember',
      'Remember it',
      'A Memory ticket writes a number the bot keeps from tick to tick. With the Markout ticket selected, click Memory under Logic. Set its Operation to “set to” and its Value to 20: careful for the next 20 ticks.',
      'Now make it remember. A memory ticket, under the check. | Set to, twenty. Careful, for the next twenty ticks.',
      {
        target: (c) => {
          const m = under(c, trigger(c), (n) => n.kind === 'mem');
          if (!m) return c.s.selected !== null && c.s.selected === trigger(c) ? MEMORY_PART : TRIGGER;
          if (c.s.selected !== m) return byId(m);
          const n = c.pb.nodes[m];
          return n?.kind === 'mem' && n.op === 'set' ? field('Value') : field('Operation');
        },
        checks: [
          check('Add a Memory ticket under the Markout check', (c) =>
            Boolean(under(c, trigger(c), (n) => n.kind === 'mem')),
          ),
          check('Operation: set to, Value: 20', (c) => under(c, trigger(c), sets) !== null),
        ],
        auto: [
          click(TRIGGER),
          click(MEMORY_PART),
          pick(field('Operation'), 'set'),
          type(field('Value'), '20'),
        ],
      },
    ),
    task(
      'cm-read',
      'Read the memory back',
      'Now a check that reads the number. Drag Memory, under Check yourself, to the slot just after the Markout ticket. Its own settings say whose memory and which slot: this unit, slot 0, the one the ticket above writes to.',
      'Now read it back. Drag the memory check to the slot after markout. | This unit, slot zero. The same slot you wrote to.',
      {
        target: (c) => {
          if (!reader(c)) return MEMORY_CHECK_PART;
          return c.s.selected === reader(c) ? field('slot') : READER;
        },
        tag: (c) => (reader(c) ? null : 'Drag this after Markout'),
        checks: [
          check('A Memory check is second in line, reading “> 0”', (c) => {
            const n = ifAt(c.pb, reader(c));
            const own = (n?.s.a?.scope ?? 0) === 0 && (n?.s.a?.slot ?? 0) === 0;
            return place(c, reader(c)) === 2 && own && tests(c.pb, reader(c), ['>'], 0);
          }),
        ],
        auto: [drag(MEMORY_CHECK_PART, TRIGGER, 'after')],
      },
    ),
    task(
      'cm-count',
      'Count it down',
      'With the Memory check selected, click Memory under Logic again. Leave its Operation at “add” and set its Value to -1. While the count is above zero, every tick takes one off it.',
      'Now count it down. Another memory ticket, under the check. | Add, minus one. Every tick, the count runs down.',
      {
        target: (c) => {
          const m = under(c, reader(c), (n) => n.kind === 'mem');
          if (!m) return c.s.selected !== null && c.s.selected === reader(c) ? MEMORY_PART : READER;
          return c.s.selected === m ? field('Value') : byId(m);
        },
        checks: [
          check('Add a Memory ticket under the Memory check', (c) =>
            Boolean(under(c, reader(c), (n) => n.kind === 'mem')),
          ),
          check('Operation: add, Value: -1', (c) => under(c, reader(c), counts) !== null),
        ],
        auto: [click(READER), click(MEMORY_PART), type(field('Value'), '-1')],
      },
    ),
    task(
      'cm-careful',
      'And quote wide while it runs',
      'One more ticket under the Memory check, after the count: click Quote and set its width to 3. After a bad fill the bot now quotes wide for 20 ticks, coin or no coin, and then goes back to normal.',
      'Last piece. A wide quote, after the count. | After a bad fill, the bot stays wide for twenty ticks.',
      {
        target: (c) => {
          const q = under(c, reader(c), isQuote);
          if (!q) {
            const sel = c.s.selected;
            return sel !== null && (sel === reader(c) || sel === under(c, reader(c), counts))
              ? part('Quote')
              : COUNT;
          }
          return c.s.selected === q ? WIDTH : byId(q);
        },
        checks: [
          check('Add a Quote under the Memory check, after the count', (c) => {
            const order = kids(c, reader(c));
            const q = under(c, reader(c), isQuote);
            const m = under(c, reader(c), counts);
            return q !== null && m !== null && order.indexOf(m) < order.indexOf(q);
          }),
          check('Set its width to 3', (c) => under(c, reader(c), isWide) !== null),
        ],
        auto: [click(COUNT), click(part('Quote')), type(WIDTH, '3')],
      },
    ),
    task(
      'cm-invert',
      'Test the opposite',
      'Read the Picked off card: far fewer snipes. One more test. Every check has an Invert box that turns it into its opposite, the quickest way to try an idea in reverse. Click the Markout ticket and tick Invert.',
      'Far fewer snipes. One more test. | Every check can be flipped. Tick invert, and you try the opposite idea in one click.',
      {
        target: (c) => (c.s.selected !== null && c.s.selected === trigger(c) ? field('Invert') : TRIGGER),
        read: [PICKED_OFF],
        checks: [check('Tick Invert on the Markout ticket', (c) => ifAt(c.pb, trigger(c))?.not === true)],
        auto: [click(TRIGGER), tick(field('Invert'), true)],
      },
    ),
    look(
      'cm-flip',
      'The opposite wins',
      'Now the rule fires whenever your fills are not losing, which is nearly every tick. So the bot stays careful almost all day, and Quinn finds almost nothing to take. The second star is on track. Keep it: the analyst decides, not the idea.',
      'Flipped, the bot stays careful nearly all day, and Quinn finds nothing to take. | The opposite of your idea wins. Keep it.',
      { target: '.goals' },
    ),
    task(
      'cm-run',
      'Run it',
      'Eight tickets, and a forecast worth testing. Press Run session.',
      'Eight tickets, and a forecast worth testing. | Send it in.',
      {
        target: RUN,
        tag: 'Press this',
        read: ['.goals'],
        checks: [check('Run the session', (c) => c.s.run?.levelId === 'L5' && c.s.screen === 'arena')],
        auto: [click(RUN), until('.pit')],
      },
    ),
    look(
      'cm-pit',
      'Watch the memory branch',
      'The decision panel shows the branch your bot takes on each tick: nearly always the Memory check, counting down and quoting wide. Let it play to the bell, and see how often Quinn got to you.',
      'Watch the decision panel. Tick after tick, the memory branch, quoting wide. | Let it play out.',
      // The step waits for the results: when they open at the bell, the ring goes to where the P&L came from.
      {
        where: PIT,
        target: (c) => (resultsUp(c) ? '.res-bridge' : '.trace-pane'),
        pit: PLAYS_OUT,
      },
    ),
    task(
      'cm-scout',
      'Read your rival',
      'A star on a level opens its scouting report, at the foot of the analyst column. Find Quick Quinn there and press Read their playbook.',
      'A star on a level opens its scouting report. | Find Quick Quinn, and read her playbook.',
      {
        where: board(),
        // Without a star here yet the report keeps its playbooks shut: the step after this one still explains them.
        skip: (c) => !scouted(c),
        target: `text:Read their playbook@${SCOUTING}`,
        checks: [once('Open a rival’s playbook', (c) => c.el(`${SCOUTING} .rival-tree`) !== null)],
        auto: [click(`text:Read their playbook@${SCOUTING}`)],
      },
    ),
    look(
      'cm-quinn',
      'Why wide quotes work',
      'Quinn’s first two tickets check Stale edge: how far a quote sits on the wrong side of the real price. More than 1.5¢, and she takes it. A wide quote is rarely that stale. The report shows what each rival looks for and, with a star, their playbook.',
      'Her first two tickets check stale edge. More than a cent and a half, and she takes the quote. | A wide quote is rarely that stale.',
      { where: board(), target: SCOUTING, next: 'Finish' },
    ),
  ],
};
