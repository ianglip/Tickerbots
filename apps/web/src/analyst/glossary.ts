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
