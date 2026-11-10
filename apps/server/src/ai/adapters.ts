/**
 * The two wire formats the desk speaks: OpenAI-compatible chat completions and
 * Anthropic Messages. Everything here is a pure function of its arguments: what
 * to send for one reading, and what came back. The network is in chat.ts.
 */
import type { ChatShape, Provider } from './providers.ts';

/**
 * Room for the reply. The answer itself is a dozen tokens; the rest is for
 * models that think before they answer, where thinking counts against the cap.
 */
export const MAX_OUTPUT_TOKENS = 1024;
export const ANTHROPIC_VERSION = '2026-10-21';

/** The part of a fetch Response the desk reads. */
export interface ResponseLike {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}

export interface RequestInitLike {
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  /** A provider that redirects could send the key on to another host. */
  redirect: 'error';
  signal: AbortSignal;
}

export type FetchLike = (url: string, init: RequestInitLike) => Promise<ResponseLike>;

export interface ChatRequest {
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

export type ChatReply = { ok: true; text: string } | { ok: false; error: string };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Headers and JSON body of one reading. The key appears in a header and nowhere else. */
export function buildChatRequest(
  provider: Provider,
  model: string,
  key: string,
  system: string,
  user: string,
  shape: ChatShape,
): ChatRequest {
  if (provider.kind === 'anthropic') {
    const body: Record<string, unknown> = {
      model,
      max_tokens: MAX_OUTPUT_TOKENS,
      system,
      messages: [{ role: 'user', content: user }],
    };
    if (shape.effort !== null) body.output_config = { effort: shape.effort };
    return {
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': ANTHROPIC_VERSION,
      },
      body,
    };
  }
  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  };
  if (shape.temperature) body.temperature = 0;
  if (shape.effort !== null) body.reasoning_effort = shape.effort;
  body[shape.tokensField] = MAX_OUTPUT_TOKENS;
  return { headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body };
}

/** The text of a message: a string, or a list of parts of which only the text parts count. */
function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) =>
      isRecord(part) && typeof part.text === 'string' && (part.type === undefined || part.type === 'text')
        ? part.text
        : '',
    )
    .join('');
}

const DECLINED = 'The model declined to read this item.';
const NO_ROOM = 'The model ran out of room before it answered.';

/** The model's text from a 200 reply, or why there is none. `key` is taken out of any error (see scrubKey). */
export function readChatReply(provider: Provider, json: unknown, key = ''): ChatReply {
  if (!isRecord(json)) return { ok: false, error: `${provider.name} sent a reply that could not be read.` };

  if (provider.kind === 'anthropic') {
    if (json.type === 'error') return { ok: false, error: providerError(provider, json, key) };
    // The safety classifiers answer 200 with a refusal; there is no reading in it.
    if (json.stop_reason === 'refusal') return { ok: false, error: DECLINED };
    const blocks = Array.isArray(json.content) ? json.content : [];
    const text = blocks
      .map((b) => (isRecord(b) && b.type === 'text' && typeof b.text === 'string' ? b.text : ''))
      .join('')
      .trim();
    if (text !== '') return { ok: true, text };
    if (json.stop_reason === 'max_tokens') return { ok: false, error: NO_ROOM };
    return { ok: false, error: `${provider.name} sent an empty reply.` };
  }

  const choice = Array.isArray(json.choices) ? json.choices[0] : undefined;
  if (!isRecord(choice)) {
    if (json.error !== undefined) return { ok: false, error: providerError(provider, json, key) };
    return { ok: false, error: `${provider.name} sent an empty reply.` };
  }
  const message = isRecord(choice.message) ? choice.message : {};
  const text = textOf(message.content).trim();
  if (text !== '') return { ok: true, text };
  if (typeof message.refusal === 'string' && message.refusal !== '') return { ok: false, error: DECLINED };
  if (choice.finish_reason === 'length') return { ok: false, error: NO_ROOM };
  if (choice.finish_reason === 'content_filter')
    return { ok: false, error: `${provider.name} would not pass this item through its filter.` };
  return { ok: false, error: `${provider.name} sent an empty reply.` };
}

function providerError(provider: Provider, json: unknown, key: string): string {
  const detail = errorDetail(JSON.stringify(json), key);
  return detail === ''
    ? `${provider.name} answered with an error.`
    : `${provider.name} answered with an error: ${detail}`;
}

const MAX_DETAIL = 300;

/**
 * What a provider said was wrong, out of the error body it sent. Providers
 * agree on little: `{error: {message}}`, `{error: "text"}`, `[{error: {...}}]`,
 * `{message}`, `{detail}`, or no JSON at all. `key` is the key the request
 * carried: it is taken out of the answer (see scrubKey).
 */
export function errorDetail(raw: string, key = ''): string {
  let detail: unknown = raw;
  try {
    let json: unknown = JSON.parse(raw);
    if (Array.isArray(json)) json = json[0];
    if (isRecord(json)) {
      const err = json.error;
      if (typeof err === 'string') detail = err;
      else if (isRecord(err) && err.message !== undefined) detail = err.message;
      else if (json.message !== undefined) detail = json.message;
      else if (json.detail !== undefined) detail = json.detail;
    }
  } catch {
    // Not JSON: the text is all there is.
  }
  const said = (typeof detail === 'string' ? detail : JSON.stringify(detail)).replace(/\s+/g, ' ').trim();
  // The key comes out before the cut, so the cut cannot leave half of one behind.
  const text = scrubKey(said, key);
  // A gateway's HTML error page says nothing a player can use.
  if (text.startsWith('<')) return '';
  return text.length > MAX_DETAIL ? `${text.slice(0, MAX_DETAIL - 1)}…` : text;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const HIDDEN = '[key]';
/** How providers mask a key they echo back: "sk-ab****wxyz", "sk-...wxyz". */
const STARRED = /\S*\*{2,}\S*/g;
const DOTTED = /\S*(?:\.{3}|…)\S*/g;

/**
 * Takes a key out of text that is about to leave the gateway. Providers echo
 * the key they were sent in some errors, whole or masked, so this removes the
 * key itself, anything holding one of its ends, and anything that looks like a
 * masked key.
 */
export function scrubKey(text: string, key: string): string {
  let out = key === '' ? text : text.replaceAll(key, HIDDEN);
  if (key.length >= 16) {
    for (const end of [key.slice(0, 8), key.slice(-8)]) {
      out = out.replace(new RegExp(`\\S*${escapeRegExp(end)}\\S*`, 'g'), HIDDEN);
    }
  }
  out = out.replace(STARRED, HIDDEN);
  if (key.length >= 8) {
    const ends = [key.slice(0, 4), key.slice(-4)];
    out = out.replace(DOTTED, (token) => (ends.some((end) => token.includes(end)) ? HIDDEN : token));
  }
  return out;
}
