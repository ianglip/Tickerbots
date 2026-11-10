/** Text handling shared by every model: one tokenizer, so a filter and a model agree on what a word is. */
import type { NewsItem, ReaderSpec } from './types.ts';

const TOKEN = /[a-z]+(?:'[a-z]+)?|[0-9]+(?:\.[0-9]+)?|!{2,}/g;

/** Lowercase words and numbers in reading order. A run of exclamation marks counts as the word "!!". */
export function tokens(text: string): string[] {
  const out: string[] = [];
  for (const m of text.toLowerCase().matchAll(TOKEN)) {
    const w = m[0];
    out.push(w.startsWith('!') ? '!!' : w.replace("'s", '').replace("'", ''));
  }
  return out;
}

/** The text a reader looks at. */
export function readerText(r: ReaderSpec, item: NewsItem): string {
  const full = r.part === 'full' || r.model === 'numbers';
  return full && item.body ? `${item.headline}\n${item.body}` : item.headline;
}

/** A player's word list as a set of tokens (a phrase counts as each of its words). */
export function wordSet(list: readonly string[]): Set<string> {
  const set = new Set<string>();
  for (const entry of list) for (const t of tokens(entry)) set.add(t);
  return set;
}

/**
 * True when two headlines say the same thing: they share at least 70% of their distinct words.
 * This is what the "drop repeats" transformer uses.
 */
export function sameStory(a: readonly string[], b: readonly string[]): boolean {
  const sa = new Set(a);
  const sb = new Set(b);
  if (sa.size === 0 || sb.size === 0) return false;
  let inter = 0;
  for (const w of sa) if (sb.has(w)) inter += 1;
  const union = sa.size + sb.size - inter;
  return inter * 10 >= union * 7;
}

/** FNV-1a over UTF-16 code units, as 8 hex digits. Used for cache keys and item ids. */
export function textHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** Words that carry no news. "not", "no" and "without" are deliberately absent: they turn a headline round. */
const FILLER = new Set(
  'a an the of on in at to for with as by from and its is are be will after over amid about says said'.split(
    ' ',
  ),
);

/**
 * The house classifier's features: every word and every pair of neighbouring words, with filler words
 * dropped first and numbers written as "#".
 */
export function bayesFeatures(text: string): string[] {
  const ws = tokens(text)
    .filter((w) => !FILLER.has(w))
    .map((w) => (/^[0-9]/.test(w) ? '#' : w));
  const out: string[] = [];
  for (let i = 0; i < ws.length; i++) {
    out.push(ws[i]!);
    if (i + 1 < ws.length) out.push(`${ws[i]} ${ws[i + 1]}`);
  }
  return out;
}
