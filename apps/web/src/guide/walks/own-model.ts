/**
 * A language model on the news desk: choosing one, what it costs and what leaves the computer, where a
 * key of the player's own would go, and the level's worked example to take apart.
 *
 * Choosing a language model is real: from that moment the workshop has the model read about 30 days of
 * news to measure the fund. So the lesson says so, keeps the model on the desk for as few steps as it
 * can, and hands the reader back to the House classifier before anything is run. It never asks for a
 * key and never types one. With the game server off, the steps that need it are passed over.
 */
import { starterLoadout } from '@tb/content';
import { act, playbook, s, say, when } from '@tb/playbook';
import {
  board,
  check,
  click,
  DESK,
  look,
  once,
  PIT,
  PLAY,
  pick,
  RESULTS,
  RUN,
  sessionOver,
  speed,
  task,
  until,
} from '../kit.ts';
import { reader } from '../q.ts';
import type { Ctx, Walk } from '../types.ts';

const A = { ch: 0 };

/** The fund level 9's hints end with: the Scalper calls each signal on the radio. */
const SCALPER = playbook('L10-caller', 'News caller', 'scalper', [
  when(s('signal_age', A), '<', '1', [say(0, { s: s('signal', A) }, 'tell the Maker')], {
    note: 'a signal just landed',
  }),
  when(s('signal_age', A), '<', '4', [
    when(s('signal', A), '>', '20', [act('take', { side: 'buy', size: '100' })], { note: 'good news' }),
    when(s('signal', A), '<', '-20', [act('take', { side: 'sell', size: '100' })], { note: 'bad news' }),
  ]),
  when(s('signal_age', A), '>', '14', [when('position', '!=', '0', [act('close')])], {
    note: 'the story is old',
  }),
]);

/** And the Maker steps aside for 16 ticks after every call. */
const MAKER = playbook('L10-listener', 'Radio listener', 'maker', [
  when(s('heard_age', { ch: 0 }), '<', '16', [act('cancel'), act('hold')], {
    note: 'the Scalper just called a story',
  }),
  act('quote', { width: '1.1', skew: '60', size: '15' }),
]);

const MODEL = 'label:Model@.reader';
const TEST = 'text:Test@.desk-test';
const ADD_KEY = 'text:Add my key in Options@.desk-test';
const OPTIONS = 'button[aria-label="Options"]';
const LOAD = 'text:Load it to take apart@.house-fund';
const REPLACE = 'text:Replace my fund@.house-fund';

const llm = (c: Ctx) => reader(c.fund, (r) => r.model === 'llm') !== null;
/** The game server has said which companies can read for the desk. */
const providers = (c: Ctx) => c.el('label:Provider@.desk-llm') !== null;
/** A test has come back, with an answer or with the reason there was none. */
function tested(c: Ctx): boolean {
  const text = (c.el('.desk-test .desk-note')?.textContent ?? '').trim();
  return text !== '' && !/^(Each item|This server has no house key|Add your)/.test(text);
}
const starred = (c: Ctx) => (c.s.progress[c.lv.id] ?? []).some(Boolean);
/** The fund on the boards is the level's worked example. */
const loaded = (c: Ctx) => !!c.lv.example && JSON.stringify(c.fund) === JSON.stringify(c.lv.example.loadout);
const results = (c: Ctx) => c.el('.results') !== null;
/** The desk scrolls: bring a control of it into view when its step begins, without moving anything else. */
const bring = (at: string) => (c: Ctx) => c.el(at)?.scrollIntoView({ block: 'nearest' });

export const walk: Walk = {
  id: 'own-model',
  kind: 'hints',
  unit: 5,
  title: 'A model of your own',
  blurb:
    'Give a reader a language model, see what it costs and what leaves your computer, and load a worked fund.',
  minutes: 6,
  levelId: 'L10',
  start: (lv) => ({
    ...starterLoadout(lv),
    bots: [
      { playbook: SCALPER, account: 'margin' },
      { playbook: MAKER, account: 'margin' },
    ],
  }),
  covers: ['desk.llm', 'options.keys', 'fund.example'],
  steps: [
    look(
      'om-desk',
      'One reader, so far',
      'These are the two bots that level 9’s hints build, on the biggest news day in the game. Their desk still has one reader: the House classifier, on the news wire. It is quick and cheap, and it only knows the kinds of headline it was built on. This level opens every model.',
      "Two bots that talk on the radio. The biggest news day in the game. | One reader on the desk. Let's try a language model on it.",
      // The reader's own head, not the whole card: a ring taller than its panel would scroll the page.
      { where: DESK, target: '.reader-head' },
    ),
    task(
      'om-model',
      'Switch to a language model',
      'In step 3 of the reader, Read, set Model to Language model. From this moment the workshop asks that model to read about 30 days of news, to measure your fund. That is real: it goes through the game server to the company that runs the model.',
      'In the reader, set the model to language model. | From now on, a real model is reading your news.',
      {
        target: MODEL,
        enter: bring(MODEL),
        checks: [check('Model: Language model', llm)],
        auto: [pick(MODEL, 'llm')],
      },
    ),
    look(
      'om-off',
      'The game server is not answering',
      'Language models are reached through the game server on this computer, and it is not answering. Start it with “npm run server” in the game’s folder, then press Try again. The next steps need it, so they are passed over for now.',
      "The game server isn't answering, and the models live behind it. | Start it, and try again. I'll skip ahead for now.",
      {
        target: '.desk-llm',
        enter: bring('.desk-llm'),
        skip: (c) => providers(c) || c.el('.desk-llm') === null,
      },
    ),
    look(
      'om-who',
      'Who reads, and on whose key',
      'Provider is the company whose model does the reading. Key is whose account it runs on: the house key is ours and free, and My key is your own, which opens every model that company has. Model picks the model, and Extra instructions are passed to it with every item.',
      'Provider is who reads. Key is whose account pays. | The house key is free. Your own key opens every model they have.',
      { target: '.desk-llm', enter: bring('.desk-llm'), skip: (c) => !providers(c) },
    ),
    look(
      'om-leaves',
      'What leaves your computer',
      'Read this note. Each news item this reader is shown is sent to the provider to be read. Your prices and your bots never leave this computer. The house key has a daily allowance of free readings, counted here, and measuring a change spends some of it.',
      'Read the small print. The news items go out to be read. | Your prices, and your bots, never leave this machine.',
      { target: '.desk-test .desk-note', enter: bring('.desk-test'), skip: (c) => !providers(c) },
    ),
    task(
      'om-test',
      'Test the model',
      'Press Test. The game server asks the model one short question and times the answer. With the house key, a test spends one free reading.',
      'Press test. One short question, timed. | If it answers, your reader is ready.',
      {
        target: TEST,
        tag: 'Press this',
        enter: bring('.desk-test'),
        skip: (c) => {
          const button = c.el(TEST) as HTMLButtonElement | null;
          return !button || button.disabled;
        },
        checks: [once('Test the model', tested)],
        auto: [click(TEST)],
      },
    ),
    task(
      'om-options',
      'Where your own key goes',
      'Press Add my key in Options (or open Options at the top right, and press Show keys). A key is the long password a provider gives your account so that a program can use its models. You do not need one for these hints, and nothing here will ask you to type one.',
      "Now, where a key of your own would go. Open the options. | You won't need one today.",
      {
        target: (c) => (c.s.optionsOpen ? 'text:Show keys@.options' : c.el(ADD_KEY) ? ADD_KEY : OPTIONS),
        checks: [check('Open the AI keys in Options', (c) => c.s.optionsOpen && c.el('.aik') !== null)],
        auto: [
          click(ADD_KEY, (c) => !c.s.optionsOpen && c.el(ADD_KEY) !== null),
          click(OPTIONS, (c) => !c.s.optionsOpen),
          click('text:Show keys@.options', (c) => c.el('.aik') === null),
        ],
      },
    ),
    look(
      'om-keys',
      'A key stays on this machine',
      'The AI keys list every company that can read for your desk: whether the free house key is ready, and whether you have added a key of your own. A key you paste goes once to the game server on this computer, which locks it away. After that the game only ever shows its last four characters.',
      'A key you paste goes to the game server on this machine, and is locked away. | After that, you only see its last four characters.',
      { target: '.aik' },
    ),
    task(
      'om-row',
      'Open a company’s row',
      'Click a company to open its row. This is where a key would be pasted, tested and removed, and where the house key can be tested. Leave the key field empty.',
      'Open one of the rows. This is where a key would go. | Leave it empty.',
      {
        target: '.aik-row',
        skip: (c) => c.el('.aik-row') === null,
        checks: [once('Open a row', (c) => c.el('.aik-panel') !== null)],
        auto: [click('.aik-row')],
      },
    ),
    task(
      'om-close',
      'Close the options',
      'Press Resume at the foot of the options, or the Esc key, to go back to the desk.',
      "That's all there is to keys. Close the options.",
      {
        target: 'text:Resume@.options',
        checks: [check('Close the options', (c) => !c.s.optionsOpen)],
        auto: [click('text:Resume@.options')],
      },
    ),
    task(
      'om-back',
      'Switch back to the house classifier',
      'A language model is the most accurate reader on the desk, and also the slowest and the most expensive: its reading arrives 4 ticks after the item, and every item costs more. For the rest of these hints, set Model back to House classifier.',
      'A language model reads most accurately, but it is the slowest and the most expensive. | For now, switch back to the house classifier.',
      {
        where: DESK,
        target: MODEL,
        enter: bring(MODEL),
        checks: [
          check(
            'Model: House classifier',
            (c) => !llm(c) && reader(c.fund, (r) => r.model === 'bayes') !== null,
          ),
        ],
        auto: [pick(MODEL, 'bayes')],
      },
    ),
    task(
      'om-run',
      'Run the fund',
      'Press Run session. This fund already works as a team: the Scalper calls each story on the radio, and the Maker steps aside.',
      'Now run the fund. | The Scalper calls it. The Maker steps aside.',
      {
        where: board(0),
        target: RUN,
        tag: 'Press this',
        checks: [check('Run the session', (c) => c.s.run?.levelId === 'L10' && c.s.screen === 'arena')],
        auto: [click(RUN), until('.pit')],
      },
    ),
    task(
      'om-end',
      'Play to the closing bell',
      'Set the speed to 1000× and press Play. When the session ends the results open, and the stars are counted on the hidden days.',
      'Run it out. A thousand times, and play. | Then watch the stars come in.',
      {
        where: PIT,
        // The session waits at the opening bell for the player to play it.
        pit: { results: 'auto' },
        // Passed over when the session has already run out and its stars are in.
        skip: (c) => sessionOver(c) && c.s.runStars !== null,
        target: (c) => (c.s.speed === 1000 ? PLAY : speed(1000)),
        checks: [
          check('Let the session finish', results),
          check('Wait for the stars', (c) => results(c) && c.s.runStars !== null),
        ],
        auto: [
          click(speed(1000), (c) => c.s.speed !== 1000),
          click(PLAY, (c) => !c.s.playing && !results(c)),
          until('.results'),
          until('.stars-big .star.revealed'),
        ],
      },
    ),
    task(
      'om-edit',
      'A star opens the example',
      'Both bots finishing in profit is this level’s first star, and a star here opens its worked example: the house fund, built to read the whole day. Press Edit playbook to go back to the workshop.',
      "Both bots in profit. That's a star. | And a star on this level opens something. Back to the workshop.",
      {
        target: 'text:Edit playbook@.res-actions',
        tag: 'Press this',
        pit: RESULTS,
        checks: [check('Go back to the workshop', (c) => c.s.screen === 'workshop')],
        auto: [click('text:Edit playbook@.res-actions')],
      },
    ),
    look(
      'om-locked',
      'The example needs a star',
      'This card holds the house fund, a worked example for this level. It opens once you have a star here. Earn one, then come back to this card and press Load it to take apart.',
      'The worked example opens with your first star on this level. | Earn one, and come back to this card.',
      { where: board(0), target: '.house-fund', skip: starred },
    ),
    task(
      'om-example',
      'Load the worked example',
      'Find the card called The Newsroom, at the foot of the analyst column. Press Load it to take apart, then Replace my fund. It swaps in both boards, their trade types and the news desk, so it asks first.',
      'The house fund. Load it. | It replaces both boards and the desk, so it asks you first.',
      {
        where: board(0),
        target: (c) => (c.el(REPLACE) ? REPLACE : LOAD),
        skip: (c) => !starred(c),
        checks: [check('Load the house fund', loaded)],
        auto: [click(LOAD), click(REPLACE)],
      },
    ),
    look(
      'om-readers',
      'Three readers, three sources',
      'The house fund reads the whole day. The House classifier takes the news wire. The Report reader takes Company filings and reads the numbers in a quarterly report. A Word counter takes Social chatter, with filters for the noise. Both boards are yours to take apart, change and run.',
      'Three readers. The wire, the filings, the chatter. Each on a signal of its own. | Now take it apart, and make it yours.',
      { where: DESK, target: '.desk-tools', skip: (c) => !loaded(c), next: 'Finish' },
    ),
  ],
};
