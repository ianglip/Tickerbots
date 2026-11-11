/**
 * What the Live screen shows about a symbol beyond its last second: the trading day so far in
 * one-minute bars, the close of the day before, and the latest headlines tagged with it.
 *
 * It is read from this machine's own archive: the day's 5-second frames (the recorder rewrites that
 * file every minute while the market is open), the frames of the session before, and the news files.
 * With the market-data keys set, headlines published since the newest news file are asked of the
 * vendor's news endpoint, a GET on the allowlist, at most once every few minutes for a symbol.
 * Nothing here goes anywhere but the page on this machine that asked.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { BarFlag, type FrameSeries, type SymbolColumns, TICKS_PER_MINUTE } from '@tb/engine';
import {
  type AlpacaHttp,
  fetchNews,
  framesPath,
  listNewsDays,
  type NewsRecord,
  readNewsDay,
  readSeriesFile,
} from '@tb/marketdata';

/** The day of one symbol, in the units the archive keeps (1 = $0.0001). */
export interface DaySummary {
  sym: string;
  date: string;
  /** First and last trade of the day, and its extremes; 0 before the first trade. */
  open: number;
  high: number;
  low: number;
  last: number;
  /** Volume-weighted average price of the day's trades. */
  vwap: number;
  /** Shares and trades printed on IEX, which carries a few percent of all US trading. */
  volume: number;
  trades: number;
  /** The last trade of the session before, from the archive; null when it has none. */
  prevClose: number | null;
  prevDate: string | null;
  /** The typical gap between the best bid and the best offer, in basis points of the price. */
  spreadBp: number;
  /** The typical one-minute move of the price, in basis points (one standard deviation). */
  moveBp: number;
  /** Minutes of the session with a price so far, and the minute of the latest one (0 = 09:30). */
  minutes: number;
  lastMinute: number;
}

/** One-minute bars as columns: minute from 09:30, prices, VWAP, shares, trades, mean spread. */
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
  /** ISO 8601, UTC. */
  at: string;
  headline: string;
  summary: string;
  source: string;
  url: string;
  /** The other symbols it is tagged with. */
  also: string[];
}

export interface SymbolDetail {
  summary: DaySummary;
  bars: MinuteColumns;
  news: Headline[];
  /** Where the headlines came from: the archive alone, or the vendor as well for the newest ones. */
  newsFrom: 'archive' | 'archive and vendor';
}

const NEWS_DAYS = 4;
const NEWS_KEEP = 30;
const SUMMARY_CHARS = 420;
const VENDOR_EVERY_MS = 5 * 60_000;

/** The newest day with frames of a source, or null. */
function newestDate(root: string, source: string, before?: string): string | null {
  const dir = join(root, 'frames', source);
  if (!existsSync(dir)) return null;
  const dates = readdirSync(dir)
    .map((f) => /^(\d{4}-\d{2}-\d{2})\.tf1\.gz$/.exec(f)?.[1])
    .filter((d): d is string => d !== undefined && (before === undefined || d < before))
    .sort();
  return dates.at(-1) ?? null;
}

/** One minute's bar, from the frames that had trades (as the vendor's own bars count them). */
function minutesOf(c: SymbolColumns, tick0: number, ticks: number): MinuteColumns {
  const out: MinuteColumns = { m: [], o: [], h: [], l: [], c: [], vwap: [], v: [], n: [], spread: [] };
  let i = 0;
  while (i < ticks) {
    const minute = Math.floor((tick0 + i) / TICKS_PER_MINUTE);
    let o = 0;
    let h = 0;
    let l = 0;
    let cl = 0;
    let v = 0;
    let n = 0;
    let num = 0;
    let gap = 0;
    let gaps = 0;
    let ref = 0;
    for (; i < ticks && Math.floor((tick0 + i) / TICKS_PER_MINUTE) === minute; i++) {
      v += c.v[i]!;
      n += c.n[i]!;
      if (c.r[i]! > 0) ref = c.r[i]!;
      if (c.bid[i]! > 0 && c.ask[i]! > c.bid[i]!) {
        gap += c.ask[i]! - c.bid[i]!;
        gaps++;
      }
      if (c.n[i]! === 0 || (c.flags[i]! & BarFlag.STALE) !== 0) continue;
      if (o === 0) {
        o = c.o[i]!;
        h = c.h[i]!;
        l = c.l[i]!;
      }
      h = Math.max(h, c.h[i]!);
      l = Math.min(l, c.l[i]!);
      cl = c.c[i]!;
      num += c.vwap[i]! * c.v[i]!;
    }
    // A minute without a trade still has a price: the reference the quotes carried.
    if (o === 0 && ref === 0) continue;
    out.m.push(minute);
    out.o.push(o || ref);
    out.h.push(h || ref);
    out.l.push(l || ref);
    out.c.push(cl || ref);
    out.vwap.push(v > 0 ? Math.round(num / v) : cl || ref);
    out.v.push(v);
    out.n.push(n);
    out.spread.push(gaps > 0 ? Math.round(gap / gaps) : 0);
  }
  return out;
}

function summaryOf(
  sym: string,
  date: string,
  bars: MinuteColumns,
  prev: number | null,
  prevDate: string | null,
) {
  const k = bars.m.length;
  let volume = 0;
  let trades = 0;
  let num = 0;
  let high = 0;
  let low = 0;
  let spread = 0;
  let spreads = 0;
  for (let j = 0; j < k; j++) {
    volume += bars.v[j]!;
    trades += bars.n[j]!;
    num += bars.vwap[j]! * bars.v[j]!;
    high = Math.max(high, bars.h[j]!);
    low = low === 0 ? bars.l[j]! : Math.min(low, bars.l[j]!);
    if (bars.spread[j]! > 0) {
      spread += bars.spread[j]! / bars.c[j]!;
      spreads++;
    }
  }
  // The typical one-minute move: the spread of the minute-to-minute changes, in basis points.
  const moves: number[] = [];
  for (let j = 1; j < k; j++) if (bars.c[j - 1]! > 0) moves.push((bars.c[j]! / bars.c[j - 1]! - 1) * 10_000);
  const mean = moves.reduce((a, b) => a + b, 0) / Math.max(1, moves.length);
  const sd = Math.sqrt(moves.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, moves.length - 1));
  return {
    sym,
    date,
    open: bars.o[0] ?? 0,
    high,
    low,
    last: bars.c[k - 1] ?? 0,
    vwap: volume > 0 ? Math.round(num / volume) : (bars.c[k - 1] ?? 0),
    volume,
    trades,
    prevClose: prev,
    prevDate,
    spreadBp: spreads > 0 ? Math.round((spread / spreads) * 100_000) / 10 : 0,
    moveBp: moves.length > 1 ? Math.round(sd * 10) / 10 : 0,
    minutes: k,
    lastMinute: bars.m[k - 1] ?? 0,
  } satisfies DaySummary;
}

function trimmed(text: string): string {
  return text.length <= SUMMARY_CHARS ? text : `${text.slice(0, SUMMARY_CHARS - 1).trimEnd()}…`;
}

function headlineOf(r: NewsRecord, sym: string): Headline {
  return {
    id: r.id,
    at: r.at,
    headline: r.headline,
    summary: trimmed(r.summary),
    source: r.source,
    url: /^https?:\/\//.test(r.url) ? r.url : '',
    also: r.symbols.filter((s) => s !== sym),
  };
}

export class MarketDays {
  private readonly root: string;
  private readonly http: () => AlpacaHttp | null;
  private readonly files = new Map<string, { mtime: number; series: FrameSeries }>();
  private readonly vendor = new Map<string, { at: number; items: NewsRecord[] }>();

  constructor(root: string, http: () => AlpacaHttp | null) {
    this.root = root;
    this.http = http;
  }

  /** A frames file, decoded once for each time the recorder rewrites it. */
  private series(source: string, date: string): FrameSeries | null {
    const path = framesPath(this.root, source, date);
    if (!existsSync(path)) return null;
    const mtime = statSync(path).mtimeMs;
    const hit = this.files.get(path);
    if (hit && hit.mtime === mtime) return hit.series;
    const series = readSeriesFile(path);
    this.files.set(path, { mtime, series });
    return series;
  }

  private bars(series: FrameSeries, sym: string): MinuteColumns | null {
    const j = series.symbols.indexOf(sym);
    return j < 0 ? null : minutesOf(series.cols[j]!, series.tick0, series.ticks);
  }

  /** The last trade of the session before `date`, from the live archive or the consolidated one. */
  private prevClose(sym: string, date: string): { close: number; date: string } | null {
    for (const source of ['live', 'sip']) {
      const d = newestDate(this.root, source, date);
      const s = d ? this.series(source, d) : null;
      const bars = s ? this.bars(s, sym) : null;
      const close = bars?.c.at(-1);
      if (d && close) return { close, date: d };
    }
    return null;
  }

  /** The newest recorded session: its date, or null before anything was recorded. */
  date(): string | null {
    return newestDate(this.root, 'live');
  }

  summaries(): { date: string | null; symbols: DaySummary[] } {
    const date = this.date();
    const series = date ? this.series('live', date) : null;
    if (!date || !series) return { date, symbols: [] };
    return {
      date,
      symbols: series.symbols.map((sym) => {
        const prev = this.prevClose(sym, date);
        return summaryOf(sym, date, this.bars(series, sym)!, prev?.close ?? null, prev?.date ?? null);
      }),
    };
  }

  async detail(sym: string): Promise<SymbolDetail | null> {
    const date = this.date();
    const series = date ? this.series('live', date) : null;
    const bars = series ? this.bars(series, sym) : null;
    if (!date || !bars) return null;
    const prev = this.prevClose(sym, date);
    const { items, vendor } = await this.news(sym);
    return {
      summary: summaryOf(sym, date, bars, prev?.close ?? null, prev?.date ?? null),
      bars,
      news: items.map((r) => headlineOf(r, sym)),
      newsFrom: vendor ? 'archive and vendor' : 'archive',
    };
  }

  /** The newest headlines tagged with a symbol: the archive's last few days, then the vendor's since. */
  private async news(sym: string): Promise<{ items: NewsRecord[]; vendor: boolean }> {
    const byId = new Map<string, NewsRecord>();
    let newest = '';
    for (const d of listNewsDays(this.root).slice(-NEWS_DAYS)) {
      const day = readNewsDay(this.root, d);
      for (const item of day?.items ?? []) {
        if (item.at > newest) newest = item.at;
        if (item.symbols.includes(sym)) byId.set(item.id, item);
      }
    }
    let vendor = false;
    const http = this.http();
    if (http) {
      const now = Date.now();
      let hit = this.vendor.get(sym);
      if (!hit || now - hit.at > VENDOR_EVERY_MS) {
        const start = newest || new Date(now - 3 * 86_400_000).toISOString();
        try {
          const items = await fetchNews(
            http,
            { symbols: [sym], start, end: new Date(now).toISOString(), includeContent: false },
            'backfill',
          );
          hit = { at: now, items };
          this.vendor.set(sym, hit);
        } catch {
          // The archive alone still answers.
        }
      }
      for (const item of hit?.items ?? []) byId.set(item.id, item);
      vendor = hit !== undefined;
    }
    const items = [...byId.values()].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    return { items: items.slice(0, NEWS_KEEP), vendor };
  }
}
