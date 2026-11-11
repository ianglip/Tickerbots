/**
 * Unit 3: hunt stale quotes. From the level's lone Hold it builds a sniper: take a rival's quote the real
 * price has left behind, only when the edge clears the fee, and leave by waiting at the Street's price
 * instead of paying its spread. A second check keeps it from buying into a stampede, and an empty check
 * at the front measures how lazy the rival is. The bot it ends with earns all three stars of level 4.
 */
import {
  board,
  check,
  click,
  drag,
  field,
  look,
  PIT,
  PLAY,
  PLAYING,
  part,
  pick,
  RESULTS,
  RUN,
  START,
  scene,
  speed,
  TO_BELL,
  task,
  tick,
  ticket,
  type,
  until,
} from '../kit.ts';
import { amount, findAct, findIf, ifAt, isChild, parentOf, priority, setting, tests, tickets } from '../q.ts';
import type { Ctx, Walk } from '../types.ts';

const FROM = 'limit measured from';
const LIMIT = 'limit (cents worse)';
const BIDS = 1;
const ASKS = -1;

/** The ticket with this id on the board: a ring can follow it whatever its sentence says. */
const at = (id: string | null) => (id ? `.playbook .tree-canvas .ticket[data-id="${id}"]` : null);
/** The field of the selected ticket, or the ticket itself while it is not the one selected. */
const fieldOn = (c: Ctx, id: string | null, label: string) =>
  id === null ? null : c.s.selected === id ? field(label) : at(id);
/** The first check on a stale offer: the one the lesson builds first. */
const askEdge = (c: Ctx) => findIf(c.pb, 'edge', (n) => (n.s.a?.side ?? ASKS) === ASKS);
/** The second Stale edge check, which becomes the one on stale bids. */
const bidEdge = (c: Ctx) =>
  tickets(c.pb).find(([id, n]) => n.kind === 'if' && n.s.id === 'edge' && id !== askEdge(c))?.[0] ?? null;
const takes = (c: Ctx) =>
  tickets(c.pb)
    .filter(([, n]) => n.kind === 'act' && n.a === 'take')
    .map(([id]) => id);
/** The Take that buys the stale offer: the first one made. */
const buyTake = (c: Ctx) => takes(c)[0] ?? null;
/** The Take under the bids check, which is set to sell. */
const sellTake = (c: Ctx) => takes(c).find((id) => isChild(c.pb, bidEdge(c), id)) ?? null;
/** A Take that only fills at least a cent better than the real price. */
const snipes = (c: Ctx, id: string | null) =>
  setting(c.pb, id, 'vs') === 'real' && amount(c.pb, id, 'limit') === -1;
const flatCheck = (c: Ctx) => findIf(c.pb, 'position');
const exit = (c: Ctx) => findAct(c.pb, 'close');
const flow = (c: Ctx) => findIf(c.pb, 'tape_flow');
const flowSet = (c: Ctx) => ifAt(c.pb, flow(c))?.s.a?.n === 6 && tests(c.pb, flow(c), ['>'], -2500);
const probe = (c: Ctx) => findIf(c.pb, 'quote_age');

export const walk: Walk = {
  id: 'stale-quotes',
  kind: 'hints',
  unit: 3,
  title: 'Hunt stale quotes',
  blurb:
    'Find a quote the price has left behind, take it only when it pays, and get out without giving it back.',
  minutes: 6,
  levelId: 'L4',
  covers: ['action.take', 'action.close', 'ticket.args', 'ticket.invert', 'board.nest'],
  steps: [
    scene(
      'sq-idea',
      'Quotes go stale',
      'A quote is an order to trade at a stated price. When the real price jumps and the quote is not moved, it is left behind: an offer to sell below what the stock is now worth. Taking it is called a snipe: you buy for less than the stock is worth right now.',
      "A quote is an order at a fixed price. | When the price jumps and the quote doesn't move, taking it is called a snipe.",
      { next: 'Open the workshop' },
    ),
    look(
      'sq-larry',
      'Meet Lazy Larry',
      'Larry is a maker who moves his quotes only every few ticks, and this open is jumpy. Your starter bot does nothing at all: one Hold. You will teach it to take Larry’s stale quotes, and then to get out without handing the money back.',
      "That's Lazy Larry. He moves his quotes every few ticks, and this open is jumpy. | Your bot just holds. Let's fix that.",
      { where: board(), target: '.mission-tags .rival' },
    ),
    task(
      'sq-clear',
      'Nothing runs after a Hold',
      'The bot does the first action it reaches, and a Hold can always act. So no ticket placed after this one would ever run. Select the Hold and press Delete.',
      'A bot does the first action it reaches. And a hold can always act. | So clear it off: select it, and delete.',
      {
        target: (c) => {
          const id = findAct(c.pb, 'hold');
          return id && c.s.selected === id ? 'text:Delete@.inspector' : at(id);
        },
        checks: [check('Delete the Hold', (c) => findAct(c.pb, 'hold') === null)],
        auto: [click(ticket('Hold')), click('text:Delete@.inspector')],
      },
    ),
    task(
      'sq-edge',
      'Find a stale offer',
      'Click Start, then Stale edge in the parts list, and set its Value to 1. Stale edge is how many cents a rival’s offer sits under the real price. Its side is set to “asks (sellers)”: the offers.',
      "Start, then Stale edge. Value, one. | That's how far a rival's offer sits under the real price. A cent or more is worth taking.",
      {
        target: (c) => {
          const id = askEdge(c);
          if (!id) return c.s.selected === c.pb.root ? part('Stale edge') : START;
          return fieldOn(c, id, 'Value');
        },
        checks: [
          check('Add a Stale edge check', (c) => askEdge(c) !== null),
          check('Value: 1', (c) => tests(c.pb, askEdge(c), ['>'], 1)),
        ],
        auto: [click(START), click(part('Stale edge')), type(field('Value'), '1')],
      },
    ),
    task(
      'sq-take',
      'Take it, but only if it pays',
      'With the check selected, click Take. Set “limit measured from” to “the real price” and “limit (cents worse)” to -1. It now buys only an offer at least 1¢ under the real price, and never pays the Street’s.',
      'Under it, Take. Measure the limit from the real price, and set it to minus one. | It only buys an offer a cent under.',
      {
        target: (c) => {
          const id = buyTake(c);
          if (!id) return c.s.selected === askEdge(c) ? part('Take') : at(askEdge(c));
          if (c.s.selected !== id) return at(id);
          return setting(c.pb, id, 'vs') === 'real' ? field(LIMIT) : field(FROM);
        },
        checks: [
          check('Put a Take under the check', (c) => isChild(c.pb, askEdge(c), buyTake(c))),
          check('Limit measured from: the real price', (c) => setting(c.pb, buyTake(c), 'vs') === 'real'),
          check('Limit (cents worse): -1', (c) => snipes(c, buyTake(c))),
        ],
        auto: [
          click(ticket('Stale edge (asks)')),
          click(part('Take')),
          pick(field(FROM), 'real'),
          type(field(LIMIT), '-1'),
        ],
      },
    ),
    look(
      'sq-fee',
      'Why minus one',
      'Every take pays a fee of 0.3¢ a share. With a limit of -1, each snipe starts at least 1¢ ahead, so none can lose to the fee. That is the second star. Size hardly matters here: a stale quote is only so big.',
      'Every take pays a fee. A third of a cent a share. | Start a full cent ahead, and no snipe can lose to it.',
      { target: '.goals' },
    ),
    task(
      'sq-bids',
      'Stale bids',
      'A stale bid is the opposite case: a rival still bidding more than the stock is worth. Click Start, add Stale edge again, set its side to “bids (buyers)” and its Value to 1.',
      'A stale bid is the opposite. A rival bidding too much. | Start, Stale edge again. Side, bids. Value, one.',
      {
        target: (c) => {
          const id = bidEdge(c);
          if (!id) return c.s.selected === c.pb.root ? part('Stale edge') : START;
          if (c.s.selected !== id) return at(id);
          return (ifAt(c.pb, id)?.s.a?.side ?? ASKS) === BIDS ? field('Value') : field('side');
        },
        checks: [
          check('Add a second Stale edge check', (c) => bidEdge(c) !== null),
          check('Side: bids (buyers)', (c) => (ifAt(c.pb, bidEdge(c))?.s.a?.side ?? ASKS) === BIDS),
          check('Value: 1', (c) => tests(c.pb, bidEdge(c), ['>'], 1)),
        ],
        auto: [
          click(START),
          click(part('Stale edge')),
          pick(field('side'), String(BIDS)),
          type(field('Value'), '1'),
        ],
      },
    ),
    task(
      'sq-sell',
      'Sell into it',
      'With that check selected, click Take again. Set its side to sell, “limit measured from” to “the real price” and the limit to -1. It sells only to a bid at least 1¢ above the real price.',
      'Under it, another take. Side, sell. From the real price, minus one. | It sells only to a bid a cent too high.',
      {
        target: (c) => {
          const id = sellTake(c);
          if (!id) return c.s.selected === bidEdge(c) ? part('Take') : at(bidEdge(c));
          if (c.s.selected !== id) return at(id);
          if (setting(c.pb, id, 'side') !== 'sell') return field('side');
          return setting(c.pb, id, 'vs') === 'real' ? field(LIMIT) : field(FROM);
        },
        checks: [
          check('Put a Take under the bids check', (c) => sellTake(c) !== null),
          check('Side: sell', (c) => setting(c.pb, sellTake(c), 'side') === 'sell'),
          check('From the real price, limit -1', (c) => snipes(c, sellTake(c))),
        ],
        auto: [
          click(ticket('Stale edge (bids)')),
          click(part('Take')),
          pick(field('side'), 'sell'),
          pick(field(FROM), 'real'),
          type(field(LIMIT), '-1'),
        ],
      },
    ),
    task(
      'sq-flat',
      'A way out',
      'Each snipe leaves you holding shares. Click Start, add Position, set its Test to “equals” and tick Invert. Invert turns a check around: “Position = 0” becomes “not flat”, long or short. Then click Close.',
      'Now a way out. Start, Position, equals zero. Then tick Invert: not flat. | Under it, Close.',
      {
        target: (c) => {
          const id = flatCheck(c);
          if (!id) return c.s.selected === c.pb.root ? part('Position') : START;
          if (isChild(c.pb, id, exit(c))) return null;
          if (c.s.selected !== id) return at(id);
          if (!tests(c.pb, id, ['=='], 0)) return field('Test');
          return ifAt(c.pb, id)?.not === true ? part('Close') : field('Invert');
        },
        checks: [
          check('Add Position, with Test: equals', (c) => tests(c.pb, flatCheck(c), ['=='], 0)),
          check('Tick Invert', (c) => ifAt(c.pb, flatCheck(c))?.not === true),
          check('Put Close under it', (c) => isChild(c.pb, flatCheck(c), exit(c))),
        ],
        auto: [
          click(START),
          click(part('Position')),
          pick(field('Test'), '=='),
          tick(field('Invert'), true),
          click(part('Close')),
        ],
      },
    ),
    look(
      'sq-giveback',
      'The exit loses what the snipes made',
      'Give the analyst a moment, then read it. Each snipe earns its edge, and Close by taking then pays the Street’s spread to get out. On this jumpy open that spread is wider than the edge, so the whole round trip loses.',
      "Read the analyst. Every snipe earns its edge. | Then the exit pays the Street's spread, which costs more than the snipe made.",
      { target: '.analyst' },
    ),
    task(
      'sq-how',
      'Exit by posting',
      'Select the Close ticket. Set “how” to “posting at the Street price”: it waits for someone to come to it, and is paid the spread on the way out. Set “percent of position” to 50, to leave in two halves.',
      'Change how it closes. Posting at the Street price. And fifty percent at a time. | It waits to be paid on the way out.',
      {
        target: (c) => {
          const id = exit(c);
          if (!id || c.s.selected !== id) return at(id);
          return setting(c.pb, id, 'mode') === 'street' ? field('percent of position') : field('how');
        },
        checks: [
          check('How: posting at the Street price', (c) => setting(c.pb, exit(c), 'mode') === 'street'),
          check('Percent of position: 50', (c) => amount(c.pb, exit(c), 'pct') === 50),
        ],
        auto: [
          click(ticket('Close 100% by taking')),
          pick(field('how'), 'street'),
          type(field('percent of position'), '50'),
        ],
      },
    ),
    task(
      'sq-flow',
      'Don’t buy into heavy selling',
      'Tape flow is shares bought minus shares sold over the last few ticks. Select the “Stale edge (asks)” check and click Tape flow. Set its ticks to 6 and its Value to -2500. Then drag the “Take: buy” ticket onto it: a check only guards what hangs under it.',
      "One more check. Tape flow: shares bought, minus shares sold. | Six ticks, above minus twenty-five hundred. Don't buy into heavy selling.",
      {
        target: (c) => {
          const id = flow(c);
          if (!id) return c.s.selected === askEdge(c) ? part('Tape flow') : at(askEdge(c));
          if (flowSet(c)) return at(buyTake(c));
          if (c.s.selected !== id) return at(id);
          return ifAt(c.pb, id)?.s.a?.n === 6 ? field('Value') : field('ticks');
        },
        tag: (c) => (flowSet(c) ? 'Drag this onto Tape flow' : null),
        checks: [
          check('Add Tape flow under the asks check', (c) => {
            const id = flow(c);
            return id !== null && parentOf(c.pb, id) === askEdge(c);
          }),
          check('Ticks: 6, Value: -2500', flowSet),
          check('Put the Take that buys under it', (c) => isChild(c.pb, flow(c), buyTake(c))),
        ],
        auto: [
          click(ticket('Stale edge (asks)')),
          click(part('Tape flow')),
          type(field('ticks'), '6'),
          type(field('Value'), '-2500'),
          drag(ticket('Take: buy'), ticket('Tape flow'), 'into'),
        ],
      },
    ),
    task(
      'sq-probe',
      'Measure before you build',
      'How lazy is Larry? Drag Rival quote age from the parts list to the front of the board and set its Value to 2. With nothing under it, it changes nothing the bot does, but its meter will count how often Larry’s offer is over 2 ticks old.',
      'How lazy is Larry? Drag Rival quote age to the front. Value, two. | Nothing under it. It only measures.',
      {
        target: (c) => (probe(c) ? fieldOn(c, probe(c), 'Value') : part('Rival quote age')),
        tag: (c) => (probe(c) ? null : 'Drag this to the front'),
        checks: [
          check('Put Rival quote age first, with nothing under it', (c) => {
            const n = ifAt(c.pb, probe(c));
            return n !== null && n.ch.length === 0 && priority(c.pb, probe(c)) === 1;
          }),
          check('Value: 2', (c) => tests(c.pb, probe(c), ['>'], 2)),
        ],
        auto: [
          drag(part('Rival quote age'), ticket('Stale edge (asks)'), 'before'),
          type(field('Value'), '2'),
        ],
      },
    ),
    task(
      'sq-run',
      'Run the session',
      'Give the analyst a moment, then read the meter on the first ticket: about a third of the time, Larry’s offer is more than 2 ticks old. That is your opening. Press Run session.',
      "Read the meter on that first ticket. A third of the time, Larry's offer is old. | That's your opening. Run it.",
      {
        target: RUN,
        tag: 'Press this',
        read: [ticket('Rival quote age')],
        checks: [check('Run the session', (c) => c.s.run?.levelId === 'L4' && c.s.screen === 'arena')],
        auto: [click(RUN), until('.pit')],
      },
    ),
    look(
      'sq-chart',
      'Snipes on the chart',
      'Triangles on the chart are your trades: up for a buy, down for a sell. A snipe lands just after the price jumps away from Larry’s quote. The exit follows a few ticks later, waiting at the Street’s price.',
      "Watch the chart. A jump, then a triangle: that's a snipe. | The exit comes a few ticks later, at the Street's price.",
      { where: PIT, target: '.chart-cell', pit: PLAYING },
    ),
    task(
      'sq-end',
      'Play to the closing bell',
      'Set the speed to 1000× and let the session run out. The results open by themselves.',
      'Run it out. A thousand times. | The results open at the bell.',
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
      'sq-stars',
      'An edge that beats its costs',
      'No snipe lost to the fee, and the patient exit kept what the snipes earned. With a star on this level, Lazy Larry’s own playbook opens in the workshop’s analyst column: read how he quotes, and why he is slow.',
      'No snipe lost to the fee, and the exit kept the edge. | An edge only counts if it beats its costs.',
      { target: '.res-score', pit: RESULTS, next: 'Finish' },
    ),
  ],
};
