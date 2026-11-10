/**
 * Sends one reading to a provider and brings back the model's text. This is the
 * only place the gateway touches the network for a reading, and every request
 * goes through `assertAllowedAiRequest` first.
 *
 * Models differ on the optional fields they take (a reasoning effort, a
 * temperature, the name of the length cap). A model that refuses one gets the
 * request again without it, and the shape that worked is remembered. Separate
 * from that, a request the provider turned away (429) or fumbled (5xx, a
 * dropped connection) is tried once more.
 */
import {
  buildChatRequest,
  type ChatReply,
  errorDetail,
  type FetchLike,
  readChatReply,
  scrubKey,
} from './adapters.ts';
import { assertAllowedAiRequest } from './allowlist.ts';
import type { ChatShape, Effort, Provider, ProviderKind } from './providers.ts';

export interface ChatDeps {
  fetch: FetchLike;
  sleep: (ms: number) => Promise<void>;
  /** How long one request may take, headers and body together. */
  timeoutMs: number;
}

type Outcome =
  | { kind: 'reply'; reply: ChatReply }
  /** `complaint` is the error body in lower case, to look for the field a model refused; `detail` is what to show. */
  | { kind: 'http'; status: number; complaint: string; detail: string; retryAfterMs: number | null }
  | { kind: 'network'; detail: string; timeout: boolean }
  /** The allowlist refused the request, so nothing was sent. */
  | { kind: 'refused' };

const EFFORT_LADDER: readonly Effort[] = ['none', 'minimal', 'low'];
/** A model can refuse one field after another; this many changes of shape, then the error stands. */
const MAX_ADJUSTMENTS = 4;
const RETRY_DELAY_MS = 1_000;
const MAX_RETRY_DELAY_MS = 5_000;
const MAX_REMEMBERED_SHAPES = 500;
const MAX_ERROR_BODY = 4_000;

function shapeKey(shape: ChatShape): string {
  return `${shape.effort}|${shape.temperature}|${shape.tokensField}`;
}

/**
 * The shape to try after a provider refused `shape` with `complaint` (its error
 * body, without the model's name), or null when the complaint is about
 * something a change of shape cannot fix.
 */
export function adjustShape(kind: ProviderKind, shape: ChatShape, complaint: string): ChatShape | null {
  const m = complaint.toLowerCase();
  if (kind === 'openai') {
    if (shape.temperature && m.includes('temperature')) return { ...shape, temperature: false };
    if (m.includes(shape.tokensField))
      return {
        ...shape,
        tokensField: shape.tokensField === 'max_tokens' ? 'max_completion_tokens' : 'max_tokens',
      };
  }
  const aboutEffort = kind === 'openai' ? /reasoning|effort|thinking/ : /output_config|effort/;
  if (shape.effort !== null && aboutEffort.test(m)) {
    // "Supported values are: 'minimal', 'low', ...": take the lowest one it names, or send none.
    const higher = EFFORT_LADDER.slice(EFFORT_LADDER.indexOf(shape.effort) + 1);
    const named = higher.find((level) => new RegExp(`\\b${level}\\b`).test(m));
    return { ...shape, effort: named ?? null };
  }
  return null;
}

/**
 * A bad key is a 401 at most providers. Google and xAI answer 400 and say it is
 * the API key; that counts too, so a bad key reads the same wherever it was sent.
 */
function keyRefused(status: number, complaint: string): boolean {
  return status === 401 || (status === 400 && /\bapi[ _-]?key\b/.test(complaint));
}

function retryAfterMs(header: string | null): number | null {
  if (header === null || header.trim() === '') return null;
  const seconds = Number(header);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return Math.min(MAX_RETRY_DELAY_MS, Math.round(seconds * 1_000));
}

function networkDetail(err: unknown): string {
  if (!(err instanceof Error)) return 'no connection';
  const cause: unknown = err.cause;
  if (typeof cause === 'object' && cause !== null) {
    const { code, message } = cause as { code?: unknown; message?: unknown };
    if (typeof code === 'string' && code !== '') return code;
    if (typeof message === 'string' && message !== '') return message;
  }
  return err.message === '' ? err.name : err.message;
}

export class ChatClient {
  private readonly fetch: FetchLike;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly timeoutMs: number;
  /** The shape each model last accepted, so only its first reading pays for finding it. */
  private readonly shapes = new Map<string, ChatShape>();

  constructor(deps: ChatDeps) {
    this.fetch = deps.fetch;
    this.sleep = deps.sleep;
    this.timeoutMs = deps.timeoutMs;
  }

  /** One reading: the model's reply text, or one plain sentence on why there is none. Never throws. */
  async chat(
    provider: Provider,
    model: string,
    key: string,
    system: string,
    user: string,
  ): Promise<ChatReply> {
    const memo = `${provider.id}:${model}`;
    let shape = this.shapes.get(memo) ?? provider.shape;
    const tried = new Set([shapeKey(shape)]);
    let retried = false;
    for (;;) {
      const out = await this.send(provider, model, key, system, user, shape);
      if (out.kind === 'reply') {
        this.remember(memo, shape);
        return out.reply;
      }
      if (
        out.kind === 'http' &&
        (out.status === 400 || out.status === 422) &&
        !keyRefused(out.status, out.complaint) &&
        tried.size <= MAX_ADJUSTMENTS
      ) {
        const complaint = out.complaint.replaceAll(model.toLowerCase(), '');
        const next = adjustShape(provider.kind, shape, complaint);
        if (next && !tried.has(shapeKey(next))) {
          tried.add(shapeKey(next));
          shape = next;
          continue;
        }
      }
      const worthRetrying =
        out.kind === 'http'
          ? out.status === 429 || out.status >= 500
          : out.kind === 'network' && !out.timeout;
      if (worthRetrying && !retried) {
        retried = true;
        await this.sleep((out.kind === 'http' ? out.retryAfterMs : null) ?? RETRY_DELAY_MS);
        continue;
      }
      return { ok: false, error: this.describe(provider, out) };
    }
  }

  private async send(
    provider: Provider,
    model: string,
    key: string,
    system: string,
    user: string,
    shape: ChatShape,
  ): Promise<Outcome> {
    let url: URL;
    try {
      url = assertAllowedAiRequest('POST', `${provider.origin}${provider.chatPath}`);
    } catch {
      return { kind: 'refused' };
    }
    try {
      const { headers, body } = buildChatRequest(provider, model, key, system, user, shape);
      const res = await this.fetch(url.href, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const raw = await res.text();
      if (!res.ok) {
        const body = raw.slice(0, MAX_ERROR_BODY);
        return {
          kind: 'http',
          status: res.status,
          complaint: scrubKey(body, key).toLowerCase(),
          detail: errorDetail(body, key),
          retryAfterMs: retryAfterMs(res.headers.get('retry-after')),
        };
      }
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        return {
          kind: 'reply',
          reply: { ok: false, error: `${provider.name} sent a reply that could not be read.` },
        };
      }
      return { kind: 'reply', reply: readChatReply(provider, json, key) };
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      const timeout = name === 'TimeoutError' || name === 'AbortError';
      return { kind: 'network', detail: scrubKey(networkDetail(err), key).slice(0, 120), timeout };
    }
  }

  private describe(provider: Provider, out: Exclude<Outcome, { kind: 'reply' }>): string {
    const name = provider.name;
    if (out.kind === 'refused') return `${name} is not a host this server may call.`;
    if (out.kind === 'network') {
      if (out.timeout) return `${name} took longer than ${Math.round(this.timeoutMs / 1_000)} seconds.`;
      return `Could not reach ${name} (${out.detail}).`;
    }
    // What a provider says about a bad key is about the key, so none of it is passed on.
    if (keyRefused(out.status, out.complaint)) return `${name} did not accept the key.`;
    const what =
      out.status === 429
        ? 'is turning requests away for now'
        : out.status >= 500
          ? 'had a problem on its side'
          : 'refused the request';
    return out.detail === ''
      ? `${name} ${what} (HTTP ${out.status}).`
      : `${name} ${what} (HTTP ${out.status}): ${out.detail}`;
  }

  private remember(memo: string, shape: ChatShape): void {
    if (this.shapes.size >= MAX_REMEMBERED_SHAPES && !this.shapes.has(memo)) this.shapes.clear();
    this.shapes.set(memo, shape);
  }
}
