/**
 * Reads a model's reply. It is asked for `{"score": n, "confidence": n}` and
 * nothing else, but models wrap that in code fences, think out loud first, add
 * a sentence after, quote the numbers or answer in fractions. All of those
 * still read; a reply with no score and confidence in it does not.
 */
import type { Reading } from './cache.ts';

interface Raw {
  score: number;
  conf: number;
}

const NUMBER = /^\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*%?\s*$/;
/** A name, then `:`, `=`, "is" or "of", then a whole number or decimal (not the start of something like 1e9). */
const NUMBER_AFTER = String.raw`["']?\s*(?:[:=]|\bis\b|\bof\b)\s*["']?\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))(?!\.?\d|[eE][+-]?\d)`;
const SCORE_IN_PROSE = new RegExp(String.raw`\bscore${NUMBER_AFTER}`, 'gi');
const CONF_IN_PROSE = new RegExp(String.raw`\bconf(?:idence)?${NUMBER_AFTER}`, 'gi');
const END_OF_THINKING = '</think>';

function toNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const m = NUMBER.exec(v);
  return m ? Number(m[1]) : null;
}

/** Every outermost {...} in the text, in order. Braces inside a JSON string do not count. */
function objectsIn(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"' && depth > 0) {
      inString = true;
    } else if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}' && depth > 0) {
      depth--;
      if (depth === 0) out.push(text.slice(start, i + 1));
    }
  }
  return out;
}

/** The score and confidence in a parsed value, looking a few levels into wrappers like {"result": {...}}. */
function fromJson(v: unknown, depth = 0): Raw | null {
  if (typeof v !== 'object' || v === null || depth > 3) return null;
  if (Array.isArray(v)) {
    for (const x of v) {
      const inner = fromJson(x, depth + 1);
      if (inner) return inner;
    }
    return null;
  }
  let score: number | null = null;
  let conf: number | null = null;
  for (const [name, value] of Object.entries(v)) {
    const key = name.trim().toLowerCase();
    if (key === 'score') score = toNumber(value);
    else if (key === 'confidence' || key === 'conf') conf = toNumber(value);
  }
  if (score !== null && conf !== null) return { score, conf };
  for (const value of Object.values(v)) {
    const inner = fromJson(value, depth + 1);
    if (inner) return inner;
  }
  return null;
}

function lastNumber(pattern: RegExp, text: string): number | null {
  let found: number | null = null;
  for (const m of text.matchAll(pattern)) found = Number(m[1]);
  return found;
}

/** "Score: 40, confidence: 70%", single quotes, bare keys, a leading plus: not JSON, still an answer. */
function fromProse(text: string): Raw | null {
  const score = lastNumber(SCORE_IN_PROSE, text);
  const conf = lastNumber(CONF_IN_PROSE, text);
  return score !== null && conf !== null ? { score, conf } : null;
}

function fromObjectText(text: string): Raw | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    // Single quotes, bare names, a trailing comma: not strict JSON, so read it as prose.
    return fromProse(text);
  }
  return fromJson(json);
}

function whole(n: number, min: number, max: number): number {
  const r = Math.min(max, Math.max(min, Math.round(n)));
  return r === 0 ? 0 : r;
}

/**
 * A model that answers 0.6 and 0.85 means the same as one that answers 60 and
 * 85. That reading only holds when both numbers fit the smaller scale, so a
 * score of 0.5 beside a confidence of 60 stays half a point.
 */
function finish(raw: Raw): Reading {
  const small = Math.abs(raw.score) <= 1 && Math.abs(raw.conf) <= 1;
  const fractions = small && !(Number.isInteger(raw.score) && Number.isInteger(raw.conf));
  const scale = fractions ? 100 : 1;
  return { score: whole(raw.score * scale, -100, 100), conf: whole(raw.conf * scale, 0, 100) };
}

/** The reading in `reply`, or null when there is none. Out-of-range numbers are clamped. */
export function parseReading(reply: string): Reading | null {
  // Some models print their reasoning before the answer: only what follows it is the reply.
  const cut = reply.toLowerCase().lastIndexOf(END_OF_THINKING);
  const text = cut >= 0 ? reply.slice(cut + END_OF_THINKING.length) : reply;
  let found: Raw | null = null;
  // The last object with both numbers wins: an answer comes after any working.
  for (const candidate of objectsIn(text)) found = fromObjectText(candidate) ?? found;
  found ??= fromProse(text);
  return found ? finish(found) : null;
}
