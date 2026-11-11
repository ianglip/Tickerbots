/**
 * Unit 2, lesson 2: run a market maker. It tames the level's oversized quote (size, width, skew, expiry),
 * then gives the bot three kinds of weather: in a calm market it quotes around the real price, in a
 * choppy one it steps just in front of the rivals, and in a rough one it stands aside. The bot it ends
 * with earns all three stars of level 3.
 */
import {
  board,
  check,
  click,
  field,
  look,
  once,
  PIT,
  PLAY,
  PLAYING,
  part,
  pick,
  RESULTS,
  RUN,
  START,
  speed,
  TO_BELL,
  task,
  ticket,
  type,
  until,
} from '../kit.ts';
import { amount, findAct, findIf, isChild, parentOf, priority, setting, tickets } from '../q.ts';
import type { Ctx, Walk } from '../types.ts';

const WIDTH = 'width (× Street half-spread)';
const EXPIRES = 'expires after (ticks, 0 = never)';
const IMPROVE = 'step in front of rivals by';
const FLOOR = 'never closer than (× Street half-spread)';
/** Volatility, in bp a tick: above the first the market is rough, above the second it is choppy. */
const ROUGH = 10;
const CHOPPY = 6;

/** The ticket with this id on the board: a ring can follow it whatever its sentence says. */
const at = (id: string | null) => (id ? `.playbook .tree-canvas .ticket[data-id="${id}"]` : null);
const quotes = (c: Ctx) =>
  tickets(c.pb)
    .filter(([, n]) => n.kind === 'act' && n.a === 'quote')
    .map(([id]) => id);
/** The quote for calm markets: the one that hangs straight off Start. */
const calm = (c: Ctx) => quotes(c).find((id) => parentOf(c.pb, id) === c.pb.root) ?? null;
/** The Volatility check that opens above this many bp a tick. */
const vol = (c: Ctx, over: number) =>
  findIf(c.pb, 'vol', (n) => n.op === '>' && 'c' in n.rhs && Number(n.rhs.c) === over);
/** A Volatility check that is on the board and still waiting for its value. */
const freshVol = (c: Ctx) =>
  tickets(c.pb).find(
    ([id, n]) => n.kind === 'if' && n.s.id === 'vol' && id !== vol(c, ROUGH) && id !== vol(c, CHOPPY),
  )?.[0] ?? null;
/** The quote that hangs under the "choppy" check, whatever it is priced against. */
const second = (c: Ctx) => quotes(c).find((id) => isChild(c.pb, vol(c, CHOPPY), id)) ?? null;
const set = (c: Ctx, id: string | null, name: string, want: number) => amount(c.pb, id, name) === want;
/** The field of the selected ticket, or the ticket itself while it is not the one selected. */
const fieldOn = (c: Ctx, id: string | null, label: string) =>
  id === null ? null : c.s.selected === id ? field(label) : at(id);

export const walk: Walk = {
  id: 'quote-sides',
  kind: 'hints',
  unit: 2,
  title: 'Quote both sides',
  blurb: 'Run a market maker: set its width, its size and its skew, and keep its inventory in hand.',
  minutes: 6,
  levelId: 'L3',
  covers: ['action.quote', 'action.hold', 'board.order'],
  steps: [
    look(
      'qs-maker',
      'A maker quotes both sides',
      'This bot is a Maker. Its one ticket, Quote, keeps a bid and an offer around the real price and replaces them every tick. When a seller hits the bid and a buyer lifts the offer, it keeps the gap between the two.',
      'This bot is a maker. One ticket, Quote. A bid and an offer, every tick. | It earns the gap between them.',
      { where: board(), target: '.playbook .tree-canvas' },
    ),
    look(
      'qs-drown',
      'Too much stock on a trending day',
      'The starter quotes 20% of its cap on each side. On a day that trends, one side keeps filling until the bot holds nearly all it is allowed to, and the price keeps moving against it. The second star allows 300 shares.',
      'The starter quotes big. On a trending day one side keeps filling, and it holds far too much. | The second star allows three hundred shares.',
      { target: '.goals' },
    ),
    task(
      'qs-size',
      'Quote small',
      'Click the Quote ticket and set its size to 3. Each side now shows 3% of your cap, about 70 shares, so a run of one-sided trades cannot build a big position.',
      "Click the quote, and set its size to three. | With small quotes, a run of one-sided trades can't build a big position.",
      {
        target: (c) => fieldOn(c, calm(c), 'size'),
        checks: [
          once('Select the Quote ticket', (c) => c.s.selected !== null && c.s.selected === calm(c)),
          check('Size: 3', (c) => set(c, calm(c), 'size', 3)),
        ],
        auto: [click(ticket('Quote')), type(field('size'), '3')],
      },
    ),
    task(
      'qs-width',
      'Quote a little wider',
      'Width is how far from the real price your quotes wait, counted in Street half-spreads. At 1 you quote level with the Street, and you are filled first when the price moves against you. Set width to 1.5.',
      "Width is how far out you quote. At one, you're level with the Street, and filled first when it moves. | Make it one and a half.",
      {
        target: (c) => fieldOn(c, calm(c), WIDTH),
        checks: [check('Width: 1.5', (c) => set(c, calm(c), 'width', 1.5))],
        auto: [click(ticket('Quote')), type(field(WIDTH), '1.5')],
      },
    ),
    task(
      'qs-skew',
      'Skew against your position',
      'Inventory skew shifts both quotes away from what you already hold. When you are long, both drop: you sell sooner and buy later, so your trades bring the position back towards zero. Set it to 100.',
      'Skew moves both quotes against what you hold. Long, they drop: you sell sooner, and buy later. | Set it to a hundred.',
      {
        target: (c) => fieldOn(c, calm(c), 'inventory skew'),
        checks: [check('Inventory skew: 100', (c) => set(c, calm(c), 'skew', 100))],
        auto: [click(ticket('Quote')), type(field('inventory skew'), '100')],
      },
    ),
    task(
      'qs-expires',
      'Let old quotes expire',
      'While this ticket runs, it replaces its quotes every tick. When another rule takes over, the last pair would stay in the book and go stale. Set “expires after” to 2, so they are removed two ticks later.',
      'If another rule takes over, old quotes would sit in the book. | Set expires after to two ticks, and they are removed.',
      {
        target: (c) => fieldOn(c, calm(c), EXPIRES),
        checks: [check('Expires after: 2', (c) => set(c, calm(c), 'ttl', 2))],
        auto: [click(ticket('Quote')), type(field(EXPIRES), '2')],
      },
    ),
    task(
      'qs-rough',
      'A rule for a volatile market',
      'Halfway through this session the price starts to jump. Click Start, then Volatility in the parts list, and set its Value to 10. Volatility is the typical move of the real price in one tick, in bp.',
      'Halfway through, the price starts to jump. Start, then Volatility. Value, ten. | Ten basis points a tick is very volatile.',
      {
        target: (c) => {
          if (vol(c, ROUGH)) return null;
          const fresh = freshVol(c);
          if (fresh) return fieldOn(c, fresh, 'Value');
          return c.s.selected === c.pb.root ? part('Volatility') : START;
        },
        checks: [check('Add Volatility, with Value 10', (c) => vol(c, ROUGH) !== null)],
        auto: [click(START), click(part('Volatility')), type(field('Value'), String(ROUGH))],
      },
    ),
    task(
      'qs-hold',
      'Stop quoting when it jumps',
      'With that check selected, click Hold. Above 10 bp a tick the bot now does nothing, and its last quotes expire two ticks later. Then select the check again and press Move earlier, so the volatility rule is read first.',
      'Under it, Hold. When the price jumps, the bot stops quoting. | Then move the rule earlier, so it is read first.',
      {
        target: (c) => {
          const id = vol(c, ROUGH);
          if (!id) return null;
          if (c.s.selected !== id) return at(id);
          return isChild(c.pb, id, findAct(c.pb, 'hold')) ? 'text:Move earlier@.inspector' : part('Hold');
        },
        checks: [
          check('Put Hold under the Volatility check', (c) =>
            isChild(c.pb, vol(c, ROUGH), findAct(c.pb, 'hold')),
          ),
          check('Make that check ticket 1', (c) => priority(c.pb, vol(c, ROUGH)) === 1),
        ],
        auto: [
          click(ticket('Volatility > 10')),
          click(part('Hold')),
          click(ticket('Volatility > 10')),
          click('text:Move earlier@.inspector'),
        ],
      },
    ),
    task(
      'qs-choppy',
      'Medium volatility',
      'Now the middle. Click Start, add Volatility again and set its Value to 6. With that check selected, click Quote: a second quote, for medium volatility, goes under it.',
      'Now medium volatility. Start, Volatility again, value six. | And under it, a second quote.',
      {
        target: (c) => {
          const id = vol(c, CHOPPY);
          if (id) return second(c) ? null : c.s.selected === id ? part('Quote') : at(id);
          const fresh = freshVol(c);
          if (fresh) return fieldOn(c, fresh, 'Value');
          return c.s.selected === c.pb.root ? part('Volatility') : START;
        },
        checks: [
          check('Add Volatility, with Value 6', (c) => vol(c, CHOPPY) !== null),
          check('Put a Quote under it', (c) => second(c) !== null),
        ],
        auto: [
          click(START),
          click(part('Volatility')),
          type(field('Value'), String(CHOPPY)),
          click(part('Quote')),
        ],
      },
    ),
    task(
      'qs-rival',
      'Price against the best rival',
      'On the new quote, set “price against” to “the best rival quote”. It no longer chooses its own distance: it steps just in front of the best quote a rival has in the book. Set its size to 3 as well.',
      "Set price against to the best rival quote. | Now it doesn't lead. It steps just in front of the best rival. Size, three.",
      {
        target: (c) => {
          const id = second(c);
          if (!id || c.s.selected !== id) return at(id);
          return setting(c.pb, id, 'vs') === 'rival' ? field('size') : field('price against');
        },
        checks: [
          check('Price against: the best rival quote', (c) => setting(c.pb, second(c), 'vs') === 'rival'),
          check('Size: 3', (c) => set(c, second(c), 'size', 3)),
        ],
        auto: [
          click(ticket('Quote: 1× Street width'), (c) => setting(c.pb, second(c), 'vs') !== 'rival'),
          click(ticket('in front of rivals'), (c) => setting(c.pb, second(c), 'vs') === 'rival'),
          pick(field('price against'), 'rival'),
          type(field('size'), '3'),
        ],
      },
    ),
    task(
      'qs-floor',
      'How far in front, how close',
      '“step in front of rivals by” is how many cents it improves on the rival’s price: set it to 2. “never closer than” is its floor, in Street half-spreads, however tight the rival quotes: set it to 1.5.',
      'Step in front by two cents. | And never closer than one and a half Street half-spreads, however tight the rival gets.',
      {
        target: (c) => {
          const id = second(c);
          if (!id || c.s.selected !== id) return at(id);
          return set(c, id, 'improve', 2) ? field(FLOOR) : field(IMPROVE);
        },
        checks: [
          check('Step in front of rivals by: 2', (c) => set(c, second(c), 'improve', 2)),
          check('Never closer than: 1.5', (c) => set(c, second(c), 'floor', 1.5)),
        ],
        auto: [click(ticket('in front of rivals')), type(field(IMPROVE), '2'), type(field(FLOOR), '1.5')],
      },
    ),
    task(
      'qs-order',
      'High, medium, low',
      'Order decides which rule wins. Select the “Volatility > 6” check and press Move earlier once, so it sits between the rule for high volatility and the plain quote. Read the board left to right: high, medium, low.',
      'Order decides which rule wins. Move the six earlier, once. | Left to right: high volatility, medium, low.',
      {
        target: (c) => {
          const id = vol(c, CHOPPY);
          return c.s.selected === id ? 'text:Move earlier@.inspector' : at(id);
        },
        read: ['.playbook .tree-canvas'],
        checks: [
          check('Volatility > 10 is ticket 1', (c) => priority(c.pb, vol(c, ROUGH)) === 1),
          check('Volatility > 6 is ticket 2', (c) => priority(c.pb, vol(c, CHOPPY)) === 2),
          check('The calm quote comes last', (c) => priority(c.pb, calm(c)) === 3),
        ],
        auto: [click(ticket('Volatility > 6')), click('text:Move earlier@.inspector')],
      },
    ),
    task(
      'qs-run',
      'Run the session',
      'Give the analyst a moment. The three stars should each show a tick: a profit, never more than 300 shares, and the hidden days. Then press Run session.',
      'Check the stars. A tick on each. | Then run your maker.',
      {
        target: RUN,
        tag: 'Press this',
        read: ['.goals'],
        checks: [check('Run the session', (c) => c.s.run?.levelId === 'L3' && c.s.screen === 'arena')],
        auto: [click(RUN), until('.pit')],
      },
    ),
    look(
      'qs-watch',
      'Watch the inventory',
      'Under the lanes, Position shows what you hold. Small quotes and skew keep it near the middle. Halfway through, the price starts to jump: the bot stops quoting, and starts again when volatility drops.',
      'Watch your position. It stays near the middle. | Halfway through, the price starts to jump, and the bot stops quoting.',
      { where: PIT, target: '.floor', pit: PLAYING },
    ),
    task(
      'qs-end',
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
      'qs-stars',
      'Three stars for the maker',
      'A profit, never more than 300 shares, and the hidden days: three stars. A maker’s work is not picking a direction. It is choosing how far out to stand, how much to show, and when to step aside.',
      "Three stars. | A maker doesn't pick a direction. It picks how far out to stand, how much to show, and when to step aside.",
      { target: '.res-score', pit: RESULTS, next: 'Finish' },
    ),
  ],
};
