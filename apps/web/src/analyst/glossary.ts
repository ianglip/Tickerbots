/**
 * The game's vocabulary in plain English: trading terms, and a one-line
 * description of every part (sensor, action, logic) a bot can be built from.
 * Long-form help for parts still comes from the playbook catalog.
 */
import { ACTION_BY_ID, SENSOR_BY_ID } from '@tb/playbook';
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
    what: 'One 5-second heartbeat of the market. Every tick your bot reads its tickets from Start and makes one decision.',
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
    what: 'A tax on holding shares while the price is jumpy. It grows with the size of your position and with volatility.',
    why: 'It stops lucky gambles from ranking well: two bots with the same profit score differently if one took far more risk.',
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
    what: 'Each ticket in your playbook uses one slot. Every level has a slot budget.',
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
    what: 'At the end of every tick, any waiting order left on the wrong side of the real price is taken at its own price, by the Street or by the arb (a trader who hunts mispriced orders).',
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
    what: 'A measurable clue about where the price may go next, such as how far it has just moved.',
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
  edge: 'A rival’s quote is stale: free money',
  lot_repeat: 'Same-size trades repeating: an algorithm',
  quote_age: 'How long a rival’s best quote has waited',
  // Floor
  rivals_here: 'How many rivals trade this pit',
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
  take: { why: 'Certain and fast, but you pay the spread and a fee every time.' },
  post: { why: 'You earn the spread and a rebate, but only if someone trades with you.' },
  quote: { why: 'Market makers earn the spread on both sides, but get picked off when the price jumps.' },
  close: { why: 'Every strategy needs a way out.' },
  chance: { why: 'Mixed strategies are harder for rivals to read and exploit.' },
};

/** The plain-English card for a part, by sensor/action id (or 'chance' / 'memory'). */
export function partInfo(id: string): TipInfo {
  const s = SENSOR_BY_ID.get(id);
  const a = ACTION_BY_ID.get(id);
  const title = s?.label ?? a?.label ?? (id === 'chance' ? 'Chance' : id === 'memory' ? 'Memory' : id);
  const what =
    s?.help ??
    a?.help ??
    (id === 'chance'
      ? 'Opens its branch with a set probability, using seeded randomness.'
      : 'Writes to a memory slot and keeps evaluating.');
  return { title, what, ...WHY[id] };
}

export function partShort(id: string): string {
  return SHORT[id] ?? partInfo(id).title;
}
