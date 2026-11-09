/**
 * Alpaca wire shapes (REST v2 and the v2 market-data stream) and their
 * conversion to the integer-unit Trade/Quote the frame builder takes.
 */
import type { Quote, Status, Trade } from '../frames.ts';
import { internConditions } from '../rawcodec.ts';
import { parseTimestamp } from '../session.ts';

export interface RawTrade {
  /** RFC 3339 with nanoseconds. */
  t: string;
  x: string;
  p: number;
  s: number;
  c?: string[] | null;
  i: number;
  z: string;
  /** REST only: 'canceled' | 'incorrect' | 'corrected'. */
  u?: string;
}

export interface RawQuote {
  t: string;
  bx: string;
  bp: number;
  bs: number;
  ax: string;
  ap: number;
  as: number;
  c?: string[] | null;
  z: string;
}

export interface RawBar {
  t: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  n: number;
  vw: number;
}

export interface ClockResponse {
  timestamp: string;
  is_open: boolean;
  next_open: string;
  next_close: string;
}

export interface CalendarDay {
  date: string;
  /** "HH:MM" ET. */
  open: string;
  close: string;
  session_open?: string;
  session_close?: string;
  settlement_date?: string;
}

export interface TradesResponse {
  symbol?: string;
  trades: RawTrade[] | null;
  next_page_token: string | null;
}

export interface QuotesResponse {
  symbol?: string;
  quotes: RawQuote[] | null;
  next_page_token: string | null;
}

export interface MultiBarsResponse {
  bars: Record<string, RawBar[]> | null;
  next_page_token: string | null;
}

// --- stream messages -------------------------------------------------------

export interface StreamTrade extends RawTrade {
  T: 't';
  S: string;
}

export interface StreamQuote extends RawQuote {
  T: 'q';
  S: string;
}

export interface StreamStatus {
  T: 's';
  S: string;
  /** Status code: CTA '2' halt / '3' resume; UTP 'H' halt, 'P' pause, 'Q' quote resumption, 'T' resume. */
  sc: string;
  sm?: string;
  rc?: string;
  rm?: string;
  t: string;
  z?: string;
}

export interface StreamLuld {
  T: 'l';
  S: string;
  u: number;
  d: number;
  i: string;
  t: string;
  z?: string;
}

export interface StreamControl {
  T: 'success' | 'error' | 'subscription';
  msg?: string;
  code?: number;
  [channel: string]: unknown;
}

/** Any stream message ('t','q','s','l','c','x','b',... and control messages). */
export interface StreamMessage {
  T: string;
  S?: string;
  t?: string;
  [field: string]: unknown;
}

// --- normalization ---------------------------------------------------------

/** The one place float vendor prices become integer units (1 unit = $0.0001). */
export function priceUnits(p: number): number {
  if (!Number.isFinite(p) || p < 0) throw new Error(`bad price: ${p}`);
  return Math.round(p * 10_000);
}

const ID_SPACE = 2 ** 52;

/**
 * Trade ids are uint64 on the wire; JSON numbers above 2^53 arrive rounded. Keep
 * ids in [0, 2^52) so they (and their deltas) stay exact in the archive codec.
 */
export function normId(i: number): number {
  if (!Number.isFinite(i)) return 0;
  if (Number.isSafeInteger(i) && i >= 0 && i < ID_SPACE) return i;
  return ((Math.trunc(i) % ID_SPACE) + ID_SPACE) % ID_SPACE;
}

export function normTrade(raw: RawTrade): Trade {
  const { us, ns } = parseTimestamp(raw.t);
  const tr: Trade = {
    t: us,
    ns,
    x: raw.x,
    p: priceUnits(raw.p),
    s: raw.s,
    c: internConditions(raw.c),
    i: normId(raw.i),
    z: raw.z,
  };
  if (raw.u) tr.u = raw.u;
  return tr;
}

export function normQuote(raw: RawQuote): Quote {
  const { us, ns } = parseTimestamp(raw.t);
  return {
    t: us,
    ns,
    bx: raw.bx,
    bp: priceUnits(raw.bp),
    bs: raw.bs,
    ax: raw.ax,
    ap: priceUnits(raw.ap),
    as: raw.as,
    c: internConditions(raw.c),
    z: raw.z,
  };
}

export function normStatus(raw: StreamStatus): Status {
  const st: Status = { t: parseTimestamp(raw.t).us, sc: raw.sc };
  if (raw.rc) st.rc = raw.rc;
  return st;
}
