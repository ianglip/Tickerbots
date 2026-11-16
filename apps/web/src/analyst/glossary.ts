/**
 * The game's vocabulary in plain English: trading terms, and a one-line
 * description of every part (sensor, action, logic) a bot can be built from.
 * Long-form help for parts still comes from the playbook catalog.
 */
import { ACTION_BY_ID, SENSOR_BY_ID } from '@tb/playbook';
import { type Coin, marketWords } from '../ui/market.ts';
import type { TipInfo } from '../ui/Tip.tsx';

export const GLOSSARY = {
  real: {
    title: 'Real price',
    what: 'The live US stock price your pit is pinned to. Practice levels use a market modelled on a real session. No bot can move it.',
    why: 'Every fill is judged against it: buying below it or selling above it is good trading.',
  },
  street: {
    title: 'The Street',
    what: 'The house trader. It always offers to buy a little below the real price and sell a little above it, with limited size.',
    why: 'If no rival offers a better price, your trades fill against the Street and pay its width.',
  },
  spread: {
    title: 'Spread',
    what: 'The gap between the best price to buy and the best price to sell, in cents.',
    why: 'Bots that wait for others to trade with them earn the spread. Bots that trade immediately pay it.',
  },
  bp: {
    title: 'Basis point (bp)',
    what: 'One hundredth of one percent. 100 bp = 1%. A 20 bp loss on a $500 share is $1.',
  },
  tick: {
    title: 'Tick',
    what: 'One 5-second step of the market. Every tick your bot reads its tickets from Start and makes one decision.',
  },
  position: {
    title: 'Position',
    what: 'The shares you hold right now. Positive means you own shares (long); negative means you sold shares you did not own (short).',
    why: 'A big position wins big or loses big when the price moves, and it raises your risk charge.',
  },
  pickedOff: {
    title: 'Picked off',
    what: 'Someone traded against your waiting order after the real price had already moved past it, so you sold too cheap or bought too dear.',
    why: 'This is the main way market makers lose money.',
    try: 'Quote wider when volatility rises, or cancel quotes that have waited too long.',
  },
  snipe: {
    title: 'Snipe',
    what: 'Taking a rival’s stale order that is on the wrong side of the real price: buying below it or selling above it.',
    why: 'A snipe only pays if the edge beats the fee and you get out without paying the spread back.',
  },
  passive: {
    title: 'Passive fill',
    what: 'Your waiting order was filled by someone else. You earn the spread and a small rebate instead of paying a fee.',
  },
  taking: {
    title: 'Taking',
    what: 'Trading immediately against orders that are already waiting. Fast and certain, but you pay the spread and a fee.',
  },
  risk: {
    title: 'Risk charge',
    what: 'A charge for holding shares while the price is jumpy. It grows with the size of your position and with volatility.',
    why: 'Without it a bot that took a large risk and was lucky would rank well. Two bots with the same profit score differently if one took far more risk.',
    try: 'Hold less, or close faster when volatility is high.',
  },
  weather: {
    title: 'Market moves',
    what: 'Profit or loss from the real price moving while you held shares. Mostly luck: on another day the same move goes the other way.',
    why: 'If most of your profit comes from here, your bot is betting, not trading.',
  },
  fees: {
    title: 'Fees and rebates',
    what: 'Taking costs a fee per share. Waiting orders that fill earn a smaller rebate. Positions still open at the bell are closed for a fee.',
  },
  practiceDay: {
    title: 'Practice day',
    what: 'A market day the game makes up, modelled on a real session. Every level, every lab and every hidden day is one.',
    why: 'On practice days a story starts to move the price a few ticks after it lands. That is a rule of the practice days, not a promise about real markets.',
  },
  hidden: {
    title: 'Hidden days',
    what: 'Practice days you never see, built like this level’s day but with different news, rivals and noise.',
    why: 'A bot tuned to one day often fails on others. The third star is judged on hidden days.',
  },
  score: {
    title: 'Score',
    what: 'Your profit minus the risk charge (and any penalty). It ranks you against the other funds.',
  },
  range: {
    title: 'The ± range',
    what: 'How sure the result is. The true difference is very likely inside this range.',
    why: 'If the range includes $0, the change could be noise. Test more, or make a bolder change.',
  },
  volatility: {
    title: 'Volatility',
    what: 'How jumpy the real price is: the typical move per tick, in basis points.',
    why: 'High volatility makes waiting orders go stale faster and raises the risk charge.',
  },
  slots: {
    title: 'Slots',
    what: 'Each ticket in your playbook uses one slot. The workshop gives each bot 100; a lesson gives it only a few.',
    why: 'Simple bots are easier to read and break less on new days. Some stars ask for few slots.',
  },
  ticket: {
    title: 'Ticket',
    what: 'One step in your bot’s playbook: a check (If…), an action (Do…), or logic (Chance, Memory). Tickets are read top to bottom, left to right.',
  },

  // ── Market basics ──
  shares: {
    title: 'Shares',
    what: 'Small equal slices of a company. Own a share and you own a little of the company. Its price changes all day as people trade it.',
  },
  spy: {
    title: 'SPY',
    what: 'A fund that holds the 500 biggest US companies. One share of SPY rises and falls with the US stock market as a whole.',
    why: 'It is one of the most traded shares in the world, so it stands in for “the market”.',
  },
  qqq: {
    title: 'QQQ',
    what: 'A fund that holds 100 of the biggest companies listed on the Nasdaq exchange, mostly technology firms.',
  },
  aapl: { title: 'AAPL', what: 'Apple’s ticker: the short code its shares trade under.' },
  msft: { title: 'MSFT', what: 'Microsoft’s ticker: the short code its shares trade under.' },
  nvda: {
    title: 'NVDA',
    what: 'Nvidia’s ticker: the short code its shares trade under. Its price is known for big, fast moves.',
  },
  tsla: {
    title: 'TSLA',
    what: 'Tesla’s ticker: the short code its shares trade under. Its price is known for big, fast moves.',
  },
  tickerCode: {
    title: 'Ticker',
    what: 'The short code a company’s shares trade under: AAPL is Apple, TSLA is Tesla.',
  },
  exchange: {
    title: 'Exchange',
    what: 'The marketplace where buy and sell orders meet. Here the pit plays that part.',
  },
  iex: {
    title: 'IEX',
    what: 'One of the US stock exchanges. The game’s live prices come from its feed, which is free to use. It sees a few percent of all US trading, so its share counts are a small slice of the whole market’s.',
  },
  volume: {
    title: 'Volume',
    what: 'How many shares changed hands: in a minute, or over the day.',
    why: 'A price move on high volume had many traders behind it. One on low volume can be undone just as easily.',
  },
  vwap: {
    title: 'VWAP',
    what: 'Volume-weighted average price: the average price of the day’s trades, each counted once for every share it traded.',
    why: 'Traders use it as the day’s fair price. A price above it has been bought up since the open; below it, sold down.',
  },
  prevClose: {
    title: 'Previous close',
    what: 'The last trade of the session before. A day’s change is measured from it.',
  },
  pit: {
    title: 'The pit',
    what: 'The trading floor for one stock. Every bot in a pit competes for the same trades at the same prices.',
  },
  session: {
    title: 'Session',
    what: 'One trading day, from the opening bell at 9:30 am New York time to the closing bell at 4:00 pm.',
  },
  bell: {
    title: 'The bell',
    what: 'The start or the end of the trading day. The US market opens at 9:30 am New York time and closes at 4:00 pm.',
    why: 'Shares you still hold at the closing bell are sold for you, for a fee.',
  },
  headline: {
    title: 'Headline',
    what: 'News that moves the price suddenly, such as an announcement or a report. Nobody knows which way it will go.',
  },
  retail: {
    title: 'Retail traders',
    what: 'Ordinary people buying and selling small amounts. They trade for their own reasons, not because they know where the price is going next.',
    why: 'They are the safest traders to deal with, and the ones who pay you the spread.',
  },
  desk: {
    title: 'Desk',
    what: 'A professional trading team at a bank or a fund. “Desks do this” means “this is how the professionals do it”.',
  },
  capital: { title: 'Capital', what: 'The money you have to trade with.' },

  // ── Orders and prices ──
  order: {
    title: 'Order',
    what: 'An instruction to buy or sell a number of shares, either at a price you choose or at the best price on offer.',
  },
  marketOrder: {
    title: 'Market order',
    what: 'An order to trade right now at whatever price is on offer. It always trades, but you do not choose the price.',
  },
  bid: {
    title: 'Bid and offer',
    what: 'The bid is the best price anyone will pay right now. The offer (also called the ask) is the best price anyone will sell at. The offer is always a little higher.',
  },
  mid: {
    title: 'Mid price',
    what: 'The price halfway between the bid and the offer: the usual guess at what a share is worth right now.',
  },
  fill: {
    title: 'Fill',
    what: 'An order that actually traded. Until someone takes the other side, an order is only an offer to trade.',
  },
  quote: {
    title: 'Quote',
    what: 'A pair of waiting orders: one to buy a little below the real price and one to sell a little above it.',
    why: 'Each time both sides fill, you keep the gap between them.',
  },
  post: {
    title: 'Posting an order',
    what: 'Leaving an order at your price and waiting for someone to trade with it. An order that is waiting is also called a resting order.',
    why: 'You earn the spread instead of paying it, but only if someone comes.',
  },
  book: {
    title: 'The book',
    what: 'The list of every order waiting to buy or sell, sorted by price.',
  },
  ladder: {
    title: 'The ladder',
    what: 'The book drawn as a column of prices. Beside each price are the shares waiting to buy there and the shares waiting to sell.',
    why: 'It shows where your own orders sit, and how much is waiting in front of them.',
  },
  tape: {
    title: 'The tape',
    what: 'The list of every trade as it happens, latest first: who bought, who sold, how many shares and at what price.',
    why: 'It shows who is doing the buying and the selling right now.',
  },
  crossing: {
    title: 'Crossing the spread',
    what: 'Trading right now by accepting the other side’s price: buying at the offer or selling at the bid.',
    why: 'You pay the spread every time you do it.',
  },
  liquidity: {
    title: 'Liquidity',
    what: 'How many shares are waiting to trade near the current price. With plenty of it, you can trade a lot without moving the price.',
  },
  flow: {
    title: 'Order flow',
    what: 'The stream of orders arriving from other traders. Informed flow comes from traders who know something you do not; uninformed flow does not.',
  },
  impact: {
    title: 'Price impact',
    what: 'A big order pushes the price against itself: buying a lot lifts the price you pay, and selling a lot lowers the price you get.',
  },
  size: {
    title: 'Size',
    what: 'How many shares an order or a position is for.',
    why: 'Size multiplies everything: twice the shares means twice the gain on a good move and twice the loss on a bad one.',
  },
  roundTrip: {
    title: 'Round trip',
    what: 'Getting into a position and back out again: a buy and then a sell, or the reverse.',
    why: 'A trade only pays if it earns more than the whole trip costs in spread and fees.',
  },
  churn: {
    title: 'Churn',
    what: 'Trading in and out again and again, paying the spread and the fee each time.',
  },

  // ── What you hold ──
  long: {
    title: 'Long',
    what: 'Holding shares you bought. You make money if the price rises.',
  },
  short: {
    title: 'Short',
    what: 'Having sold shares you did not own, to buy them back later. You make money if the price falls.',
  },
  flat: {
    title: 'Flat',
    what: 'Holding no shares at all. Price moves can neither help nor hurt you.',
  },
  inventory: {
    title: 'Inventory',
    what: 'The shares a market maker has ended up holding from its fills. Another word for position.',
    why: 'A maker wants to earn the spread, not to bet on direction, so inventory is a risk to work off.',
  },
  cap: {
    title: 'Position cap',
    what: 'The most shares your bot may hold at once, long or short. Sizes in the game are a percentage of it.',
  },
  mark: {
    title: 'Marking to market',
    what: 'Valuing the shares you hold at the current real price, every tick, as if you sold them right now.',
    why: 'Your score counts gains and losses the moment the price moves, not only when you sell.',
  },
  upnl: {
    title: 'Open profit or loss',
    what: 'What you would make or lose if you closed your position right now. It is not locked in until you do.',
  },
  pnl: {
    title: 'P&L',
    what: 'Profit and loss: how much money you have made or lost so far.',
  },

  // ── Ways to trade ──
  maker: {
    title: 'Market maker',
    what: 'A trader who offers to buy and to sell all day and earns the gap between the two prices.',
    why: 'Makers get paid for waiting, and get hurt when the price jumps through their orders.',
  },
  width: {
    title: 'Width',
    what: 'How far apart your buy price and your sell price sit. Wider earns more on each trade but trades less often.',
  },
  skew: {
    title: 'Skew',
    what: 'Shifting both of your quotes up or down together, so one side fills more easily than the other.',
    why: 'A maker holding too many shares skews down: it sells more readily and buys less.',
  },
  stale: {
    title: 'Stale',
    what: 'A waiting order whose price made sense a moment ago but not now: the real price moved and the order did not.',
  },
  sweep: {
    title: 'The sweep',
    what: 'At the end of every tick, any waiting order left on the wrong side of the real price is taken at its own price, by the Street or by an arbitrage trader, who looks for orders left at the wrong price.',
  },
  edge: {
    title: 'Edge',
    what: 'How far a trade is in your favour: the cents you gain by buying below the real price or selling above it.',
    why: 'A trade is only worth making when its edge is bigger than its costs.',
  },
  stop: {
    title: 'Stop',
    what: 'A rule that gets you out of a losing trade: once the loss passes a limit, close the position.',
    why: 'It caps slow losses. It cannot help when the price jumps straight past it.',
  },
  gap: {
    title: 'Gap',
    what: 'A price jump with nothing in between: the price is at one level, and a tick later it is somewhere else.',
    why: 'No stop can sell on the way down, because there was no way down.',
  },
  hedge: {
    title: 'Hedge',
    what: 'A second trade made to cancel out some of the risk of the first.',
  },
  signal: {
    title: 'Signal',
    what: 'A measurable clue about where the price may go next, such as how far it has just moved. Your news desk sends its signals as a number: +100 is very good news for the price, −100 is very bad, 0 is nothing.',
    why: 'A bot cannot read words. It acts on numbers, and a signal is news turned into one.',
  },
  momentum: {
    title: 'Momentum',
    what: 'The idea that a price which has been moving one way will keep going that way for a while.',
  },
  meanReversion: {
    title: 'Mean reversion',
    what: 'The idea that a price which has stretched away from its recent average will drift back toward it.',
  },
  trend: {
    title: 'Trend',
    what: 'A price moving steadily in one direction over many ticks.',
  },
  noise: {
    title: 'Noise',
    what: 'Small random price wiggles that mean nothing and cannot be predicted.',
  },
  mixed: {
    title: 'Mixed strategy',
    what: 'Choosing between moves at random on purpose, so rivals cannot predict what you will do.',
  },
  equilibrium: {
    title: 'Equilibrium',
    what: 'A set of strategies where no player can do better by changing theirs alone.',
  },

  // ── Measuring results ──
  luck: {
    title: 'Luck share',
    what: 'How much of the difference between one day and the next came from price moves the bot did not choose.',
    why: 'Near 100% means the bot is riding the market. A skilled bot brings it down.',
  },
  markout: {
    title: 'Markout',
    what: 'Where the price went shortly after your fill. If it moved against you, the fill was a bad one.',
  },
  adverse: {
    title: 'Adverse selection',
    what: 'Your waiting orders fill most often exactly when you would rather they did not: when the other trader knows something you do not.',
  },
  sigma: {
    title: 'σ (sigma)',
    what: 'Shorthand for volatility: the size of a typical price move.',
  },
  sd: {
    title: 'Standard deviation',
    what: 'A measure of how spread out results are around their average. Bigger means less predictable.',
  },
  variance: {
    title: 'Variance',
    what: 'How much results swing around their average: the standard deviation squared.',
    why: 'High variance means luck decides any single day.',
  },
  sharpe: {
    title: 'Sharpe ratio',
    what: 'Average profit divided by how much that profit swings. Higher means steadier earnings for the risk taken.',
  },
  kelly: {
    title: 'Kelly sizing',
    what: 'A formula for how much to bet: more when your edge is large and sure, less when it is small or shaky, nothing when you have none.',
  },
  valueAtRisk: {
    title: 'Value at Risk',
    what: 'A loss you should beat on almost every day. A 99% Value at Risk of $5,000 means you lose more than that only about one day in a hundred.',
  },
  shortfall: {
    title: 'Expected shortfall',
    what: 'The average loss on your very worst days: how bad it gets when it does go wrong.',
  },
  stress: {
    title: 'Stress test',
    what: 'Asking what you would lose if a rare, violent move happened right now, and sizing your position so you could survive it.',
  },

  // ── News and the models that read it ──
  newsDesk: {
    title: 'News desk',
    what: 'Your fund’s readers. Each one watches a news source, reads every item with a model, and turns it into a signal your bots can act on.',
    why: 'News moves prices. A desk that reads quickly and correctly is ahead of the move; one that reads badly sends your bots the wrong way.',
  },
  reader: {
    title: 'Reader',
    what: 'One seat on the news desk: a source to watch, filters that tidy it, a model that reads each item, and the signal it writes its answer to.',
  },
  source: {
    title: 'News source',
    what: 'Where a reader gets its news: the news wire, company filings or social chatter. Each is fast or slow, and trustworthy or not, in its own way.',
  },
  wire: {
    title: 'News wire',
    what: 'Professional headlines, published seconds after something happens. Fast and mostly right, but some are worded to mislead a quick reader.',
  },
  filing: {
    title: 'Company filing',
    what: 'A report a company has to publish, such as its results for the quarter. The headline says almost nothing. The numbers that matter are in the body.',
    try: 'Give a filing to the report reader, and have it read the full text.',
  },
  chatter: {
    title: 'Social chatter',
    what: 'Posts from strangers online. Most are noise. A few are early and right, and run ahead of the news wire.',
  },
  rumour: {
    title: 'Rumour',
    what: 'A claim nobody has confirmed yet. A true one is worth a lot, because the price has not moved. Most are false.',
  },
  readingModel: {
    title: 'Reading model',
    what: 'The part of a reader that decides what a news item means for the price. Simple ones follow a rule, a classifier has learned from examples, and a language model reads like a person.',
    why: 'Better models are fooled less often. They also answer later and cost more for each item.',
  },
  wordCounter: {
    title: 'Word counter',
    what: 'The simplest model that takes a side. It counts the good words and the bad words in a headline.',
    why: 'It answers in one tick for a dollar, and a headline like “profit warning withdrawn” fools it.',
  },
  classifier: {
    title: 'Classifier',
    what: 'A model that has learned from thousands of old headlines to sort new ones into good news, bad news and nothing.',
    why: 'Slower and dearer than a word counter, and much harder to fool.',
  },
  reportReader: {
    title: 'Report reader',
    what: 'A model that pulls the numbers out of a company’s report and compares them with what was expected.',
  },
  languageModel: {
    title: 'Language model',
    what: 'A large AI model that reads text the way a person would. ChatGPT and Claude are language models.',
    why: 'It understands tricky wording best. It is also the slowest reader and the dearest, and it runs on a key: the free house one, or your own.',
  },
  provider: {
    title: 'Provider',
    what: 'A company that runs language models you can use, such as OpenAI, Anthropic or Google.',
  },
  apiKey: {
    title: 'API key',
    what: 'A long password that lets a program use a provider’s models, billed to whoever owns the key. You get one from the provider’s website.',
    why: 'The game keeps your key on this computer and sends it only to that provider.',
  },
  houseKey: {
    title: 'House key',
    what: 'A key that belongs to the game’s server, not to you. It lets every player use a short list of cheap language models for free, up to a number of readings a day.',
  },
  wordFilter: {
    title: 'Word filter',
    what: 'A rule that throws news items away before the model reads them: keep only items with certain words, or drop items with others.',
    why: 'An item that is thrown away costs nothing and cannot raise a false alarm.',
  },
  repeatNews: {
    title: 'Repeat',
    what: 'A news item that says what an earlier one already said. The price moved the first time.',
    why: 'A bot that trades a repeat pays the spread for a move that is already over.',
  },
  confidence: {
    title: 'Confidence',
    what: 'How sure a model is of its reading, from 0 to 100.',
  },
  call: {
    title: 'Call',
    what: 'A signal that takes a side: the news desk saying that an item is good for the price, or bad. A bot that passes the news on over the radio makes a call too.',
    why: 'A right call puts you ahead of the move. A wrong one, or a call on news that moves nothing, is a trade you pay for.',
  },
  falseAlarm: {
    title: 'False alarm',
    what: 'A signal about news that moved nothing. A bot that trades it pays the spread and the fee for no reason.',
  },
  deskBill: {
    title: 'Desk bill',
    what: 'What your news desk charges for every item its models read. A simple model costs a dollar or so an item; a language model costs more.',
  },

  // ── Trade types ──
  tradeType: {
    title: 'Trade type',
    what: 'The kind of account a bot trades through. It sets whether the bot may sell short, how much it may borrow, what holding a position costs, and when a losing position is closed by force.',
  },
  cashAccount: {
    title: 'Cash account',
    what: 'The plainest trade type. The bot buys shares with money it has and sells only shares it owns: no borrowing, no selling short, and nothing can be closed by force.',
  },
  margin: {
    title: 'Margin',
    what: 'Your own money standing behind a position that is bigger than you could pay for. On a margin account a bot may hold twice what it could pay for, and may sell short by borrowing the shares. On a perpetual, the margin is the part of the position’s value that is set aside for it.',
    why: 'Losses on such a position come out of the margin first. When it is used up, the position is closed by force.',
  },
  futures: {
    title: 'Futures',
    what: 'A contract that follows a price without owning the shares. You put down a small deposit and win or lose on the whole amount, so a futures account can hold up to twenty times its money, long or short.',
    why: 'There is nothing to borrow, so holding costs nothing. But a small move against a big position is enough to be closed by force.',
  },
  leverage: {
    title: 'Leverage',
    what: 'How big your position is compared with your own money. At 2× a 1% move in the price changes your account by 2%.',
    why: 'Leverage multiplies wins and losses alike. It never makes a bad trade good.',
  },
  forcedClose: {
    title: 'Forced close',
    what: 'When losses use up most of the money behind a borrowed position, the exchange closes it for you at once, charges a fee and keeps the bot out of trading for a while. Traders call it a margin call or a liquidation.',
    try: 'Trade smaller, or close a losing trade yourself before the exchange does.',
  },
  carry: {
    title: 'Carrying cost',
    what: 'What it costs to keep a borrowed position open: a fee for borrowed shares while you are short, interest on borrowed money while you are long. It is charged every tick.',
  },
  // ── Coin markets ──
  coinMarket: {
    title: 'Coin market',
    what: 'A market for a cryptocurrency, such as Bitcoin. It trades all day, every day, with no opening or closing bell, and a coin can be bought in parts.',
    why: 'Nothing closes a trade for you at the end of a day. Taking costs 0.03% of the trade’s value, and an order that waits and is filled pays nothing.',
  },
  btc: { title: 'BTC', what: 'Bitcoin’s ticker: the short code it trades under.' },
  eth: { title: 'ETH', what: 'Ether’s ticker: the short code it trades under.' },
  sol: { title: 'SOL', what: 'Solana’s ticker: the short code it trades under.' },
  doge: { title: 'DOGE', what: 'Dogecoin’s ticker: the short code it trades under.' },
  spot: {
    title: 'Spot',
    what: 'Trading the coin itself with your own money: you buy coins, hold them, and sell what you hold.',
    why: 'A spot position is never closed by force and pays no funding. It cannot sell short, so it only profits when the price rises.',
  },
  perp: {
    title: 'Perpetual',
    what: 'A contract on a coin’s price that never expires. It gains and loses as the coin does, and nobody has to hold the coin.',
    why: 'It can be traded long or short, and bigger than your own money. Its holders pay or are paid funding, and a position is closed by force when its margin runs out.',
  },
  funding: {
    title: 'Funding',
    what: 'A payment between the holders of a perpetual, made at set times. When the funding rate is above zero, everyone who is long pays everyone who is short that share of their position. Below zero, shorts pay longs.',
    why: 'The rate is high when most traders are long, so staying on the crowded side costs money. That keeps the perpetual’s price close to the coin’s.',
    try: 'Read Funding rate and Time to funding. A position that is not held on the tick of a payment pays nothing and is paid nothing.',
  },
  leverageSetting: {
    title: 'Leverage setting',
    what: 'The most a perpetual account may hold for each dollar of its own money. At 20× the position may be twenty times the account, and a twentieth of the position’s value is set aside as its margin.',
    why: 'A higher setting allows bigger trades and leaves less room: at 20× a move of about 4.5% against a position uses its margin up, and at 5× about 20%.',
  },
  isolated: {
    title: 'Isolated margin',
    what: 'Only the margin set aside for a position stands behind it. When that is used up the position is closed by force, and the rest of the account is not touched.',
    why: 'The loss on one trade is limited to its margin. The price does not have to move far to use it up.',
  },
  cross: {
    title: 'Cross margin',
    what: 'Everything in the bot’s account stands behind its position.',
    why: 'A position can take a much bigger move before it is closed by force. If it is closed, nearly the whole account is gone.',
  },
  priceStep: {
    title: 'Price step',
    what: 'The smallest amount a price moves by on a coin market. A ticket’s distances are counted in steps there: one step is $1 on Bitcoin, 10 cents on Ether and 1 cent on Solana.',
  },
  forcedWave: {
    title: 'Wave of forced closes',
    what: 'Many traders on borrowed money being closed by force one after another. Each forced sale pushes the price down, and the lower price closes the next trader. Traders call it a liquidation cascade.',
    why: 'The price moves fast and goes too far. On practice days about half of the move comes back once the forced closes stop. A real market makes no such promise.',
    try: 'Read Forced closes, and wait until it is back near zero before trading against the move.',
  },
  squeeze: {
    title: 'Squeeze',
    what: 'A fast rise that closes short positions by force. Each forced purchase pushes the price up further.',
  },
  cashCarry: {
    title: 'Cash and carry',
    what: 'Holding a coin and selling the same amount of its perpetual short. When the price moves, one gains what the other loses, and the funding paid to the short is left.',
    why: 'It earns the funding without a view on the price, while the rate stays above zero and the short is not closed by force.',
  },
  reduceOnly: {
    title: 'Reduce-only order',
    what: 'An order that may only make a position smaller. It is cut back to what is held, and pulled when nothing is held.',
    why: 'A bot can leave one waiting to take its profit with no risk of opening a new position the other way.',
  },
  shortSelling: {
    title: 'Selling short',
    what: 'Selling shares you do not own, by borrowing them, to buy them back later. You profit if the price falls and lose if it rises.',
    why: 'It is the only way to make money from bad news.',
  },

  // ── Bots working together ──
  scalper: {
    title: 'Scalper',
    what: 'A bot that decides every tick and trades quickly, by taking or by posting. It lives on small, fast trades.',
  },
  radio: {
    title: 'Radio',
    what: 'How the bots in one fund talk. A bot says a number on a channel, and its teammates hear it on their next decision, one tick later.',
    why: 'It lets one bot act on what another one knows: a Maker can step aside when the Scalper hears news.',
  },
  fund: {
    title: 'Fund',
    what: 'A team of bots under one owner, you or a rival: the bots, the money behind them and the news desk they share. A fund’s result is the sum of its bots’.',
  },

  // ── Competitive play ──
  testArena: {
    title: 'Test arena',
    what: 'The screen where a bot trades a whole session by itself: a practice session at any time, or the real US session on real prices once it is locked in.',
    why: 'A bot that holds up there has traded a session nobody chose for it. No real orders are ever sent.',
  },
  arena: {
    title: 'Arena',
    what: 'One campaign level’s pit, opened for ranked play. Every player may enter one bot there, and each arena keeps a table of its own.',
    why: 'An arena keeps its level’s rules: the same stock, the same kind of bot and the same few slots for each bot.',
  },
  rankedMatch: {
    title: 'Ranked match',
    what: 'Your bot against another player’s bot, in the same pit on three practice days. Each day is run twice, once with either bot seated first. The higher total score wins.',
    why: 'A ranked match moves both ratings. It never changes your stars or your campaign.',
  },
  rating: {
    title: 'Rating',
    what: 'A number that says how strong a bot has shown itself to be in one arena. Everyone starts at 1,200. A win raises it and a loss lowers it, by up to 32 a match.',
    why: 'Beating a higher-rated bot is worth more than beating a lower-rated one, and losing to a lower-rated bot costs more.',
  },
  callsign: {
    title: 'Callsign',
    what: 'The name you play ranked matches under. It is what other players see beside your bots on every table.',
    why: 'A callsign comes with a sign-in code, which is the only way to use it in another browser.',
  },
  houseBot: {
    title: 'House bot',
    what: 'A bot the game enters itself, so that an arena always has someone to play. Its callsign is made up: nobody is behind it.',
    why: 'It plays ranked matches like any other entry, and its rating moves when you beat it or lose to it.',
  },
} satisfies Record<string, TipInfo>;

export type TermKey = keyof typeof GLOSSARY;

/** A short line per part, in the player's words. */
const SHORT: Record<string, string> = {
  // You
  position: 'How many shares you hold',
  upnl: 'Profit or loss on the shares you hold',
  pnl: 'Your profit so far today',
  open_orders: 'How many of your orders are waiting',
  queue_ahead: 'Shares waiting ahead of your order',
  markout: 'Whether your recent fills turned out good',
  my_age: 'How long your oldest order has waited',
  mem: 'A number your bot remembers',
  // Time
  clock: 'Time since the opening bell',
  ticks_left: 'Time until the closing bell',
  phase: 'Fires every N ticks: a rhythm',
  // Real market
  ret: 'How far the price moved recently',
  ma_dist: 'Price compared with its recent average',
  range_pos: 'Where the price sits in its recent range',
  vol: 'How jumpy the price is right now',
  vwap_dist: 'Price compared with the day’s average trade',
  rvol: 'Trading volume compared with normal',
  // Book and tape
  spread: 'Gap between the best buy and sell price',
  imbalance: 'More buyers or more sellers near the price',
  depth_to: 'Shares on offer near the price',
  tape_flow: 'Are traders mostly buying or selling',
  edge: 'A rival’s quote is on the wrong side of the real price',
  lot_repeat: 'Same-size trades repeating: an algorithm',
  quote_age: 'How long a rival’s best quote has waited',
  // Floor
  rivals_here: 'How many rivals trade this pit',
  // Account
  leverage: 'How big your position is next to your money',
  liq_dist: 'How far the price is from a forced close',
  // News desk
  signal: 'What the news desk made of the latest news',
  signal_conf: 'How sure the desk is of that reading',
  signal_age: 'How long ago the desk last spoke',
  // Team
  heard: 'The last number a teammate said',
  heard_age: 'How long the radio has been quiet',
  // Coin market
  funding: 'What a long pays a short at the next payment',
  funding_in: 'Ticks until the next funding payment',
  forced: 'Other traders being closed by force',
  // Actions
  take: 'Buy or sell right now',
  post: 'Leave an order and wait to be filled',
  quote: 'Offer to buy and to sell at the same time',
  cancel: 'Pull your waiting orders',
  close: 'Get out of your position',
  hold: 'Do nothing this tick',
  // Logic
  chance: 'Take this branch only some of the time',
  memory: 'Count or remember something',
  say: 'Tell your teammates a number',
};

const WHY: Record<string, Pick<TipInfo, 'why' | 'try'>> = {
  position: {
    why: 'Most bots start by asking how much they already hold.',
    try: 'If position is 0%, buy. Otherwise do something else.',
  },
  upnl: {
    why: 'This is how a bot knows a trade went wrong.',
    try: 'A stop: if open P&L is below −20 bp, close 100%.',
  },
  vol: { try: 'Quote wider, or stop taking, when volatility is high.' },
  spread: { try: 'Only post when the spread is wide enough to pay you.' },
  markout: { try: 'If markout turns negative, you are being picked off: back away.' },
  edge: { try: 'Take only when the stale edge beats your fee.' },
  quote_age: { try: 'Old rival quotes are the stale ones worth sniping.' },
  my_age: { try: 'Cancel and re-quote orders that have waited too long.' },
  ticks_left: { try: 'Get flat before the bell instead of paying the closing fee.' },
  leverage: { try: 'Stop adding to a position once leverage passes a number you can live with.' },
  liq_dist: {
    why: 'A forced close costs a fee and keeps the bot out of trading for a while. Getting out yourself costs only the spread.',
    try: 'If the room before a forced close is under 1%, close 100%.',
  },
  signal: {
    why: 'This is how news reaches a bot: above zero is good for the price, below zero is bad.',
    try: 'If the signal is above 20, buy. If it is below −20, sell.',
  },
  signal_conf: { try: 'Trade bigger when the desk is sure, smaller when it is guessing.' },
  signal_age: {
    why: 'News is only worth trading while it is fresh. The price catches up within a few ticks.',
    try: 'Act only if the signal is under 4 ticks old, and get out once it is older than 14.',
  },
  heard: {
    why: 'It is whatever a teammate chose to say: a signal, its position, or a code you made up.',
    try: 'A Maker that hears a number above 20 pulls its quotes: the price is about to rise.',
  },
  heard_age: { try: 'Step aside for a few ticks after a teammate speaks, then go back to work.' },
  funding: {
    why: 'Whoever holds a perpetual on the tick of a payment pays or is paid. A high rate makes a long position cost money to hold.',
    try: 'If the funding rate is above 10 bp and Time to funding is under 3 ticks, close a long.',
  },
  funding_in: {
    why: 'A position that is not held on the tick of a payment pays nothing and is paid nothing.',
    try: 'Get out of a long just before a payment while the rate is high, and buy back after it.',
  },
  forced: {
    why: 'A wave of forced closes moves the price fast and too far. On practice days about half of the move comes back once the wave stops. A real market makes no such promise.',
    try: 'Wait until Forced closes is back near zero before you buy after a fall.',
  },
  say: {
    why: 'One bot can read the news desk and tell the others, who hear it one tick later.',
    try: 'When a signal has just arrived, say it on channel 1.',
  },
  take: { why: 'Certain and fast, but you pay the spread and a fee every time.' },
  post: { why: 'You earn the spread and a rebate, but only if someone trades with you.' },
  quote: { why: 'Market makers earn the spread on both sides, but get picked off when the price jumps.' },
  close: { why: 'Every strategy needs a way out.' },
  chance: { why: 'Mixed strategies are harder for rivals to read and exploit.' },
};

/** Parts that are neither a sensor nor an action. */
const LOGIC: Record<string, { title: string; what: string }> = {
  chance: { title: 'Chance', what: 'Opens its branch with a set probability, using seeded randomness.' },
  memory: { title: 'Memory', what: 'Writes to a memory slot and keeps evaluating.' },
  say: {
    title: 'Say on radio',
    what: 'Says a number on one of your fund’s four radio channels, then keeps evaluating. Teammates hear it on their next decision.',
  },
};

/**
 * On a coin level, the lines of a part that a coin pit's rules make untrue: there is no bell, taking
 * costs a share of the trade's value, and posting pays no fee and earns no rebate.
 */
const COIN_SHORT: Record<string, string> = {
  clock: 'Time since the session began',
  ticks_left: 'Time until the end of the session',
};
const COIN_WHY: Record<string, Pick<TipInfo, 'why' | 'try'>> = {
  take: { why: 'Certain and fast, but you pay the spread, and taking costs 0.03% of the trade’s value.' },
  post: { why: 'You earn the spread, and an order that waits and is filled pays no fee.' },
  ticks_left: {
    try: 'Get out before the end of the session: what is still open then is closed for the taker fee.',
  },
};

/**
 * The plain-English card for a part, by sensor/action id (or 'chance' / 'memory' / 'say'). On a coin
 * level (`coin`) it speaks of coins, price steps and the end of the session.
 */
export function partInfo(id: string, coin: Coin = null): TipInfo {
  const s = SENSOR_BY_ID.get(id);
  const a = ACTION_BY_ID.get(id);
  const logic = LOGIC[id];
  const title = s?.label ?? a?.label ?? logic?.title ?? id;
  const what = s?.help ?? a?.help ?? logic?.what ?? 'Writes to a memory slot and keeps evaluating.';
  if (!coin) return { title, what, ...WHY[id] };
  const why = WHY[id]?.why;
  const tryIt = WHY[id]?.try;
  return {
    title,
    what: marketWords(what, coin),
    ...(why === undefined ? {} : { why: marketWords(why, coin) }),
    ...(tryIt === undefined ? {} : { try: marketWords(tryIt, coin) }),
    ...COIN_WHY[id],
  };
}

export function partShort(id: string, coin: Coin = null): string {
  if (coin && COIN_SHORT[id]) return COIN_SHORT[id];
  return marketWords(SHORT[id] ?? partInfo(id).title, coin);
}
