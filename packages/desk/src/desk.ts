/**
 * Run a desk over a day's news.
 *
 * Each reader takes one source, passes it through its transformers (only this stock, word filters, drop
 * repeats), hands what is left to its model, and writes the reading to one of the fund's four signals a
 * fixed number of ticks later. The result is a list of `SignalEvent`s for the engine. Nothing here looks
 * at prices or at an item's hidden truth.
 */
import type { SignalEvent } from '@tb/engine';
import { cleanReading, readAlert, readBayes, readLexicon, readNumbers } from './models.ts';
import { readerText, sameStory, tokens, wordSet } from './text.ts';
import {
  type DeskSpec,
  type LlmChoice,
  MAX_READERS,
  type NewsItem,
  type ReaderSpec,
  type Reading,
  readerCost,
  readerLatency,
} from './types.ts';

/**
 * What became of one item at one reader:
 * `signal` reached the bots; `weak` was read and thrown away (billed); `other` was about another company;
 * `filtered` failed a word filter; `repeat` said what an earlier item said; `unread` had no model answer;
 * `late` would have arrived after the bell.
 */
export type ReadStatus = 'signal' | 'weak' | 'other' | 'filtered' | 'repeat' | 'unread' | 'late';

export interface DeskRead {
  reader: string;
  item: string;
  /** Tick the item was published. */
  tick: number;
  /** Tick the reading reaches the bots. */
  at: number;
  status: ReadStatus;
  score: number;
  conf: number;
  /** What the reading cost, in engine units. */
  cost: number;
  channel: number;
}

export interface DeskRun {
  /** Sorted by tick: ready to be a fund's `signals`. */
  signals: SignalEvent[];
  reads: DeskRead[];
  /** The whole bill, in engine units. */
  bill: number;
  /** Items a language model should have read and did not. */
  unread: number;
}

/** Language-model answers by reader id, then item id. The desk never calls a model itself. */
export type LlmReadings = Readonly<Record<string, Readonly<Record<string, Reading>>>>;

export interface DeskContext {
  /** The stock being traded. */
  symbol: string;
  /** Length of the session in ticks. */
  ticks: number;
  readings?: LlmReadings;
}

interface Screened {
  item: NewsItem;
  status: 'ok' | 'other' | 'filtered' | 'repeat';
  text: string;
}

/** The transformers: everything that happens to a reader's source before its model sees an item. */
function screen(r: ReaderSpec, news: readonly NewsItem[], symbol: string): Screened[] {
  const include = wordSet(r.include);
  const exclude = wordSet(r.exclude);
  const seen: { tick: number; words: string[] }[] = [];
  const out: Screened[] = [];
  for (const item of news) {
    if (item.source !== r.source) continue;
    const text = readerText(r, item);
    if (r.symbolOnly && item.symbol !== symbol) {
      out.push({ item, status: 'other', text });
      continue;
    }
    if (include.size > 0 || exclude.size > 0) {
      const ws = tokens(text);
      if ((include.size > 0 && !ws.some((w) => include.has(w))) || ws.some((w) => exclude.has(w))) {
        out.push({ item, status: 'filtered', text });
        continue;
      }
    }
    if (r.dedupe > 0) {
      const words = tokens(item.headline);
      const dup = seen.some((s) => item.tick - s.tick <= r.dedupe && sameStory(s.words, words));
      seen.push({ tick: item.tick, words });
      if (dup) {
        out.push({ item, status: 'repeat', text });
        continue;
      }
    }
    out.push({ item, status: 'ok', text });
  }
  return out;
}

function inOrder(news: readonly NewsItem[]): NewsItem[] {
  return news
    .map((item, i) => ({ item, i }))
    .sort((a, b) => a.item.tick - b.item.tick || a.i - b.i)
    .map((x) => x.item);
}

export function runDesk(desk: DeskSpec, news: readonly NewsItem[], ctx: DeskContext): DeskRun {
  const sorted = inOrder(news);
  const reads: DeskRead[] = [];
  const timed: { ev: SignalEvent; seq: number }[] = [];
  let bill = 0;
  let unread = 0;
  for (const r of desk.readers.slice(0, MAX_READERS)) {
    const latency = readerLatency(r);
    const price = readerCost(r);
    const channel = Math.max(0, Math.min(3, Math.trunc(r.channel)));
    for (const s of screen(r, sorted, ctx.symbol)) {
      const base = { reader: r.id, item: s.item.id, tick: s.item.tick, at: s.item.tick + latency, channel };
      if (s.status !== 'ok') {
        reads.push({ ...base, status: s.status, score: 0, conf: 0, cost: 0 });
        continue;
      }
      if (base.at >= ctx.ticks) {
        reads.push({ ...base, status: 'late', score: 0, conf: 0, cost: 0 });
        continue;
      }
      let reading: Reading | null;
      if (r.model === 'alert') reading = readAlert();
      else if (r.model === 'lexicon') reading = readLexicon(s.text, r.words);
      else if (r.model === 'numbers') reading = readNumbers(s.text);
      else if (r.model === 'bayes') reading = readBayes(s.text);
      else {
        const got = ctx.readings?.[r.id]?.[s.item.id];
        reading = got ? cleanReading(got) : null;
      }
      if (!reading) {
        unread += 1;
        reads.push({ ...base, status: 'unread', score: 0, conf: 0, cost: 0 });
        continue;
      }
      bill += price;
      const weak = reading.conf < r.minConf || Math.abs(reading.score) < r.minScore;
      reads.push({
        ...base,
        status: weak ? 'weak' : 'signal',
        score: reading.score,
        conf: reading.conf,
        cost: price,
      });
      timed.push({
        ev: weak
          ? { tick: base.at, ch: -1, score: 0, conf: 0, cost: price }
          : { tick: base.at, ch: channel, score: reading.score, conf: reading.conf, cost: price },
        seq: timed.length,
      });
    }
  }
  timed.sort((a, b) => a.ev.tick - b.ev.tick || a.seq - b.seq);
  reads.sort((a, b) => a.tick - b.tick || (a.reader < b.reader ? -1 : a.reader > b.reader ? 1 : 0));
  return { signals: timed.map((x) => x.ev), reads, bill, unread };
}

export interface LlmRequest {
  reader: string;
  llm: LlmChoice;
  items: { id: string; text: string }[];
}

/** What each language-model reader needs read: only the items that survive its transformers. */
export function llmRequests(desk: DeskSpec, news: readonly NewsItem[], ctx: DeskContext): LlmRequest[] {
  const sorted = inOrder(news);
  const out: LlmRequest[] = [];
  for (const r of desk.readers.slice(0, MAX_READERS)) {
    if (r.model !== 'llm' || !r.llm) continue;
    const latency = readerLatency(r);
    const items = screen(r, sorted, ctx.symbol)
      .filter((s) => s.status === 'ok' && s.item.tick + latency < ctx.ticks)
      .map((s) => ({ id: s.item.id, text: s.text }));
    out.push({ reader: r.id, llm: r.llm, items });
  }
  return out;
}
