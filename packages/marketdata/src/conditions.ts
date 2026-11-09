/**
 * Trade sale conditions: which prints may set R / OHLC / VWAP ("updates last
 * sale") and which count toward volume.
 *
 * Tapes A and B are disseminated by the CTA (CTS) and tape C by the UTP SIP;
 * the same letter can mean different things on each (e.g. 'B' is Average Price
 * on CTA but Bunched Trade on UTP), so classification is per tape.
 *
 * Sources (the consolidated columns):
 *  - CTS Pillar Multicast Output Binary Specification v2.10+ (2024), "Sale
 *    Condition" field description and its Notes #2-#4.
 *  - UTP Data Feed Services Specification v4.1 (Sept 2026), section 3.14.2
 *    "UTP Sale Condition Matrix" and its footnotes 1-3.
 *
 * A print with several conditions qualifies only if every condition qualifies
 * ("a NO takes precedence", both specs).
 */

/**
 * Consolidated last-sale rule:
 *  - 'yes'  always updates the last sale;
 *  - 'no'   never does;
 *  - 'only' only when it is the first/only last-sale-eligible trade of the day
 *           (CTA note #2, UTP footnote 1) -- we treat it as 'no';
 *  - 'cond' Sold Last (late-reported but in sequence; CTA note #3, UTP footnote 2)
 *           -- we treat it as 'yes'.
 */
export type LastRule = 'yes' | 'no' | 'only' | 'cond';

export interface ConditionRule {
  readonly name: string;
  readonly last: LastRule;
  /** Updates the consolidated high/low; null = reserved/TBD in the spec. */
  readonly highLow: boolean | null;
  /** Counts toward consolidated volume; null = reserved/TBD in the spec. */
  readonly volume: boolean | null;
}

const rule = (
  name: string,
  last: LastRule,
  highLow: boolean | null,
  volume: boolean | null,
): ConditionRule => ({
  name,
  last,
  highLow,
  volume,
});

/** CTA (tapes A and B). */
export const CTA_CONDITIONS: Readonly<Record<string, ConditionRule>> = {
  ' ': rule('Regular Sale', 'yes', true, true),
  // '@' was the pre-Pillar regular-sale code; vendors (and IEX-sourced prints) still send it.
  '@': rule('Regular Sale', 'yes', true, true),
  B: rule('Average Price Trade', 'no', false, true),
  C: rule('Cash Trade (Same Day Clearing)', 'no', false, true),
  E: rule('Automatic Execution', 'yes', true, true),
  F: rule('Inter-market Sweep Order', 'yes', true, true),
  H: rule('Price Variation Trade', 'no', false, true),
  I: rule('Odd Lot Trade', 'no', false, true),
  K: rule('Rule 127 (NYSE) or Rule 155 (NYSE American)', 'yes', true, true),
  L: rule('Sold Last (Late Reporting)', 'cond', true, true),
  M: rule('Market Center Official Close', 'no', false, false),
  // Next Day Trade until T+1 settlement (May 2024); reserved since. Historical prints count as volume.
  N: rule('Next Day Trade (reserved since T+1)', 'no', false, true),
  O: rule('Market Center Opening Trade', 'yes', true, true),
  P: rule('Prior Reference Price', 'only', true, true),
  Q: rule('Market Center Official Open', 'no', false, false),
  R: rule('Seller', 'no', false, true),
  T: rule('Extended Hours Trade (Form T)', 'no', false, true),
  U: rule('Extended Hours Sold (Out of Sequence)', 'no', false, true),
  V: rule('Contingent Trade', 'no', false, true),
  X: rule('Cross/Periodic Auction Trade', 'yes', true, true),
  Z: rule('Sold (Out of Sequence)', 'only', true, true),
  '4': rule('Derivatively Priced', 'only', true, true),
  '5': rule('Market Center Reopening Trade', 'yes', true, true),
  '6': rule('Market Center Closing Trade', 'yes', true, true),
  '7': rule('Qualified Contingent Trade', 'no', false, true),
  '8': rule('Reserved', 'no', false, null),
  '9': rule('Corrected Consolidated Close Price as per Listing Market', 'yes', true, false),
};

/** UTP (tape C). */
export const UTP_CONDITIONS: Readonly<Record<string, ConditionRule>> = {
  '@': rule('Regular Sale', 'yes', true, true),
  ' ': rule('Regular Sale', 'yes', true, true),
  A: rule('Acquisition', 'yes', true, true),
  B: rule('Bunched Trade', 'yes', true, true),
  C: rule('Cash Sale', 'no', false, true),
  D: rule('Distribution', 'yes', true, true),
  E: rule('Placeholder', 'no', null, null),
  F: rule('Intermarket Sweep', 'yes', true, true),
  G: rule('Bunched Sold Trade', 'only', true, true),
  H: rule('Price Variation Trade', 'no', false, true),
  I: rule('Odd Lot Trade', 'no', false, true),
  K: rule('Rule 155 Trade (AMEX)', 'yes', true, true),
  L: rule('Sold Last', 'cond', true, true),
  M: rule('Market Center Official Close', 'no', false, false),
  N: rule('Next Day (reserved since T+1)', 'no', false, true),
  O: rule('Opening Prints', 'yes', true, true),
  P: rule('Prior Reference Price', 'only', true, true),
  Q: rule('Market Center Official Open', 'no', false, false),
  R: rule('Seller', 'no', false, true),
  S: rule('Split Trade', 'yes', true, true),
  T: rule('Form T', 'no', false, true),
  U: rule('Extended Trading Hours (Sold Out of Sequence)', 'no', false, true),
  V: rule('Contingent Trade', 'no', false, true),
  W: rule('Average Price Trade', 'no', false, true),
  X: rule('Cross/Periodic Auction Trade', 'yes', true, true),
  Y: rule('Yellow Flag Regular Trade', 'yes', true, true),
  Z: rule('Sold (Out of Sequence)', 'only', true, true),
  '1': rule('Stopped Stock (Regular Trade)', 'yes', true, true),
  '4': rule('Derivatively Priced', 'only', true, true),
  '5': rule('Re-Opening Prints', 'yes', true, true),
  '6': rule('Closing Prints', 'yes', true, true),
  '7': rule('Qualified Contingent Trade (QCT)', 'no', false, true),
  '8': rule('Placeholder For 611 Exempt', 'no', null, null),
  '9': rule('Corrected Consolidated Close (per listing market)', 'yes', true, false),
};

/**
 * Official prices rather than executions: never R, never volume. '9' updates the
 * consolidated last per spec, but it is a post-close correction (sent >= 16:00:30
 * with zero volume), not a trade the virtual exchange can be pinned to.
 */
const NON_EXECUTION = new Set(['M', 'Q', '9']);
const OPENING = new Set(['O', 'Q']);
const CLOSING = new Set(['6', 'M']);
const ODD_LOT = 'I';

export function conditionTable(tape: string): Readonly<Record<string, ConditionRule>> {
  return tape === 'A' || tape === 'B' ? CTA_CONDITIONS : UTP_CONDITIONS;
}

export interface TradeClass {
  /** May set R, OHLC and VWAP. */
  readonly r: boolean;
  /** Counts toward volume and the trade count. */
  readonly vol: boolean;
  /** Carries an opening-print condition ('O' or 'Q'). */
  readonly open: boolean;
  /** Carries a closing-print condition ('6' or 'M'). */
  readonly close: boolean;
  /** First condition code not in the table (treated as not R-eligible), or null. */
  readonly unknown: string | null;
}

export interface ConditionOptions {
  /**
   * Odd lots ('I') never update the official last sale, but on an IEX-only feed
   * most prints are odd lots and R would starve without them. Default true.
   */
  oddLotsSetR?: boolean;
}

const cache = new Map<string, TradeClass>();

/** Classify a print's conditions on a tape (memoized; conditions are single characters). */
export function classifyTrade(
  conditions: readonly string[] | null | undefined,
  tape: string,
  opts: ConditionOptions = {},
): TradeClass {
  const odd = opts.oddLotsSetR ?? true;
  const key = `${tape === 'A' || tape === 'B' ? 'A' : 'C'}${odd ? 1 : 0}${conditions ? conditions.join('\u0001') : ''}`;
  let hit = cache.get(key);
  if (!hit) {
    hit = classifyUncached(conditions ?? [], tape, odd);
    if (cache.size > 10_000) cache.clear();
    cache.set(key, hit);
  }
  return hit;
}

function classifyUncached(conditions: readonly string[], tape: string, oddLotsSetR: boolean): TradeClass {
  const table = conditionTable(tape);
  let r = true;
  let vol = true;
  let open = false;
  let close = false;
  let unknown: string | null = null;
  for (const code of conditions) {
    if (code === '') continue;
    const c = table[code];
    if (!c) {
      unknown ??= code;
      r = false;
      continue;
    }
    if (NON_EXECUTION.has(code)) {
      r = false;
      vol = false;
    } else if (code === ODD_LOT) {
      if (!oddLotsSetR) r = false;
    } else if (c.last === 'no' || c.last === 'only') {
      r = false;
    }
    if (c.volume === false) vol = false;
    if (OPENING.has(code)) open = true;
    if (CLOSING.has(code)) close = true;
  }
  return { r, vol, open, close, unknown };
}

/** Human-readable names of a print's conditions, for logs and debugging. */
export function describeConditions(conditions: readonly string[], tape: string): string[] {
  const table = conditionTable(tape);
  return conditions.map((c) => table[c]?.name ?? `unknown '${c}'`);
}

/** Trading-status codes (Alpaca `sc`) that start or end a halt. CTA uses digits, UTP letters. */
export const HALT_STATUS = new Set(['2', 'H', 'P']);
/** UTP 'Q' (quotation resumption) is still halted for trading, so only these resume. */
export const RESUME_STATUS = new Set(['3', 'T']);

/** Primary listing venue by tape, used to pick the opening/closing cross print. */
export function defaultListingExchange(tape: string): string | null {
  if (tape === 'A') return 'N'; // NYSE
  if (tape === 'B') return 'P'; // NYSE Arca (most tape-B ETFs, e.g. SPY)
  if (tape === 'C') return 'Q'; // Nasdaq
  return null;
}
