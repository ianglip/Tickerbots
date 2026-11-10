/**
 * The phrase book for the synthetic wire.
 *
 * Slots: {co} company, {sym} ticker, {partner}, {bank}, {product}, {city}, {m} a number of millions,
 * {k} a number of thousands; {$sym} and {$m} put a dollar sign in front. A phrase that starts with "*" is "fresh": it appears on game days but is
 * never shown to the house classifier in training, so the classifier has to generalise to it.
 */

export interface Company {
  symbol: string;
  name: string;
  product: string;
}

/** Made-up companies, so that no invented headline is ever about a real one. */
export const COMPANIES: Company[] = [
  { symbol: 'NOVR', name: 'Nova Robotics', product: 'warehouse robots' },
  { symbol: 'HLXB', name: 'Helix Bio', product: 'heart drug' },
  { symbol: 'KRNL', name: 'Kernel Chips', product: 'server chips' },
  { symbol: 'ORBF', name: 'Orbit Freight', product: 'cargo drones' },
  { symbol: 'SOLV', name: 'Solvent Energy', product: 'grid batteries' },
  { symbol: 'PXLS', name: 'Pixel Studios', product: 'game console' },
];

export const PARTNERS = [
  'Atlas Retail',
  'Meridian Air',
  'Granite Health',
  'Harbor Logistics',
  'Summit Power',
  'Bluepeak Cloud',
];
export const BANKS = ['Calder & Co', 'Northgate', 'Whitlock Partners', 'Ferro Securities', 'Lindqvist'];
export const CITIES = ['Austin', 'Lisbon', 'Osaka', 'Toronto', 'Leeds', 'Denver'];

/**
 * Good news, plainly worded. The plain lists mirror each other on purpose: orders are won and lost,
 * forecasts raised and cut. That way the classifier learns the verbs, not which nouns happen to be lucky.
 */
export const UP_PLAIN = [
  '{co} wins {$m} million contract with {partner}',
  '{co} raises full-year outlook on strong demand',
  '{bank} upgrades {co} to buy',
  '{co} announces {$m} million share buyback',
  'Regulator approves {co} {product}',
  '{co} reports record orders for {product}',
  '{co} profit jumps as {product} sales surge',
  '{partner} to expand partnership with {co}',
  '{co} lifts dividend after strong quarter',
  '{co} raises sales forecast after strong quarter',
  '{bank} raises {co} price target',
  '{co} wins large order from {partner}',
  '{co} restarts {product} production ahead of schedule',
  '{partner} doubles its {product} order with {co}',
  '{co} sees strong demand for {product} this quarter',
  '*{co} lands record {$m} million order from {partner}',
  '*{co} boosts sales forecast as {product} demand soars',
  '*{bank} turns bullish on {co}, raises price target',
];

/** Bad news, plainly worded. */
export const DOWN_PLAIN = [
  '{co} recalls {k},000 {product} units over safety fault',
  '{co} cuts full-year outlook as demand weakens',
  '{bank} downgrades {co} to sell',
  '{co} chief executive resigns amid accounting probe',
  '{co} faces lawsuit over {product} defects',
  'Regulator rejects {co} {product}',
  '{co} loses key contract with {partner}',
  '{co} profit falls as {product} sales slump',
  '{co} halts {product} production after plant fire',
  '{co} cuts sales forecast after weak quarter',
  '{bank} cuts {co} price target',
  '{partner} cancels large order with {co}',
  '{co} cuts dividend as profit falls',
  '{co} warns of weak demand for {product}',
  '{co} loses {$m} million order to a rival',
  '*{co} warns of weak quarter as {partner} cancels order',
  '*{co} slashes sales forecast on poor {product} demand',
  '*{bank} turns bearish on {co}, lowers price target',
];

/** Good news that sounds bad to a word counter. */
export const UP_TRICKY = [
  '{co} loss narrows more than feared',
  'Court dismisses lawsuit against {co}',
  '{co} avoids recall after safety fault ruled out',
  'Short seller drops fraud claim against {co}',
  '{co} ends strike with no layoffs',
  'Regulator closes {co} probe without penalty',
  '{co} denies report of {product} defects; {partner} confirms order',
  '*{co} downgrade fears fade as {bank} keeps buy rating',
  '*{co} not expected to cut outlook, says {bank}',
  '*Fire at {co} plant caused no damage; production unaffected',
];

/** Bad news that sounds good to a word counter. */
export const DOWN_TRICKY = [
  '{co} fails to win approval for {product}',
  '{co} record run ends as growth slows',
  '{partner} will not renew contract with {co}',
  '{co} strong sales not enough to offset rising costs',
  '{co} buyback suspended to protect cash',
  '{bank} removes {co} from best ideas list',
  '{co} upgrade hopes fade as {bank} stays cautious',
  '*{co} misses out on {$m} million {partner} contract',
  '*{co} profit growth weaker than hoped despite record sales',
  '*{co} approval delayed again; launch pushed back',
];

/** Published, and worth nothing. */
export const NOISE_PLAIN = [
  '{co} to present at {bank} conference next week',
  '{co} names new head of investor relations',
  '{co} schedules quarterly results for next month',
  '{co} opens new office in {city}',
  '{co} publishes annual sustainability report',
  '{co} to hold shareholder meeting in {city}',
  '*{co} updates its website and logo',
  '*{co} confirms date of annual meeting',
];

/** Worth nothing, with words that set off a word counter. */
export const NOISE_LOUD = [
  '{co} chief praises strong team spirit at record charity run',
  '{co} sponsors award for best young engineers',
  '{co} warns customers about fake recall emails',
  'Fire drill at {co} {city} office; no damage, no losses',
  '{co} wins best employer award in {city}',
  '{co} staff break record at {city} fun run',
  '*{co} museum exhibit recalls early failures and lawsuits',
  '*{co} chief jokes about weak coffee at strong quarter party',
];

/** One or two more sentences. A whole-item reader gets these; a headline reader does not. */
export const BODY_UP = [
  'Analysts said the news should lift profit this year.',
  'The company now expects sales to grow faster than planned.',
  'Investors had feared worse, and the result removes a big worry.',
  'The company said demand is stronger than it expected.',
  'Analysts called it a clear win and raised their profit estimates.',
];
export const BODY_DOWN = [
  'Analysts said the news will hurt profit this year.',
  'The company now expects sales to fall short of its plan.',
  'Investors had hoped for more, and the result adds a new worry.',
  'The company said demand is weaker than it expected.',
  'Analysts called it a clear setback and cut their profit estimates.',
];
export const BODY_FLAT = [
  'The company did not comment further.',
  'No change to financial targets was announced.',
  'The announcement has no effect on the business, the company said.',
];

/** Splits a true rumour from the wire headline that later confirms it. */
export const CONFIRMED_BY = ' => ';

/**
 * Rumours that turn out true carry detail a reader could check. Each is written with the wire headline
 * that confirms it a minute or two later, so the two tell one story.
 */
export const RUMOUR_TRUE_UP = [
  'hearing {partner} just signed a {$m} million contract with {$sym}, filing expected today => {co} wins {$m} million contract with {partner}',
  '{$sym} supplier says {product} shipments doubled this month, checked with two warehouses => {co} reports record orders for {product}',
  'two sources at {partner}: {$sym} partnership renewed for three years, announcement this week => {partner} to expand partnership with {co}',
  '*saw the permit myself: {$sym} approved to expand its {city} plant, notice dated today => {co} wins approval to expand {city} plant',
];
export const RUMOUR_TRUE_DOWN = [
  '{$sym} {product} line halted since the fire on Monday, staff sent home, saw the notice myself => {co} halts {product} production after plant fire',
  'two sources: {$sym} lost the {partner} contract, announcement this week => {co} loses key contract with {partner}',
  '{$sym} supplier says {partner} cancelled its {product} order, checked with two warehouses => {partner} cancels large order with {co}',
  '*recall notice for {k},000 {$sym} {product} units filed with the regulator today, document number attached => {co} recalls {k},000 {product} units over safety fault',
];
/** Rumours that come to nothing are loud and vague. */
export const RUMOUR_FALSE = [
  '{$sym} to the moon!!! huge news coming, trust me',
  '{$sym} is finished, sell everything now!!!',
  'big buyout of {$sym} tomorrow, my cousin works there',
  'everyone is loading {$sym}, do not miss this rocket!!!',
  '{$sym} going to zero, total fraud, wake up people!!!',
  'insiders dumping {$sym}, crash incoming, you heard it here first',
  '*{$sym} will double by friday, guaranteed, thank me later!!!',
  '*do not trust {$sym}, something huge and bad is coming!!!',
];
