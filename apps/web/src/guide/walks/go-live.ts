/**
 * The Test arena: choosing a bot and a symbol, locking in for the next real session, rehearsing with a
 * practice session, looking back and catching up; then the options that make the game the player's own.
 *
 * The Live screen keeps its choices to itself, so the steps are judged by what the page shows. Live
 * sessions need the game server: with it off, the steps that need it are passed over, and one step says
 * how to start it. The ghost never presses Go live, Test stream or Watch live prices, and never starts
 * a practice session over one that is still running. Reset progress is shown, and never pressed.
 */
import { check, click, LIVE, look, once, pick, scene, task, type, until } from '../kit.ts';
import type { Ctx, Walk } from '../types.ts';

const BOT = 'label:Bot@.live';
const SYMBOL = 'label:Symbol@.live';
const LOCK = 'text:Lock in for the next session@.live';
const PRACTICE = 'text:Start practice session@.live-start';
const SLIDER = '.live input[aria-label="Session time"]';
const FOLLOW = 'text:Follow live@.live';
const OPTIONS = 'button[aria-label="Options"]';
const MUSIC = 'switch:Music@.options';
const RESUME = 'text:Resume@.options';
const TILE = '.pulse-cells li:first-child .pulse-cell';
const SIZE = '[data-panel="price"] .mk-size';
const CLOSE = 'text:Close@#market-detail';

const list = (c: Ctx, at: string) => c.el(at) as HTMLSelectElement | null;
/** The page has reached the game server. */
const online = (c: Ctx) => c.el('.live .conn.open') !== null;
const offline = (c: Ctx) => c.el('.live .conn.offline') !== null;
/** A session is on screen, running or over. */
const session = (c: Ctx) => c.el('.live .pit-stage') !== null;
/** A session that is still going: starting a practice one now would end it. */
const running = (c: Ctx) => session(c) && c.el('.live .live-state[data-status="closed"]') === null;
/** A stock's day is open below the price board. */
const detail = (c: Ctx) => c.el('#market-detail') !== null;
/** True while the pit keeps up with the newest tick. */
const following = (c: Ctx) => (c.el(FOLLOW) as HTMLButtonElement | null)?.disabled;
/**
 * A step about something inside the options opens them as it begins. They are usually open already,
 * from the step before. But the options' own Resume button and the Esc key are never locked, so they
 * can be closed just as that step finishes, and a step picked up from the Tutorial starts with them shut.
 */
const inOptions = (c: Ctx) => {
  if (!c.s.optionsOpen) c.s.setOptions(true);
};

export const walk: Walk = {
  id: 'go-live',
  kind: 'tour',
  unit: 6,
  title: 'Lock in for the real session',
  blurb: 'Enter a bot for the live session, rehearse with a practice one, and set the game up your way.',
  minutes: 5,
  levelId: null,
  covers: [
    'live.bot',
    'live.symbol',
    'live.lock',
    'live.practice',
    'live.follow',
    'live.real',
    'live.detail',
    'options.sound',
    'options.display',
    'options.progress',
  ],
  steps: [
    scene(
      'gl-real',
      'The real session',
      'Everything so far ran on practice days. In the Test arena your bot trades the real US market session, tick by tick, against the house bots. The prices are real. The money is not: no real orders are ever sent.',
      'Everything so far was practice. | In the test arena, your bot trades the real session. Real prices. No real money.',
      { where: LIVE, next: 'Open the Test arena' },
    ),
    look(
      'gl-server',
      'The server does the trading',
      'Live sessions run on the game server on this computer, not in this page, so a locked-in bot keeps trading while the page is closed. This light says whether the page can reach the server.',
      'Live sessions run on the game server, on this machine. Not in this page. | This light says whether you can reach it.',
      { target: '.live .conn' },
    ),
    look(
      'gl-offline',
      'The local server is not running',
      'The page cannot reach the game server, so nothing can be locked in or started yet. Start the server with “npm run server” in the game’s folder, then reload this page. The steps that need the server are passed over for now.',
      "No server, no test arena. Start it with npm run server, then reload. | I'll skip what needs it.",
      { target: '.live-alert', skip: (c) => !offline(c) },
    ),
    task(
      'gl-bot',
      'Choose the bot to enter',
      'Bot lists the bot of every level: your own where you have built one, the starter where you have not. Choose Ring the Bell, the bot from your first lesson.',
      "Pick the bot you'll enter. Every level's bot is in this list. | Take the first one you built. Ring the Bell.",
      {
        target: BOT,
        checks: [check('Bot: Ring the Bell', (c) => list(c, BOT)?.value === 'L1')],
        auto: [pick(BOT, 'L1')],
      },
    ),
    task(
      'gl-symbol',
      'Choose what it trades',
      'Symbol is the real stock the bot will trade when the market opens. SPY follows the whole US market. Choose AAPL, which is Apple.',
      'Then what it trades. A real stock, at real prices. | Give it Apple.',
      {
        target: SYMBOL,
        // With the server off the list has nothing else in it.
        skip: (c) => ![...(list(c, SYMBOL)?.options ?? [])].some((o) => o.value === 'AAPL'),
        checks: [check('Symbol: AAPL', (c) => list(c, SYMBOL)?.value === 'AAPL')],
        auto: [pick(SYMBOL, 'AAPL')],
      },
    ),
    task(
      'gl-lock',
      'Lock it in',
      'Press Lock in for the next session. When the real market next opens, the server enters this bot and it trades by itself, with no one watching. This replaces any bot you locked in before.',
      "Now lock it in. When the real market opens, this bot trades on its own. | It replaces whatever you'd locked in before.",
      {
        target: LOCK,
        skip: (c) => !online(c),
        checks: [check('Lock in a bot', (c) => c.el('.live .chip-tag.locked') !== null)],
        auto: [click(LOCK)],
      },
    ),
    look(
      'gl-keys',
      'Real prices need keys',
      'Go live joins the real session at once, and Test stream checks the live pipeline at any hour. Both use real market data, which needs your own market-data keys on the server. Without them they stay switched off. Leave them for now.',
      'These two use real market data, and that needs keys of your own on the server. | Leave them for now.',
      { target: '.live-start' },
    ),
    task(
      'gl-prices',
      'Prices by the second',
      'While the feed records the market, this board shows each stock second by second, one tile each. Point at a tile to read its numbers, then click one to open its day.',
      'This board is the real market, second by second. | Point at a tile for its numbers. Click one to open its day.',
      {
        target: TILE,
        tag: 'Click a tile',
        also: ['.pulse-cell'],
        // The board is there only once the feed has run today.
        skip: (c) => c.el('.pulse-board .pulse-cell') === null,
        checks: [once('Open a stock’s day', detail)],
        auto: [click(TILE), until('#market-detail')],
      },
    ),
    task(
      'gl-panels',
      'Arrange the panels',
      'The day is laid out in panels: the price, the numbers, the market beside it, headlines and more. Drag a panel by its grip to move it, press × to hide it, and bring it back from Panels. Press the size button on Today’s price.',
      'Every panel can move, change size, or hide. | Press the size button on today’s price.',
      {
        target: SIZE,
        also: [
          '.mk-panel .mk-size',
          '.mk-panel .mk-hide',
          '.mk-grip',
          'drag:.mk-grip',
          '.mk-panels-btn',
          '.mk-menu input',
          '.mk-reset',
        ],
        skip: (c) => c.el('#market-detail .mk-grid') === null,
        checks: [check('Change the layout', (c) => c.s.prefs.market !== c.was.prefs.market)],
        auto: [click(SIZE)],
      },
    ),
    task(
      'gl-close-detail',
      'Close the day',
      'Press Close to go back to the pit. Any tile opens its day again, and the layout you made is kept.',
      'Close it to go back. | Your layout is kept for next time.',
      {
        target: CLOSE,
        skip: (c) => !detail(c),
        checks: [check('Close the day', (c) => !detail(c))],
        auto: [click(CLOSE)],
      },
    ),
    task(
      'gl-practice',
      'Rehearse with a practice session',
      'Press Start practice session. It replays a modelled day through the exact path a live session takes, at 12 times real speed, with the bot you chose.',
      'Until then, rehearse. Start a practice session. | Same path as the real thing, twelve times faster.',
      {
        target: PRACTICE,
        skip: (c) => !online(c),
        checks: [check('A session is running', running)],
        // Never over a session that is still going: that would end it.
        auto: [click(PRACTICE, (c) => !running(c)), until('.live .pit-stage')],
      },
    ),
    look(
      'gl-watch',
      'The same pit, live',
      'This is the pit you know, drawn as each tick arrives from the server. There is nothing to press: the bot decides by itself, exactly as it will in a real session.',
      'Same pit you know, filling in as the ticks arrive. | Nothing to press. The bot decides for itself.',
      { target: '.live .floor', skip: (c) => !session(c) },
    ),
    task(
      'gl-back',
      'Look back',
      'Drag the Session time slider back. The pit shows that earlier moment while the session carries on without you.',
      "Drag the slider back. You're looking at the past now. | The session carries on without you.",
      {
        target: SLIDER,
        skip: (c) => !session(c),
        checks: [check('Move the slider back', (c) => following(c) === false)],
        auto: [type(SLIDER, '0')],
      },
    ),
    task(
      'gl-follow',
      'Catch up',
      'Press Follow live to jump to the newest tick, and stay with it.',
      'And follow live, to catch up.',
      {
        target: FOLLOW,
        skip: (c) => !session(c),
        checks: [check('Follow live', (c) => following(c) === true)],
        auto: [click(FOLLOW)],
      },
    ),
    task(
      'gl-options',
      'Open the options',
      'One last stop. Press the Options button at the top right, or the Esc key. Options opens over any screen.',
      'One last stop. The options. Top right, or the escape key.',
      {
        target: OPTIONS,
        checks: [check('Open Options', (c) => c.s.optionsOpen)],
        auto: [click(OPTIONS, (c) => !c.s.optionsOpen)],
      },
    ),
    task(
      'gl-sound',
      'Sound',
      'Music has a switch and a volume. Flip the Music switch, then flip it back if you like the music.',
      'Sound. The music, and its volume. | Flip the music switch. Flip it back, if you like the tune.',
      {
        target: MUSIC,
        enter: inOptions,
        checks: [once('Flip the Music switch', (c) => c.s.musicMuted !== c.was.musicMuted)],
        // Off and on again, so the music is left as it was found.
        auto: [click(MUSIC), click(MUSIC)],
      },
    ),
    task(
      'gl-display',
      'Display',
      'Main menu pit sets the trading floor behind the main menu: moving, still or off. Explain market words is what lets you point at an underlined word for its meaning. Try another setting for the menu pit, then pick yours back if you prefer it.',
      'Display. The pit behind the main menu, and the meanings of market words. | Try another setting for the menu pit.',
      {
        target: '.options .opt-seg',
        enter: inOptions,
        checks: [once('Change the Main menu pit', (c) => c.s.prefs.backdrop !== c.was.prefs.backdrop)],
        auto: [
          // One other setting...
          click('label:Still@.options', (c) => c.was.prefs.backdrop !== 'still'),
          click('label:Moving@.options', (c) => c.was.prefs.backdrop === 'still'),
          // ...then back to the one that was there.
          click('label:Moving@.options', (c) => c.was.prefs.backdrop === 'animated'),
          click('label:Off@.options', (c) => c.was.prefs.backdrop === 'off'),
          click('label:Still@.options', (c) => c.was.prefs.backdrop === 'still'),
        ],
      },
    ),
    look(
      'gl-progress',
      'Starting over',
      'Reset progress wipes your bots, your stars and your lessons, and asks before it does. Your settings stay. Leave it alone unless you mean it.',
      'And this one wipes your bots, your stars, and your lessons. | It asks first. Leave it alone, unless you mean it.',
      { target: 'text:Reset progress@.options', enter: inOptions },
    ),
    task(
      'gl-close',
      'Close the options',
      'Press Resume, or the Esc key, to close the options.',
      "That's the lot. Close the options.",
      {
        target: RESUME,
        checks: [check('Close the options', (c) => !c.s.optionsOpen)],
        auto: [click(RESUME)],
      },
    ),
    look(
      'gl-done',
      'That covers the game',
      'Build in the workshop, test in the pit, learn in the Academy, and lock in here when a bot holds up on days it has never seen. The real session opens at 9:30 in the morning, New York time. Your bot will be there.',
      'Build it. Test it. Lock it in. | When the market opens in New York, your bot trades.',
      { target: '.live-id', next: 'Finish' },
    ),
  ],
};
