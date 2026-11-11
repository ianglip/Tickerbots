/**
 * The recorded day of each symbol on the live feed, as the game server reads it from this machine's
 * archive (apps/server/src/live/market.ts): a summary of every symbol, and one symbol in detail with
 * its minute bars and headlines. Prices are in the archive's units, 1 = $0.0001.
 */
import { useEffect, useState } from 'react';

export interface DaySummary {
  sym: string;
  date: string;
  open: number;
  high: number;
  low: number;
  last: number;
  vwap: number;
  volume: number;
  trades: number;
  prevClose: number | null;
  prevDate: string | null;
  spreadBp: number;
  moveBp: number;
  minutes: number;
  lastMinute: number;
}

export interface MinuteColumns {
  m: number[];
  o: number[];
  h: number[];
  l: number[];
  c: number[];
  vwap: number[];
  v: number[];
  n: number[];
  spread: number[];
}

export interface Headline {
  id: string;
  at: string;
  headline: string;
  summary: string;
  source: string;
  url: string;
  also: string[];
}

export interface SymbolDetail {
  summary: DaySummary;
  bars: MinuteColumns;
  news: Headline[];
  newsFrom: 'archive' | 'archive and vendor';
}

/** What each symbol on the feed is, for players who do not know the tickers. */
export const NAMES: Record<string, string> = {
  SPY: 'a fund of the 500 biggest US companies',
  QQQ: 'a fund of 100 big Nasdaq companies, mostly technology',
  AAPL: 'Apple',
  MSFT: 'Microsoft',
  NVDA: 'Nvidia',
  AMD: 'AMD, the chip maker',
  GOOGL: 'Alphabet, Google’s parent company',
  META: 'Meta, the owner of Facebook and Instagram',
  AMZN: 'Amazon',
  TSLA: 'Tesla',
  JPM: 'JPMorgan Chase, the bank',
  XOM: 'Exxon Mobil, the oil company',
  FAKEPACA: 'the test stream’s made-up symbol',
};

/** How often an open Live screen asks again while the market is recording. */
const REFRESH_MS = 60_000;

async function getJson<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(path);
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

/** Every symbol's day so far, by symbol; empty until the server answers (or when it is too old to). */
export function useDaySummaries(): Map<string, DaySummary> {
  const [byId, setById] = useState<Map<string, DaySummary>>(() => new Map());
  useEffect(() => {
    let live = true;
    const load = async () => {
      const got = await getJson<{ symbols: DaySummary[] }>('/api/market/summary');
      if (live && got) setById(new Map(got.symbols.map((s) => [s.sym, s])));
    };
    void load();
    const timer = window.setInterval(load, REFRESH_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, []);
  return byId;
}

export type DetailState =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'ready'; detail: SymbolDetail; market: SymbolDetail | null };

/** The symbol a day is compared with: the S&P 500 fund, or for that fund itself, the Nasdaq-100 one. */
export const benchmarkOf = (sym: string) => (sym === 'SPY' ? 'QQQ' : 'SPY');

/** One symbol's day in detail, with its benchmark's beside it to compare against. */
export function useSymbolDetail(sym: string): DetailState {
  const [state, setState] = useState<DetailState>({ kind: 'loading' });
  useEffect(() => {
    let live = true;
    setState({ kind: 'loading' });
    const load = async () => {
      const [detail, market] = await Promise.all([
        getJson<SymbolDetail>(`/api/market/symbol/${encodeURIComponent(sym)}`),
        getJson<SymbolDetail>(`/api/market/symbol/${benchmarkOf(sym)}`),
      ]);
      if (!live) return;
      setState(detail ? { kind: 'ready', detail, market } : { kind: 'missing' });
    };
    void load();
    const timer = window.setInterval(load, REFRESH_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [sym]);
  return state;
}

// ── Words and numbers ──

/** Dollars and cents from archive units. */
export const usd = (u: number) =>
  `$${(u / 10_000).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A signed change in dollars: "+$0.70", "−$1.25". */
export const usdChange = (u: number) => `${u > 0 ? '+' : u < 0 ? '−' : ''}${usd(Math.abs(u))}`;

/** A signed percentage of `base`: "+0.09%". */
export function pctChange(u: number, base: number): string {
  if (!base) return '';
  const p = (u / base) * 100;
  const text = Math.abs(p).toFixed(Math.abs(p) < 10 ? 2 : 1);
  return `${p > 0 ? '+' : p < 0 ? '−' : ''}${text}%`;
}

/** A count in plain words: 1,327,823 becomes "1.33 million". */
export function count(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)} million`;
  return Math.round(n).toLocaleString('en-US');
}

/** Minutes from 09:30 as a New York clock time: 0 is "09:30". */
export function minuteClock(m: number): string {
  const t = 9 * 60 + 30 + m;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

/** The weekday of a session date, for "Monday’s close". */
export function weekday(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
}

/** When a headline was published, as a New York time, with the day when it is not the session’s own. */
export function newsTime(at: string, sessionDate: string): string {
  const d = new Date(at);
  const day = d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const time = d.toLocaleTimeString('en-US', {
    timeZone: 'America/New_York',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  if (day === sessionDate) return `${time} ET`;
  const label = d.toLocaleDateString('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  return `${label}, ${time} ET`;
}
