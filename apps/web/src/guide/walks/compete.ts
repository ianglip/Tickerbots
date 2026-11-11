/**
 * Competitive: a walk round the screen where a bot plays other players' bots for rating. Every step
 * is something to read. Joining takes a callsign of the player's own choosing and entering a bot
 * changes a public table, so the lesson shows where each is done and leaves the doing to the player.
 * The screen draws the same panels with the service out of reach, so the lesson plays there too.
 */
import { look, scene } from '../kit.ts';
import type { Walk, Where } from '../types.ts';

const HERE: Where = { screen: 'ladder' };

export const walk: Walk = {
  id: 'compete',
  kind: 'tour',
  unit: 6,
  title: 'Play a ranked match',
  blurb: 'Join with a callsign, enter a bot in an arena, and play other players’ bots for rating.',
  minutes: 3,
  levelId: null,
  covers: ['competitive.join', 'competitive.enter', 'competitive.play', 'competitive.tables'],
  steps: [
    scene(
      'cp-what',
      'Your bot against other players’ bots',
      'In Competitive your bot trades in the same pit as another player’s bot: the same prices, and the same trades to win. The bot with the higher score wins the match and takes rating points from the other.',
      "In Competitive, your bot shares a pit with another player's bot. | Same prices. Same trades to win. The higher score takes the match.",
      { where: HERE, next: 'Open Competitive' },
    ),
    look(
      'cp-arenas',
      'Every level’s pit is an arena',
      'Each arena has a table of its own. You enter the bot you built for that level, so an arena’s rules are its level’s: the same class of bot, the same parts, and the level’s own slot limit. Click an arena to see its table.',
      "Every level's pit is an arena, with a table of its own. | You enter the bot you built for that level.",
      { where: HERE, target: '.ladder-arenas' },
    ),
    look(
      'cp-join',
      'Join with a callsign',
      'A callsign is the name other players see. Type one and press Join. The game then shows a sign-in code, once: it is the only way to use your callsign in another browser, so copy it somewhere safe. There is no password, and no email address is asked for.',
      'To play, choose a callsign. It is the name other players see. | You get a sign-in code, once. Keep it somewhere safe.',
      { target: '.ladder-account' },
    ),
    look(
      'cp-enter',
      'Enter a bot',
      'This panel shows the bot on your board for the chosen arena. Enter this bot sends it in. A ranked bot must fit the level’s slot limit, and none of its readers may use a language model. You can enter another bot whenever you like: your rating stays.',
      'This is the bot on your board for this arena. Enter it, and it plays for you here. | Enter another whenever you like. Your rating stays.',
      { target: '.ladder-entry' },
    ),
    look(
      'cp-play',
      'Play a ranked match',
      'This button finds another bot in the arena, rated near yours: a player’s when there is one, else a house bot. A match is three practice days, each played twice so that either bot sits first once. The scores of all six runs are added up.',
      'This button finds a bot rated near yours, and plays it. | Three practice days, each played twice. Six runs, added up.',
      { target: '.ladder-play' },
    ),
    look(
      'cp-table',
      'Ratings',
      'Everyone starts at 1,200. The winner takes points from the loser: 16 between equal ratings, more for beating a bot rated above you, fewer for beating one rated below. House bots are marked. They win and lose rating like anyone.',
      'Everyone starts at twelve hundred. Win, and you take points from the loser. | More, when they were rated above you.',
      { target: '.ladder-table' },
    ),
    look(
      'cp-watch',
      'Watch any day of a match',
      'After a match this panel lists its six runs. Watch a day to see it in the pit: your lanes, the other bot’s lanes under its player’s name, and the decision panel for your own bot. When this lesson ends, join and play your first match.',
      "After a match, watch any day of it in the pit. | The other bot trades beside yours, under its player's name.",
      { target: '.ladder-result', next: 'Finish' },
    ),
  ],
};
