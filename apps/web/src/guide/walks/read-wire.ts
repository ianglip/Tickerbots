/**
 * The first lesson of the news unit, on level 6: give the news desk a reader that tells good news from
 * bad, and make the bot buy only the good. It starts from the level's own fund and ends with one that
 * earns the first star and the hidden-day star, with the second star left to find.
 */
import {
  botTab,
  cardButton,
  cardHead,
  DESK_TAB,
  inCard,
  PLAY,
  PREVIEW,
  readerAt,
  reveal,
  speed,
  thereAndBack,
} from '../deskkit.ts';
import {
  board,
  check,
  click,
  DESK,
  drag,
  field,
  look,
  PIT,
  part,
  pick,
  RESULTS,
  RUN,
  scene,
  TO_BELL,
  task,
  ticket,
  type,
  until,
  wait,
} from '../kit.ts';
import { findAct, findIf, isChild, tests } from '../q.ts';
import type { Ctx, Walk } from '../types.ts';

const BAD_WORDS = 'Also count as bad words';
const FLOOR = 'Only if the score is at least';

/** The check that asks whether the news has only just landed. */
const fresh = (c: Ctx) => findIf(c.pb, 'signal_age', (n) => n.op === '<' || n.op === '<=');
/** The check on what the desk said about it. */
const said = (c: Ctx) => findIf(c.pb, 'signal');
const take = (c: Ctx) => findAct(c.pb, 'take');

/** Try a word of your own on the word counter, then take it out again. */
const words = thereAndBack(
  (c) => readerAt(c)?.words?.down.includes('meeting') === true,
  (c) => (readerAt(c)?.words?.down.length ?? 0) === 0,
);
/** Try the full text, then go back to the headline. */
const full = thereAndBack(
  (c) => readerAt(c)?.part === 'full',
  (c) => readerAt(c)?.part === 'headline',
);

export const walk: Walk = {
  id: 'read-wire',
  kind: 'hints',
  unit: 5,
  title: 'Read the wire',
  blurb: 'Put a reader on the news desk that tells good news from bad, and make your bot buy only the good.',
  minutes: 7,
  levelId: 'L6',
  covers: [
    'fund.tabs',
    'desk.model',
    'desk.part',
    'desk.words',
    'desk.signal',
    'desk.thresholds',
    'desk.preview',
    'ticket.args',
    'pit.news',
    'pit.fund',
  ],
  steps: [
    scene(
      'rw-news',
      'News moves prices',
      'A headline lands, and a few ticks later the price follows. A bot cannot read, so your fund gets a news desk that reads for it. On these practice days a story starts to move the price a few ticks after it lands. Real news makes no such promise.',
      "News moves prices. A headline lands, and a few ticks later the price follows. | Read it first, and you're ahead of the move.",
      { next: 'Open the workshop' },
    ),
    look(
      'rw-fund',
      'You run a fund now',
      'From this level on you run a fund. This bar has a tab for each of its bots, and one for the news desk they all use. Here that is one bot, the Scalper, and a desk with one reader.',
      'You run a fund now. A tab for every bot, and one for the news desk they share.',
      { where: board(), target: '.fund-tabs' },
    ),
    look(
      'rw-starter',
      'It buys every headline',
      'The starter bot buys whenever signal A is fresh, and sells 25 ticks later. Signal A is whatever the news desk sends. Today the desk only says that something was published, so the bot buys bad news as gladly as good.',
      "The starter buys every headline. Good news, bad news, it can't tell. | The desk only says that something landed.",
      { target: '.playbook .tree-canvas' },
    ),
    task(
      'rw-desk',
      'Open the news desk',
      'Press the News desk tab, beside the Scalper’s.',
      'So open the news desk.',
      {
        target: DESK_TAB,
        tag: 'Press this',
        checks: [check('Open the news desk', (c) => c.s.deskOpen)],
        auto: [click(DESK_TAB)],
      },
    ),
    look(
      'rw-reader',
      'A reader, in four steps',
      'A reader does four things: it watches a source, tidies what comes in, reads each item with a model, and sends a number to a signal your bots can check.',
      'This is a reader. It watches a source, tidies what comes in, reads every item, and sends your bots a number.',
      { where: DESK, target: cardHead(), enter: reveal(cardHead(), 'start') },
    ),
    look(
      'rw-preview',
      'Today’s news, through this desk',
      'Under the reader is today’s news, with what the desk made of every item. A chip is a signal: its letter and its score. Every score is 0, because the Any news model never picks a side. Stories about other companies are skipped.',
      "And this is its work. Today's news, and what the desk made of every item. | Every score is zero. It never takes a side.",
      { target: PREVIEW, enter: reveal(PREVIEW, 'start') },
    ),
    task(
      'rw-model',
      'A model that takes a side',
      'Under Read, change Model to Word counter. It counts the good words and the bad words in a headline, needs one tick to do it, and costs $1 an item.',
      'Change the model to the word counter. It counts good words and bad words. | One tick, and a dollar an item.',
      {
        target: inCard('Model'),
        enter: reveal(inCard('Model')),
        checks: [check('Model: Word counter', (c) => readerAt(c)?.model === 'lexicon')],
        auto: [pick(inCard('Model'), 'lexicon')],
      },
    ),
    look(
      'rw-scores',
      'Now it picks a side',
      'Read the chips again. Good news scores above zero and bad news below, on a scale from −100 to +100. Three headlines about meetings and dates still score 0: they say nothing about the business.',
      'Look again. Good news, above zero. Bad news, below. | And three headlines that say nothing at all.',
      { target: PREVIEW, enter: reveal(PREVIEW, 'start') },
    ),
    task(
      'rw-floor',
      'Drop low scores',
      'Under Send, set “Only if the score is at least” to 20. A headline that scores less is read, paid for and dropped, so it never reaches your bot. The box beside it does the same for confidence: how sure the model is, from 0 to 100.',
      'Set the minimum score to twenty. Low-scoring headlines are read, paid for, and dropped. | They never reach your bot.',
      {
        target: inCard(FLOOR),
        enter: reveal(inCard(FLOOR)),
        checks: [check('Only if the score is at least: 20', (c) => readerAt(c)?.minScore === 20)],
        auto: [type(inCard(FLOOR), '20')],
      },
    ),
    task(
      'rw-words',
      'Words of your own',
      'The word counter has its own lists, and you can add to them. Type meeting into “Also count as bad words” and watch today’s news: two harmless headlines now read as bad news. Then clear the box again.',
      'You can teach it words of your own. Add one, and watch the news. | A wrong word is a false alarm, so take it back out.',
      {
        target: inCard(BAD_WORDS),
        read: ['.desk-preview'],
        enter: (c) => {
          words.enter();
          reveal(inCard(BAD_WORDS))(c);
        },
        checks: [
          check('Type meeting into “Also count as bad words”', words.there),
          check('Then clear the box', words.back),
        ],
        auto: [type(inCard(BAD_WORDS), 'meeting'), wait(1_400), type(inCard(BAD_WORDS), '')],
      },
    ),
    task(
      'rw-full',
      'Headline, or the full text',
      'Under Read, press Full text. The reader now reads the whole item: its scores are surer, they arrive a tick later, and each costs twice as much. The line under the buttons says so. Then press Headline again.',
      'A reader can take the headline, or the full text. | Full text is surer, a tick slower, and twice the price.',
      {
        target: () => (full.tried() ? cardButton('Headline') : cardButton('Full text')),
        enter: (c) => {
          full.enter();
          reveal(cardButton('Full text'))(c);
        },
        checks: [check('Press Full text', full.there), check('Then press Headline again', full.back)],
        auto: [click(cardButton('Full text')), wait(1_400), click(cardButton('Headline'))],
      },
    ),
    look(
      'rw-signal',
      'Which signal it writes to',
      'A desk has four signals, A to D. This reader writes its score to signal A, and each check on your bot’s board says which signal it reads. With one reader, A is all you need.',
      "A desk has four signals. A to D. | This reader writes to A, and your bot's checks read A.",
      { target: inCard('Signal'), enter: reveal(inCard('Signal')) },
    ),
    task(
      'rw-board',
      'Back to the bot',
      'The desk now tells good news from bad, and the bot does not ask yet. Press the Scalper tab.',
      "The desk can tell good from bad now. | The bot isn't asking yet. Back to the Scalper.",
      {
        target: botTab(),
        tag: 'Press this',
        checks: [check('Open the Scalper’s board', (c) => !c.s.deskOpen)],
        auto: [click(botTab())],
      },
    ),
    task(
      'rw-check',
      'Ask what the news said',
      'Select the ticket “Signal age (A) < 2 ticks”, then click News signal in the parts list, under Check the news desk. News signal is the score your desk sent.',
      'Select the first ticket. Then, in your parts, News signal. | That is the score your desk just sent.',
      {
        where: board(),
        target: (c) => (c.s.selected === fresh(c) ? part('News signal') : ticket('Signal age (A) <')),
        checks: [
          check('Add a News signal check under “Signal age (A) < 2 ticks”', (c) =>
            isChild(c.pb, fresh(c), said(c)),
          ),
        ],
        auto: [click(ticket('Signal age (A) <')), click(part('News signal'))],
      },
    ),
    task(
      'rw-good',
      'Only good news',
      'The new ticket reads “News signal (A) > 0”. Set its Value to 20, so only clearly good news passes. The setting named signal says which of the desk’s four signals it reads: leave it on A.',
      'Set its value to twenty. Now only clearly good news gets through. | The signal setting stays on A.',
      {
        target: (c) => (c.s.selected === said(c) ? field('Value') : ticket('News signal')),
        checks: [check('News signal is above 20', (c) => tests(c.pb, said(c), ['>', '>='], 20))],
        auto: [click(ticket('News signal')), type(field('Value'), '20')],
      },
    ),
    task(
      'rw-nest',
      'Put the buy under it',
      'Drag the yellow Take ticket onto the News signal ticket. The bot now buys only when both checks pass: the news is fresh, and it is good.',
      'Now drag the Take ticket onto that check. | Fresh news, and good news. Only then does it buy.',
      {
        target: ticket('Take'),
        tag: 'Drag this onto News signal',
        checks: [
          check('The Take ticket hangs under the News signal check', (c) => isChild(c.pb, said(c), take(c))),
        ],
        auto: [drag(ticket('Take'), ticket('News signal'), 'into')],
      },
    ),
    task(
      'rw-run',
      'Run it',
      'The second rule on the board is the way out: once a story is 25 ticks old, the bot sells what it holds. Press Run session.',
      'The second rule is the way out. Once the story is old, it sells. | Run it.',
      {
        target: RUN,
        tag: 'Press this',
        checks: [check('Run the session', (c) => c.s.run?.levelId === 'L6' && c.s.screen === 'arena')],
        auto: [click(RUN), until('.pit')],
      },
    ),
    look(
      'rw-pit-news',
      'The news, as it lands',
      'The session is paused just after a good story. The panel under the chart has two tabs now: News lists each story as it lands, with what your desk made of it, and Trades is the tape. On the chart, a diamond marks each signal.',
      'Paused, just after a good story. Every headline lands here, with what your desk made of it. | And the bot bought.',
      {
        where: PIT,
        target: '.tape',
        pit: { at: 180 },
      },
    ),
    task(
      'rw-end',
      'Play to the closing bell',
      'Set the speed to 1000× and press Play. The results open when the session ends.',
      'Now play it out. A thousand times, and play.',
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
      'rw-result',
      'What the desk was worth',
      'The results now have a report on your fund: each reader’s right calls, wrong calls, false alarms and bill. Keep in mind what the practice days are: a story moves the price a few ticks after it lands, so reading fast pays more here than real news would.',
      'Your desk gets its own report: right calls, wrong calls, the bill. | Practice days make the price wait a few ticks. Real news may not.',
      { target: '.res-fund', pit: RESULTS, next: 'Finish' },
    ),
  ],
};
