/**
 * Everything a player can set or use, as a list the lessons are held against: each entry must be taught
 * by at least one lesson (its `covers`), and a lesson may only claim entries from this list. A new
 * control gets an entry here, and with it a step in a lesson. The test is in apps/web/test/guide.test.ts.
 */
export const COVERAGE = {
  // The board
  'board.select': 'Selecting a ticket',
  'board.add': 'Adding a part by clicking it',
  'board.drag': 'Dragging a ticket or a part into a slot, next after an action, or loose on the board',
  'board.order': 'Changing a ticket’s priority',
  'board.nest': 'Moving a ticket under another one, or out a level',
  'board.menu': 'The right-click menu of a ticket',
  'board.duplicate': 'Duplicating a ticket',
  'board.copy': 'Copy, cut and paste',
  'board.delete': 'Deleting a ticket',
  'board.undo': 'Undo and redo',
  'board.zoom': 'Zooming the board, and fitting it',
  'board.view': 'Grid dots, compact tickets and firing meters',
  'board.fold': 'Folding a branch shut',
  'board.share': 'Copying and importing a share code',
  'board.reset': 'Starting over: from the starter playbook, or from an empty board',
  'board.versions': 'Saving a version of the bot, and loading one',
  'board.parts': 'Saving a branch as a part of your own',
  'board.name': 'Naming the bot',

  // A ticket
  'ticket.sensor': 'A check’s sensor',
  'ticket.args': 'A sensor’s own settings: its window, side, memory slot, signal or channel',
  'ticket.test': 'A check’s test',
  'ticket.value': 'A check’s value',
  'ticket.against': 'Weighing one reading against another',
  'ticket.invert': 'Inverting a check',
  'ticket.note': 'A ticket’s note',
  'ticket.mute': 'Muting a ticket',
  'ticket.chance': 'The Chance ticket',
  'ticket.memory': 'The Memory ticket, and reading memory back',
  'ticket.say': 'Saying something on the radio, and hearing it',

  // Actions
  'action.take': 'Take: side, size and limit',
  'action.post': 'Post: side, distance, size and how long it waits',
  'action.quote': 'Quote: width, skew, size, and quoting against rivals',
  'action.cancel': 'Cancel',
  'action.close': 'Close: how much, and how',
  'action.hold': 'Hold',
  'action.unit': 'Counting an order’s size in shares, or as a percentage of the cap',
  'action.reduce': 'A reduce-only order',

  // The mission bar and the analyst
  'mission.stars': 'The three stars and their forecast',
  'mission.slots': 'Slots',
  'mission.brief': 'The market, the rivals and the mission brief',
  'level.menu': 'The level menu',
  analyst: 'The analyst’s cards',
  'analyst.impact': 'What a change is worth against the last run',
  'analyst.scouting': 'Reading a rival’s playbook',

  // The fund
  'fund.tabs': 'The fund’s tabs: each bot, and the news desk',
  'fund.account': 'A bot’s trade type',
  'fund.leverage': 'A perpetual’s leverage setting',
  'fund.margin': 'Isolated or cross margin on a perpetual',
  'fund.example': 'Loading the worked example',

  // The news desk
  'desk.reader': 'Adding, naming and removing a reader',
  'desk.source': 'A reader’s source',
  'desk.filters': 'Only this company, and the word filters',
  'desk.repeats': 'Dropping repeats',
  'desk.model': 'A reader’s model',
  'desk.part': 'Reading the headline or the full text',
  'desk.words': 'A word counter’s own good and bad words',
  'desk.signal': 'Which signal a reader writes to',
  'desk.thresholds': 'The minimum score and confidence',
  'desk.preview': 'Today’s news through the desk',
  'desk.llm': 'A language model: provider, key, model, instructions and the test',

  // Running, and the pit
  run: 'Running a session',
  'pit.play': 'Play and pause',
  'pit.speed': 'Playback speed',
  'pit.scrub': 'The session slider',
  'pit.jump': 'Jumping to your fills',
  'pit.chart': 'The price chart',
  'pit.ladder': 'The depth ladder',
  'pit.tape': 'The tape',
  'pit.trace': 'The decision trace',
  'pit.bots': 'Following another bot of the fund',
  'pit.news': 'The news and the radio in the pit',
  'pit.results': 'The results: score, stars, where the P&L came from, hidden days',
  'pit.fund': 'The fund’s report in the results',

  // Live
  'live.bot': 'Choosing the bot to enter',
  'live.symbol': 'Choosing the symbol',
  'live.lock': 'Locking in for the next session',
  'live.practice': 'A practice session',
  'live.follow': 'Following live, and looking back',
  'live.real': 'The test stream, going live, and the keys they need',
  'live.detail': 'A stock’s day from the price board: its card, its panels, and arranging them',

  // The campaign
  'campaign.market': 'Choosing the campaign: the stock pits or the coin markets',
  'level.hints': 'Hints on campaign levels: the one switch, in a level’s workshop and in the options',
  'campaign.market': 'Choosing the campaign: the stock pits or the coin markets',

  // Competitive
  'competitive.join':
    'Joining with a callsign, the sign-in code, what the game keeps, and deleting the callsign',
  'competitive.enter': 'Entering a bot in an arena, and withdrawing it',
  'competitive.play': 'Playing a ranked match, and watching a day of it in the pit',
  'competitive.tables': 'An arena’s table, and ratings',

  // Help that is always there
  'help.words': 'Pointing at a market word for its plain-English card',
  'help.read': 'Read aloud: the speaker that reads a step to you',

  // Options
  'options.open': 'Opening the options',
  'options.sound': 'Music and its volume',
  'options.display': 'The main menu’s backdrop, and explaining market words',
  'options.board': 'The board’s switches in the options',
  'options.keys': 'Your own language-model keys',
  'options.progress': 'Saving a copy of the game to a file, loading one, and resetting progress',
} as const;

export type CoverKey = keyof typeof COVERAGE;
