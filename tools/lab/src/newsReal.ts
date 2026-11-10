/**
 * The news lab on real days: recorded headlines against recorded prices.
 *
 * Practice days promise that news leads the price. Real days do not, so this is the honest check, and
 * on the handful of days recorded so far it cannot say much either way. For every recorded day and
 * every symbol with both frames and headlines, each reader is measured two ways:
 *
 *   - the move after a call: when a reader calls a headline good or bad, how far did the real price
 *     go that way over the next one, five and ten minutes? No trading, no costs;
 *   - trading it: a Scalper that buys good calls, sells bad ones short and gets out later, in a pit
 *     with the cast, against a twin that is told the same calls with every direction decided by a coin.
 *     The twin trades as often and pays the same costs, so the gap between them is what the reader's
 *     directions were worth.
 *
 * Real headlines and prices are vendor data: they are read from data/ and nothing here writes them
 * anywhere. A language-model reader is sent the ticker and the headline, nothing else.
 */
import { existsSync } from 'node:fs';
import { buildMatch, type FormatDef, NEWS_PIT } from '@tb/content';
import {
  CALL_SCORE,
  type DeskSpec,
  type LlmChoice,
  type LlmReadings,
  llmRequests,
  type ModelId,
  type NewsItem,
  type Reading,
  reader,
  runDesk,
} from '@tb/desk';
import { type FrameSeries, Match, results, type SignalEvent, UNITS_PER_DOLLAR } from '@tb/engine';
import { framesPath, listNewsDays, newsInSession, readNewsDay, readSeriesFile } from '@tb/marketdata';
import { act, type Playbook, playbook, s, when } from '@tb/playbook';
import { dataRoot } from './series.ts';
import { hash32, mean, rng32, se, strHash } from './stats.ts';

export interface RealDay {
  date: string;
  symbol: string;
  /** The whole session, this symbol only. */
  series: FrameSeries;
  /** The day's headlines tagged with this symbol, as desk items. They carry no truth. */
  news: NewsItem[];
}

/** Every recorded (day, symbol) that has SIP frames and at least one headline during the session. */
export function loadRealDays(root = dataRoot()): RealDay[] {
  const out: RealDay[] = [];
  for (const date of listNewsDays(root)) {
    const path = framesPath(root, 'sip', date);
    if (!existsSync(path)) continue;
    const news = readNewsDay(root, date);
    if (!news) continue;
    const all = readSeriesFile(path);
    const during = newsInSession(news, all.sessionTicks).filter(
      (n) => n.headline.trim() !== '' && n.tick >= all.tick0 && n.tick < all.tick0 + all.ticks,
    );
    all.symbols.forEach((symbol, col) => {
      const mine = during.filter((n) => n.symbols.includes(symbol));
      if (mine.length === 0) return;
      out.push({
        date,
        symbol,
        series: { ...all, symbols: [symbol], cols: [all.cols[col]!] },
        news: mine.map((n) => ({
          id: n.id,
          tick: n.tick,
          symbol,
          source: 'alpaca',
          kind: 'headline',
          // The ticker comes first so a reader knows which stock a shared headline is being judged for.
          headline: `${symbol}: ${n.headline.trim()}`,
          body: '',
        })),
      });
    });
  }
  return out;
}

const realKey = (d: RealDay) => `${d.date}:${d.symbol}`;

/** One reader on real headlines: this stock only, repeats dropped, readings weaker than `call` thrown away. */
export function realDesk(model: ModelId, llm?: LlmChoice, call = CALL_SCORE): DeskSpec {
  return {
    readers: [reader({ id: 'real', source: 'alpaca', model, llm, dedupe: 80, minScore: call })],
  };
}

/** The headlines a language model must read on these days, with ids unique across days. */
export function realAsks(days: readonly RealDay[], choice: LlmChoice): { id: string; text: string }[] {
  const desk = realDesk('llm', choice);
  return days.flatMap((d) =>
    llmRequests(desk, d.news, { symbol: d.symbol, ticks: d.series.ticks }).flatMap((r) =>
      r.items.map((it) => ({ id: `${realKey(d)}|${it.id}`, text: it.text })),
    ),
  );
}

/** Buys a good call, sells a bad one short, and gets out `hold` ticks after the last call. */
export function headlineScalper(hold: number, call = CALL_SCORE): Playbook {
  const age = s('signal_age', { ch: 0 });
  const signal = s('signal', { ch: 0 });
  return playbook(`headline-scalper-${hold}`, 'Trade the headline', 'scalper', [
    when(age, '<', '4', [
      when(signal, '>', String(call), [act('take', { side: 'buy', size: '100' })]),
      when(signal, '<', String(-call), [act('take', { side: 'sell', size: '100' })]),
    ]),
    when(age, '>', String(hold), [
      when(s('position'), '!=', '0', [act('close', { pct: '100', mode: 'take' })]),
    ]),
  ]);
}

/** One Scalper with $250,000 on the plain pit account, against the News Pit's cast. */
const REAL_PIT: FormatDef = {
  ...NEWS_PIT,
  id: 'real-headlines',
  name: 'Real headlines',
  roster: ['scalper'],
};

/** Ticks after a call at which the move is measured: one, five and ten minutes. */
export const REAL_HORIZONS = [12, 60, 120];
/** Ticks the Scalper holds after a call: the practice-day setting, and five minutes. */
export const REAL_HOLDS = [14, 60];
/** Coin-flip twins per reader and day. */
const TWINS = 3;

export interface MoveStudy {
  /** Ticks after the reading reached the bots. */
  ticks: number;
  calls: number;
  /** Mean move in the called direction, in hundredths of a percent. */
  meanBps: number;
  seBps: number;
  /** Share of calls the price then went the called way. */
  hit: number;
  /** The same mean judged day by day, since calls on one day overlap: mean of daily sums over its error. */
  dayT: number;
}

export interface TradeStats {
  /** Mean profit per trading day in dollars, all symbols together. */
  mean: number;
  se: number;
  t: number;
  /** Trading days that ended with a profit. */
  wins: number;
  worst: number;
}

export interface RealTrading {
  hold: number;
  reader: TradeStats;
  /** The same calls with coin-flip directions, averaged over the twins. */
  twin: TradeStats;
  /** Reader minus twin, day by day. */
  edge: { mean: number; se: number; t: number };
  /** Fills the Scalper took part in, and the desk's bill in dollars, over all days. */
  fills: number;
  bill: number;
}

export interface RealReaderResult {
  id: string;
  /** Headlines the reader's model was given, the calls it made, and those left unread. */
  read: number;
  calls: number;
  unread: number;
  moves: MoveStudy[];
  trading: RealTrading[];
}

export interface RealResult {
  dates: string[];
  symbols: string[];
  /** (day, symbol) pairs with at least one headline in the session. */
  pairs: number;
  headlines: number;
  holds: number[];
  twins: number;
  readers: RealReaderResult[];
}

export interface RealReader {
  id: string;
  desk: DeskSpec;
  /** Language-model answers by ask id (`date:symbol|item`), for a desk that needs them. */
  readings?: Readonly<Record<string, Reading>>;
  /** The score at which a reading counts as a call, when it is not the usual 20. The desk must agree. */
  call?: number;
}

function readingsFor(r: RealReader, d: RealDay): LlmReadings | undefined {
  if (!r.readings) return undefined;
  const byItem: Record<string, Reading> = {};
  for (const n of d.news) {
    const got = r.readings[`${realKey(d)}|${n.id}`];
    if (got) byItem[n.id] = got;
  }
  return { real: byItem };
}

const tradeStats = (daily: readonly number[]): TradeStats => {
  const err = se(daily);
  const m = mean(daily);
  return {
    mean: m,
    se: err,
    t: err > 0 ? m / err : 0,
    wins: daily.filter((x) => x > 0).length,
    worst: Math.min(...daily),
  };
};

/** Measure every reader on the recorded days. Slow: a full session per reader, hold and twin. */
export function runRealDays(
  days: readonly RealDay[],
  readers: readonly RealReader[],
  onReader?: (id: string) => void,
): RealResult {
  const dates = [...new Set(days.map((d) => d.date))].sort();
  const dateIndex = new Map(dates.map((d, i) => [d, i]));
  const out: RealReaderResult[] = [];
  for (const r of readers) {
    onReader?.(r.id);
    const call = r.call ?? CALL_SCORE;
    let read = 0;
    let calls = 0;
    let unread = 0;
    const moves = REAL_HORIZONS.map(() => ({ all: [] as number[], daily: dates.map(() => 0), hits: 0 }));
    const trading = REAL_HOLDS.map(() => ({
      reader: dates.map(() => 0),
      twin: dates.map(() => 0),
      fills: 0,
      bill: 0,
    }));
    for (const d of days) {
      const di = dateIndex.get(d.date)!;
      const readings = readingsFor(r, d);
      const run = runDesk(r.desk, d.news, { symbol: d.symbol, ticks: d.series.ticks, readings });
      unread += run.unread;
      const px = d.series.cols[0]!.r;
      for (const rd of run.reads) {
        if (rd.status === 'signal' || rd.status === 'weak') read += 1;
        if (rd.status !== 'signal' || Math.abs(rd.score) < call) continue;
        calls += 1;
        const at = rd.at - d.series.tick0;
        REAL_HORIZONS.forEach((h, k) => {
          if (at + h >= px.length || px[at]! <= 0) return;
          const bps = (Math.sign(rd.score) * (px[at + h]! - px[at]!) * 10_000) / px[at]!;
          const m = moves[k]!;
          m.all.push(bps);
          m.daily[di] = m.daily[di]! + bps;
          if (bps > 0) m.hits += 1;
        });
      }
      // A reader that read nothing today cannot trade. The empty desk is still played, to show it.
      const quiet = run.signals.length === 0;
      if (quiet && r.desk.readers.length > 0) continue;
      const seed = strHash(realKey(d));
      REAL_HOLDS.forEach((hold, k) => {
        const play = (signals: SignalEvent[] | null): { pnl: number; fills: number; bill: number } => {
          const cfg = buildMatch(
            REAL_PIT,
            d.series,
            d.symbol,
            [{ name: 'Lab', playbooks: [headlineScalper(hold, call)], desk: r.desk, readings }],
            { seed, jitterSeed: seed, news: d.news },
          );
          if (signals) cfg.funds[0]!.signals = signals;
          const res = results(new Match(cfg).run()).find((x) => x.id === 0)!;
          return {
            pnl: res.pnl / UNITS_PER_DOLLAR,
            fills: res.units[0]!.fills,
            bill: res.split.desk / UNITS_PER_DOLLAR,
          };
        };
        const t = trading[k]!;
        const mine = play(null);
        t.reader[di] = t.reader[di]! + mine.pnl;
        t.fills += mine.fills;
        t.bill += mine.bill;
        for (let j = 0; j < TWINS && !quiet; j++) {
          const coin = rng32(hash32(seed, j, 0xc01));
          const flipped = run.signals.map((ev) => (coin() < 0.5 ? { ...ev, score: -ev.score } : ev));
          t.twin[di] = t.twin[di]! + play(flipped).pnl / TWINS;
        }
      });
    }
    out.push({
      id: r.id,
      read,
      calls,
      unread,
      moves: REAL_HORIZONS.map((ticks, k) => {
        const m = moves[k]!;
        const dayErr = se(m.daily);
        return {
          ticks,
          calls: m.all.length,
          meanBps: mean(m.all),
          seBps: se(m.all),
          hit: m.all.length ? m.hits / m.all.length : Number.NaN,
          dayT: dayErr > 0 ? mean(m.daily) / dayErr : 0,
        };
      }),
      trading: REAL_HOLDS.map((hold, k) => {
        const t = trading[k]!;
        const gap = t.reader.map((x, i) => x - t.twin[i]!);
        const err = se(gap);
        return {
          hold,
          reader: tradeStats(t.reader),
          twin: tradeStats(t.twin),
          edge: { mean: mean(gap), se: err, t: err > 0 ? mean(gap) / err : 0 },
          fills: t.fills,
          bill: t.bill,
        };
      }),
    });
  }
  return {
    dates,
    symbols: [...new Set(days.map((d) => d.symbol))].sort(),
    pairs: days.length,
    headlines: days.reduce((a, d) => a + d.news.length, 0),
    holds: REAL_HOLDS,
    twins: TWINS,
    readers: out,
  };
}
