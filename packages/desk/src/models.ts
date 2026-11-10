/**
 * The in-house models. Each turns one item's text into a reading: a score from -100 to 100 and a
 * confidence from 0 to 100. All of them are integer arithmetic over words, so a reading is the same in
 * every browser and in Node.
 */
import { clamp, divRound } from '@tb/engine';
import { bayesFeatures, tokens, wordSet } from './text.ts';
import type { Reading } from './types.ts';
import { BAYES, EXP_Q10, EXP_STEPS_PER_NAT } from './weights.ts';

/** Words the word counter treats as good news. It knows nothing about "not" or "fails to". */
export const UP_WORDS = wordSet([
  'win wins won raise raises raised upgrade upgrades upgraded buyback approve approves approved approval',
  'record jump jumps surge surges soar soars strong stronger expand expands lift lifts beat beats tops',
  'grow grows growth bullish boost boosts best award gain gains doubled double signed renewed buyout',
  'moon rocket huge profitable',
]);

/** Words the word counter treats as bad news. */
export const DOWN_WORDS = wordSet([
  'recall recalls recalled cut cuts downgrade downgrades downgraded resign resigns probe lawsuit lawsuits',
  'reject rejects rejected lose loses lost loss losses fall falls slump slumps halt halts halted fire',
  'warn warns weak weaker weakens slash slashes poor bearish lower lowers defect defects fault fraud',
  'strike layoffs penalty fail fails miss misses cancel cancels cancelled crash damage failures setback',
  'worry hurt suspended delayed cautious feared worse finished zero dumping',
]);

/** "Any news": no opinion, full confidence. For a bot that only wants to know that something happened. */
export function readAlert(): Reading {
  return { score: 0, conf: 100 };
}

/** Count good and bad words. The player's own words are added to the house lists. */
export function readLexicon(
  text: string,
  extra?: { up: readonly string[]; down: readonly string[] },
): Reading {
  const up = extra ? wordSet(extra.up) : null;
  const down = extra ? wordSet(extra.down) : null;
  let pos = 0;
  let neg = 0;
  for (const w of tokens(text)) {
    // A player's word overrides the house list, so a word can be moved from one side to the other.
    if (up?.has(w)) pos += 1;
    else if (down?.has(w)) neg += 1;
    else if (UP_WORDS.has(w)) pos += 1;
    else if (DOWN_WORDS.has(w)) neg += 1;
  }
  const n = pos + neg;
  if (n === 0) return { score: 0, conf: 0 };
  return {
    score: divRound((pos - neg) * 100, n + 1),
    conf: clamp(30 * Math.abs(pos - neg) + 10 * n, 0, 100),
  };
}

/** "12.5" -> 12500. Thousandths, without floating point. */
function thousandths(s: string): number {
  const [whole, frac = ''] = s.split('.');
  return Number(whole) * 1_000 + Number(`${frac}000`.slice(0, 3));
}

const PAIR =
  /\$?([0-9]+(?:\.[0-9]+)?) ?(billion|million)? ?(?:vs\.?|versus) ?\$?([0-9]+(?:\.[0-9]+)?) ?(billion|million)? ?(?:expected|estimated|estimate|consensus)/g;
const OUTLOOK =
  /(?:outlook|guidance|forecast) (raised|lifted|increased|cut|lowered|reduced|kept|maintained|unchanged)/;

/**
 * Read a company report: every "X vs. Y expected" is a surprise, and a changed outlook outweighs them all.
 * It finds nothing in ordinary headlines, and says so with a confidence of 0.
 */
export function readNumbers(text: string): Reading {
  const t = text.toLowerCase();
  let surprise = 0;
  let pairs = 0;
  for (const m of t.matchAll(PAIR)) {
    const got = thousandths(m[1]!);
    const want = thousandths(m[3]!);
    if (want <= 0) continue;
    pairs += 1;
    // Each surprise in tenths of a percent, capped so that one wild number cannot decide the reading.
    surprise += clamp(divRound((got - want) * 1_000, want), -100, 100);
  }
  const o = OUTLOOK.exec(t);
  const word = o?.[1] ?? '';
  const guide = /raised|lifted|increased/.test(word) ? 1 : /cut|lowered|reduced/.test(word) ? -1 : 0;
  if (pairs === 0 && !o) return { score: 0, conf: 0 };
  const fromNumbers = pairs > 0 ? clamp(divRound(surprise * 4, pairs * 10), -35, 35) : 0;
  return {
    score: clamp(guide * 65 + fromNumbers, -100, 100),
    conf: o && pairs > 0 ? 90 : o ? 70 : 60,
  };
}

/** e^(x / 1000) in Q10, from the table, for x in thousandths of a nat. */
function expQ10(milli: number): number {
  const half = (EXP_Q10.length - 1) >> 1;
  const i = clamp(divRound(milli * EXP_STEPS_PER_NAT, 1_000), -half, half);
  return EXP_Q10[i + half]!;
}

/**
 * What a word from the house lists is worth to the classifier when training never showed it that word:
 * this many thousandths of a nat against the opposite answer, and half as much against "nothing".
 */
const UNSEEN_WORD = 1_200;

/**
 * The house classifier: naive Bayes over words and word pairs, with three answers (up, down, nothing).
 * The score is the chance of "up" minus the chance of "down"; the confidence is the chance of its best answer.
 * It was trained on wire headlines. A word it never met there counts the way the word counter counts it.
 */
export function readBayes(text: string): Reading {
  let up = BAYES.prior[0];
  let down = BAYES.prior[1];
  let flat = BAYES.prior[2];
  let known = 0;
  for (const f of bayesFeatures(text)) {
    const w = BAYES.feats[f];
    if (w) {
      known += 1;
      up += w[0];
      down += w[1];
      flat += w[2];
    } else if (UP_WORDS.has(f)) {
      known += 1;
      down -= UNSEEN_WORD;
      flat -= UNSEEN_WORD >> 1;
    } else if (DOWN_WORDS.has(f)) {
      known += 1;
      up -= UNSEEN_WORD;
      flat -= UNSEEN_WORD >> 1;
    }
  }
  if (known === 0) return { score: 0, conf: 0 };
  const top = Math.max(up, down, flat);
  const eu = expQ10(up - top);
  const ed = expQ10(down - top);
  const ef = expQ10(flat - top);
  const total = eu + ed + ef;
  return {
    score: divRound((eu - ed) * 100, total),
    conf: divRound(Math.max(eu, ed, ef) * 100, total),
  };
}

/** Tidy whatever a language model returned into a legal reading. */
export function cleanReading(r: { score: number; conf: number }): Reading {
  return {
    score: clamp(Math.trunc(Number.isFinite(r.score) ? r.score : 0), -100, 100),
    conf: clamp(Math.trunc(Number.isFinite(r.conf) ? r.conf : 0), 0, 100),
  };
}
