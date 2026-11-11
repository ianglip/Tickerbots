/**
 * Lesson 2: read a session. It runs the bot the first lesson built, then goes round the pit: the lanes,
 * the clock, the chart, the decision trace, and the debrief with its stars.
 */
import { asLoadout } from '@tb/content';
import { act, playbook, when } from '@tb/playbook';
import { board, check, click, look, once, PIT, RUN, task, type, until } from '../kit.ts';
import { tradedAt } from '../q.ts';
import type { Ctx, Walk } from '../types.ts';

/** The bot lesson 1 ends with: a stop first, and one buy at the opening bell. */
const BOT = playbook('L1-bell', 'Bell buyer', 'scalper', [
  when('upnl', '<', '-20', [act('close')], { note: 'stop: sell if the loss passes 20 bp' }),
  when('clock', '==', '0', [act('take', { side: 'buy', size: '5' })], { note: 'buy at the bell' }),
]);

const SLIDER = 'input[aria-label="Session time"]';
const PLAY = '.transport .play';
const results = (c: Ctx) => c.el('.results') !== null;

export const walk: Walk = {
  id: 'the-pit',
  unit: 1,
  title: 'Watch it trade',
  blurb: 'Run a session and read it: the lanes, the clock, why the bot did what it did, and the stars.',
  minutes: 5,
  levelId: 'L1',
  start: (lv) => asLoadout(lv, BOT),
  covers: [
    'run',
    'pit.play',
    'pit.speed',
    'pit.scrub',
    'pit.jump',
    'pit.chart',
    'pit.ladder',
    'pit.tape',
    'pit.trace',
    'pit.results',
    'analyst.impact',
    'level.menu',
  ],
  steps: [
    task(
      'tp-run',
      'Run the session',
      'This is the bot from the first lesson: it buys at the opening bell, and sells if its loss passes 20 bp. Press Run session.',
      'Same bot as before. It buys at the bell, and sells if its loss passes twenty basis points. | Run it.',
      {
        where: board(),
        target: RUN,
        tag: 'Press this',
        checks: [check('Run the session', (c) => c.s.run?.levelId === 'L1' && c.s.screen === 'arena')],
        auto: [click(RUN), until('.pit')],
      },
    ),
    look(
      'tp-lanes',
      'Every bot gets a lane',
      'The session is paused at the opening bell. The gold lane is your bot. The lane under it is the run it is compared with: the level’s starter bot the first time, and your own last run after that. The big number is your profit and loss so far.',
      "Paused, at the opening bell. The gold lane is you. | The lane under it is the run you're compared with.",
      {
        where: PIT,
        target: '.floor',
        enter: (c) => {
          c.s.setPlaying(false);
          c.s.setTick(0);
        },
      },
    ),
    task(
      'tp-play',
      'Start the clock',
      'Press Play, at the bottom left. Every bot in the pit moves on the same clock.',
      'Press play. Every bot in the pit moves on the same clock.',
      {
        target: PLAY,
        tag: 'Press this',
        checks: [once('Press Play', (c) => c.s.playing)],
        auto: [click(PLAY)],
      },
    ),
    task(
      'tp-speed',
      'Pick a speed',
      'A session is 40 minutes of market time. The buttons at the bottom right set how fast it plays: 1× is real time. Choose 10× to watch closely.',
      'A session is forty minutes of market time. Pick your speed. | Ten times, to watch closely.',
      {
        target: '.speeds',
        checks: [check('Choose another speed', (c) => c.s.speed !== c.was.speed)],
        auto: [click('text:10×@.speeds')],
      },
    ),
    look(
      'tp-chart',
      'The price, and what you did',
      'The line is the real price, and the band around it is the Street’s quotes. A triangle marks each of your trades, and the bar along the bottom is your position. A click on the chart jumps to your nearest trade.',
      'The line is the real price. The band around it, the Street. | Every triangle is one of your trades.',
      { target: '.chart-cell' },
    ),
    look(
      'tp-book',
      'The ladder and the tape',
      'The ladder shows who is waiting to buy and to sell at each price, right now. The tape under the chart lists every trade as it happens, latest first.',
      'The ladder: who is waiting to buy, and to sell, at every price. | The tape: every trade, as it happens.',
      { target: '.ladder' },
    ),
    task(
      'tp-pause',
      'Stop the clock',
      'Press Pause. The whole pit stops on one tick, so you can look around.',
      'Now pause. The whole pit stops on one tick.',
      {
        target: PLAY,
        // The step needs a clock that is running, with some of the session still to go.
        enter: (c) => {
          const run = c.s.run;
          if (!run) return;
          if (c.s.tick > run.ticks * 0.5) c.s.setTick(Math.floor(run.ticks * 0.25));
          c.s.setPlaying(true);
        },
        checks: [check('Press Pause', (c) => !c.s.playing)],
        auto: [click(PLAY)],
      },
    ),
    task(
      'tp-scrub',
      'Go to any moment',
      'Drag the slider along the bottom to any moment of the session. Everything on screen follows it.',
      'Drag the slider. Any moment of the session. Everything on screen follows.',
      {
        target: SLIDER,
        checks: [check('Move the slider', (c) => Math.abs(c.s.tick - c.was.tick) > 10)],
        auto: [type(SLIDER, '300')],
      },
    ),
    task(
      'tp-fill',
      'Jump to your trade',
      'The two “Your fill” buttons jump straight to the moments your bot traded. Press the one that points back.',
      'These two jump straight to the moments your bot traded. | Go back to its last one.',
      {
        target: '.fill-jumps',
        checks: [
          check(
            'Jump to a tick where your bot traded',
            (c) => c.s.tick !== c.was.tick && tradedAt(c.s.run, c.s.tick),
          ),
        ],
        auto: [click('.fill-jumps button:first-child')],
      },
    ),
    look(
      'tp-trace',
      'Why it did that',
      'This panel replays your bot’s decision on the tick you are looking at. The lit path is the branch it took: the clock read zero, so it bought. On most ticks no rule fires, and the bot holds.',
      'This is the decision, replayed. The lit path is the branch it took. | The clock read zero. So it bought.',
      { target: '.trace-pane' },
    ),
    task(
      'tp-end',
      'Play to the closing bell',
      'Set the speed to 1000× and press Play. When the session ends, the results open by themselves.',
      'Now run it out. A thousand times, and play. | The results open at the closing bell.',
      {
        target: (c) => (c.s.speed === 1000 ? PLAY : 'text:1000×@.speeds'),
        checks: [check('Let the session finish', results)],
        auto: [click('text:1000×@.speeds'), click(PLAY, (c) => !c.s.playing), until('.results')],
      },
    ),
    look(
      'tp-score',
      'Your score',
      'Your score is your profit and loss, less a charge for the risk you carried. Under it, the three stars light up as your bot is checked on the hidden days.',
      'Your score. Profit and loss, less a charge for the risk you carried. | Then the stars, as the hidden days are checked.',
      { target: '.res-score' },
    ),
    look(
      'tp-bridge',
      'Where the money came from',
      'Your P&L, split into its parts: what the spread earned or cost you, what market moves did to what you held, and fees. It tells a good bot from a lucky one.',
      'Where the money came from. The spread, the market, the fees. | It tells a good bot from a lucky one.',
      { target: '.res-bridge' },
    ),
    look(
      'tp-days',
      'The hidden days',
      'Each bar is one hidden day. The third star is judged on these, so a bot built only for the day you watched will not earn it. Further down, the analyst lists what to fix first.',
      "Each bar is a hidden day. The third star is judged on these. | A bot built for one day won't earn it.",
      { target: '.res-days' },
    ),
    task(
      'tp-close',
      'Put the results away',
      'Press Close to see the pit again. The Show results button at the bottom brings them back, and Watch again replays the session.',
      'Close the results. You can always bring them back.',
      {
        target: 'text:Close@.res-actions',
        checks: [check('Close the results', (c) => !results(c) && c.s.screen === 'arena')],
        auto: [click('text:Close@.res-actions')],
      },
    ),
    task(
      'tp-back',
      'Back to the board',
      'Press Workshop at the top. Every bot is made the same way: build, run, read, fix.',
      'Back to the workshop. | Build, run, read, fix. That is the whole loop.',
      {
        target: '.nav [data-nav="workshop"]',
        tag: 'Press this',
        checks: [check('Open the workshop', (c) => c.s.screen === 'workshop')],
        auto: [click('.nav [data-nav="workshop"]')],
      },
    ),
    look(
      'tp-impact',
      'Compared with your last run',
      'From now on the analyst compares the bot on the board with the one you last ran. Change a ticket, and the Impact card says what the change is worth before you run again.',
      'From now on, the analyst compares each change with your last run. | You see what an edit is worth, before you run it.',
      { where: board(), target: '.analyst' },
    ),
    look(
      'tp-levels',
      'More levels',
      'The level’s name opens the list of levels. Each has a new market, new rivals and new parts, and one star on a level opens the next.',
      'The name up here opens every level. New markets, new rivals, new parts. | One star opens the next.',
      { target: '.level-menu', next: 'Finish' },
    ),
  ],
};
