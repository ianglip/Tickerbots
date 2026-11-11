/**
 * Level 8: filter a noisy news feed. The reader gets a better model, filters for stories that do not
 * matter and for repeats, and a second reader on social chatter whose rumours run ahead of the wire.
 * The bot is never touched: everything the lesson changes is on the desk.
 */
import {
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
  look,
  PIT,
  pick,
  RESULTS,
  RUN,
  TO_BELL,
  task,
  tick,
  type,
  until,
  wait,
} from '../kit.ts';
import type { Ctx, Walk } from '../types.ts';

const DROP = 'Drop items with any of these words';
const KEEP = 'Keep only items with any of these words';
const ONLY = 'Only news about HLXB';
const REPEATS = 'Drop repeats within';
const FLOOR = 'Only if the score is at least';

/** Try the "keep only" filter, then empty it again. */
const keep = thereAndBack(
  (c) => (readerAt(c)?.include.length ?? 0) > 0,
  (c) => (readerAt(c)?.include.length ?? 0) === 0,
);
/** Let the reader read every company, then keep it to this one again. */
const only = thereAndBack(
  (c) => readerAt(c)?.symbolOnly === false,
  (c) => readerAt(c)?.symbolOnly === true,
);
const results = (c: Ctx) => c.el('.results') !== null;

export const walk: Walk = {
  id: 'second-opinion',
  kind: 'hints',
  unit: 5,
  title: 'Filter a noisy news feed',
  blurb:
    'Get only right calls from a noisy news day, with filters, a better model and a second reader on another source.',
  minutes: 7,
  levelId: 'L8',
  covers: [
    'desk.reader',
    'desk.source',
    'desk.filters',
    'desk.repeats',
    'desk.model',
    'desk.signal',
    'desk.thresholds',
    'desk.preview',
    'pit.fund',
  ],
  steps: [
    look(
      'so-brief',
      'A noisy day',
      'Helix Bio’s news is noisy today: stories that sound important and are not, old stories sent twice, and wording that fools a word counter. The second star asks your desk for at least six right calls, with no wrong call and no false alarm.',
      "Helix Bio's news is noisy today. Stories that don't matter. Repeats. And wording that fools a word counter.",
      { where: board(), target: '.goals' },
    ),
    task(
      'so-desk',
      'Open the news desk',
      'Press the News desk tab.',
      'Everything today happens on the news desk.',
      {
        target: DESK_TAB,
        tag: 'Press this',
        checks: [check('Open the news desk', (c) => c.s.deskOpen)],
        auto: [click(DESK_TAB)],
      },
    ),
    look(
      'so-fooled',
      'Read it yourself',
      'Read a headline, then its chip. “Strong sales not enough to offset rising costs” is bad news, and the word counter gave it +50: it counted “strong”. “Regulator closes Helix Bio probe without penalty” is good news, and it scored −67.',
      'Read the headlines yourself, then the scores. | Strong sales, not enough. Bad news. The word counter called it good.',
      { where: DESK, target: PREVIEW, enter: reveal(PREVIEW, 'start') },
    ),
    task(
      'so-model',
      'A better model',
      'Under Read, change Model to House classifier. It was trained on thousands of past headlines and reads phrases, not single words, for two ticks and $3 an item. Then, under Send, set “Only if the score is at least” to 20.',
      'Change the model to the house classifier. It reads phrases, not single words. | Then set the minimum score to twenty.',
      {
        target: (c) => (readerAt(c)?.model === 'bayes' ? inCard(FLOOR) : inCard('Model')),
        enter: reveal(inCard('Model')),
        checks: [
          check('Model: House classifier', (c) => readerAt(c)?.model === 'bayes'),
          check('Only if the score is at least: 20', (c) => readerAt(c)?.minScore === 20),
        ],
        auto: [pick(inCard('Model'), 'bayes'), type(inCard(FLOOR), '20')],
      },
    ),
    look(
      'so-better',
      'Right calls, and false alarms',
      'Every real story is now called the right way. What is left are calls on stories that don’t matter: a museum exhibit scored as bad news, and two stories marked “Update” that the wire sent a second time. Each is a false alarm, and your bot would trade it.',
      'Every real story, called right. | What is left are false alarms. A museum exhibit, and two stories sent twice.',
      { target: PREVIEW, enter: reveal(PREVIEW, 'start') },
    ),
    task(
      'so-drop',
      'Drop stories that don’t matter',
      'Stories that don’t matter have a few words in common. Under Tidy, type museum, coffee into “Drop items with any of these words”. A dropped item is never read, so it costs nothing.',
      "Stories that don't matter have a few words in common. Drop them. | A dropped item is never read, so it costs nothing.",
      {
        target: inCard(DROP),
        enter: reveal(inCard(DROP)),
        checks: [
          check('Drop items with the word museum', (c) => readerAt(c)?.exclude.includes('museum') === true),
        ],
        auto: [type(inCard(DROP), 'museum, coffee')],
      },
    ),
    task(
      'so-keep',
      'The opposite filter',
      '“Keep only items with any of these words” works the other way: with a word in it, only items that contain one of your words get through. Type approval, see how little is left below, then clear the box.',
      'Keep only, is the opposite filter. Try a word, and see how little gets through. | Then clear it.',
      {
        target: inCard(KEEP),
        enter: (c) => {
          keep.enter();
          reveal(inCard(KEEP))(c);
        },
        checks: [
          check('Type approval into “Keep only items with any of these words”', keep.there),
          check('Then clear the box', keep.back),
        ],
        auto: [type(inCard(KEEP), 'approval'), wait(1_400), type(inCard(KEEP), '')],
      },
    ),
    task(
      'so-only',
      'Only this company',
      'The box marked “Only news about HLXB” keeps this reader to Helix Bio. Clear it, and stories about other companies are read as well: they cost money, and they can raise a signal that has nothing to do with your stock. Then switch it back on.',
      'This box keeps the reader on your company. Clear it, and see what else comes in. | Then switch it back on.',
      {
        target: inCard(ONLY),
        enter: (c) => {
          only.enter();
          reveal(inCard(ONLY))(c);
        },
        checks: [
          check('Clear “Only news about HLXB”', only.there),
          check('Then switch it back on', only.back),
        ],
        auto: [tick(inCard(ONLY), false), wait(1_400), tick(inCard(ONLY), true)],
      },
    ),
    task(
      'so-repeats',
      'Drop the repeats',
      'Set “Drop repeats within” to 80 ticks. A story that says what an earlier one said within that time is dropped, unread. Today’s two “Update” stories come 35 and 55 ticks after the first telling.',
      'Now the repeats. Eighty ticks. | A story you have already traded is not news.',
      {
        target: inCard(REPEATS),
        enter: reveal(inCard(REPEATS)),
        checks: [
          check('Drop repeats within: 80', (c) => {
            const within = readerAt(c)?.dedupe ?? 0;
            return within >= 55 && within <= 120;
          }),
        ],
        auto: [type(inCard(REPEATS), '80')],
      },
    ),
    look(
      'so-clean',
      'Six signals, all correct',
      'The line over the news now reads “6 signals sent”. Each of the six is a real story, called the right way. That is the desk the second star asks for, on this day at least.',
      'Six signals. Every one a real story, called the right way.',
      { target: PREVIEW, enter: reveal(PREVIEW, 'start') },
    ),
    task(
      'so-add',
      'A second reader',
      'Rumours on social chatter can run ahead of the wire. Press Add a reader. This level allows three.',
      'Rumours can run ahead of the wire. Add a second reader.',
      {
        target: 'text:Add a reader@.desk',
        tag: 'Press this',
        checks: [check('Add a reader', (c) => c.fund.desk.readers.length >= 2)],
        auto: [click('text:Add a reader@.desk', (c) => c.fund.desk.readers.length < 2)],
      },
    ),
    task(
      'so-chatter',
      'Point it at the chatter',
      'On the new reader, under Watch, change Source to Social chatter. Then give it a name you will know it by: click its name at the top of its card, and type Chatter.',
      'Point it at social chatter. And give it a name you will know it by.',
      {
        target: (c) =>
          readerAt(c, 2)?.source === 'chatter' ? inCard('Reader name', 2) : inCard('Source', 2),
        enter: reveal(cardHead(2), 'start'),
        checks: [
          check('Source: Social chatter', (c) => readerAt(c, 2)?.source === 'chatter'),
          check('Give the reader a name of its own', (c) => {
            const name = readerAt(c, 2)?.name.trim() ?? '';
            return name.length > 2 && name !== 'Reader 2';
          }),
        ],
        auto: [pick(inCard('Source', 2), 'chatter'), type(inCard('Reader name', 2), 'Chatter')],
      },
    ),
    look(
      'so-rumours',
      'Mostly noise, sometimes early',
      'Chatter is messages from strangers. One of today’s three is true: “saw the permit myself” appears ten ticks before the wire confirms it. The other two are loud, vague and false, and this reader calls them both.',
      'Messages from strangers. Mostly noise. | But one of these is true, and ten ticks ahead of the wire.',
      { target: PREVIEW, enter: reveal(PREVIEW, 'start') },
    ),
    task(
      'so-hype',
      'Drop false rumours',
      'False rumours give themselves away: “insiders”, “my cousin works there”, rows of exclamation marks. On the Chatter reader, type insiders, cousin, !!! into “Drop items with any of these words”.',
      'False rumours give themselves away. Insiders. My cousin. Rows of exclamation marks. | Drop them.',
      {
        target: inCard(DROP, 2),
        enter: reveal(inCard(DROP, 2)),
        checks: [
          check(
            'The second reader drops the word insiders',
            (c) => readerAt(c, 2)?.exclude.includes('insiders') === true,
          ),
        ],
        auto: [type(inCard(DROP, 2), 'insiders, cousin, !!!')],
      },
    ),
    task(
      'so-signal',
      'One signal, or two',
      'A new reader writes to the next free signal, here B, and your bot only checks A. Set this reader’s Signal to A, and the bot hears a rumour exactly as it hears the wire. To treat rumours differently you would keep B, and give the bot checks that read B.',
      'This reader writes to signal B. Your bot only listens to A. | Set it to A, and a rumour counts like the wire.',
      {
        target: inCard('Signal', 2),
        enter: reveal(inCard('Signal', 2)),
        checks: [check('The second reader writes to signal A', (c) => readerAt(c, 2)?.channel === 0)],
        auto: [pick(inCard('Signal', 2), '0')],
      },
    ),
    look(
      'so-remove',
      'Remove, and Starter desk',
      'Remove takes a reader off the desk for good. Starter desk, at the top, puts back the desk this level began with. Leave both alone for now.',
      'Remove takes a reader off the desk. Starter desk puts the first one back. | Leave both alone.',
      { target: cardButton('Remove', 2), enter: reveal(cardHead(2), 'start') },
    ),
    task(
      'so-run',
      'Run it',
      'Press Run session. The bot is the starter, untouched: everything you changed is on the desk.',
      "Run it. You haven't touched the bot. Everything you changed is on the desk.",
      {
        target: RUN,
        tag: 'Press this',
        checks: [check('Run the session', (c) => c.s.run?.levelId === 'L8' && c.s.screen === 'arena')],
        auto: [click(RUN), until('.pit')],
      },
    ),
    task(
      'so-end',
      'Play to the closing bell',
      'Set the speed to 1000× and press Play. The results open when the session ends.',
      'A thousand times, and let it play to the bell.',
      {
        ...TO_BELL,
        // The session waits at the opening bell for the player to play it.
        pit: { results: 'auto' },
        where: PIT,
        target: (c) => (c.s.speed === 1000 ? PLAY : speed(1000)),
        checks: [check('Let the session finish', results)],
        auto: [
          click(speed(1000), (c) => c.s.speed !== 1000),
          click(PLAY, (c) => !c.s.playing && !results(c)),
          until('.results'),
        ],
      },
    ),
    look(
      'so-report',
      'What each reader called',
      'The report on your fund lists each reader: right calls, wrong calls, false alarms, and how far ahead of the move it was. Seven right, none wrong, none on nothing. On practice days a story moves the price a few ticks after it lands. Real news gives no such head start.',
      'Seven right calls. No wrong calls, and no false alarms. | On practice days, at least.',
      { target: '.res-fund', pit: RESULTS, next: 'Finish' },
    ),
  ],
};
