/**
 * The Alpaca REST client: GET-only behind the allowlist, one shared token bucket
 * (190 requests/min, priority live > finalize > backfill), HTTP 429 handling via
 * X-RateLimit-Reset, and retries with jittered backoff on 5xx and network errors.
 */
import { type Clock, systemClock } from '../clock.ts';
import { assertAllowedRequest, DATA_ORIGIN, TRADING_ORIGIN } from './allowlist.ts';

export type Priority = 'live' | 'finalize' | 'backfill';
export const PRIORITIES: readonly Priority[] = ['live', 'finalize', 'backfill'];

export interface TokenBucketOptions {
  /** Sustained rate (default 190/min, under Alpaca's 200/min free-plan limit). */
  ratePerMin?: number;
  /**
   * Burst size (default 10). Any 60 s window then sees at most capacity + rate
   * requests (10 + 190 = 200), so the bucket never trips the server's limit.
   */
  capacity?: number;
  clock?: Clock;
}

/** A token bucket whose waiters are served strictly by priority class, FIFO within a class. */
export class TokenBucket {
  private readonly perMs: number;
  private readonly capacity: number;
  private readonly clock: Clock;
  private tokens: number;
  private last: number;
  private blockedUntil = 0;
  private armed = false;
  private readonly queues: Record<Priority, Array<() => void>> = { live: [], finalize: [], backfill: [] };

  constructor(opts: TokenBucketOptions = {}) {
    this.perMs = (opts.ratePerMin ?? 190) / 60_000;
    this.capacity = opts.capacity ?? 10;
    this.clock = opts.clock ?? systemClock;
    this.tokens = this.capacity;
    this.last = this.clock.now();
  }

  /** Resolves when the caller may send one request. */
  acquire(priority: Priority = 'backfill'): Promise<void> {
    return new Promise((resolve) => {
      this.queues[priority].push(resolve);
      this.pump();
    });
  }

  /** Stop granting tokens until `epochMs` (the server said we are rate limited). */
  blockUntil(epochMs: number): void {
    this.refill();
    this.blockedUntil = Math.max(this.blockedUntil, epochMs);
    this.tokens = 0;
  }

  get pending(): number {
    return this.queues.live.length + this.queues.finalize.length + this.queues.backfill.length;
  }

  /** Tokens available right now (fractional). */
  get available(): number {
    this.refill();
    return this.tokens;
  }

  private refill(): void {
    const now = this.clock.now();
    if (now > this.last) {
      this.tokens = Math.min(this.capacity, this.tokens + (now - this.last) * this.perMs);
      this.last = now;
    }
  }

  private next(): (() => void) | undefined {
    for (const p of PRIORITIES) {
      const q = this.queues[p];
      if (q.length > 0) return q.shift();
    }
    return undefined;
  }

  private pump(): void {
    this.refill();
    const now = this.clock.now();
    while (now >= this.blockedUntil && this.tokens >= 1 && this.pending > 0) {
      this.tokens -= 1;
      this.next()!();
    }
    if (this.pending === 0 || this.armed) return;
    const wait =
      now < this.blockedUntil ? this.blockedUntil - now : Math.ceil((1 - this.tokens) / this.perMs);
    this.armed = true;
    void this.clock.sleep(Math.max(1, wait)).then(() => {
      this.armed = false;
      this.pump();
    });
  }
}

/** The subset of the fetch Response this client uses (so tests can fake it). */
export interface ResponseLike {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export interface RequestInitLike {
  method: 'GET';
  headers: Record<string, string>;
  redirect: 'error';
  signal?: AbortSignal;
}

export type FetchLike = (url: string, init: RequestInitLike) => Promise<ResponseLike>;

export class AlpacaHttpError extends Error {
  override name = 'AlpacaHttpError';
  readonly status: number;
  readonly path: string;

  constructor(status: number, path: string, detail: string) {
    super(`Alpaca ${status || 'network'} on ${path}: ${detail}`);
    this.status = status;
    this.path = path;
  }
}

export interface AlpacaHttpOptions {
  keyId: string;
  secretKey: string;
  /** Base URLs (default the allowlisted hosts). Requests elsewhere are refused anyway. */
  dataUrl?: string;
  tradingUrl?: string;
  fetch?: FetchLike;
  clock?: Clock;
  bucket?: TokenBucket;
  random?: () => number;
  /** Retries on 5xx / network errors (default 5). */
  maxRetries?: number;
  retryBaseMs?: number;
  retryMaxMs?: number;
  /** Consecutive 429s tolerated per request (default 8). */
  max429?: number;
  /** Per-attempt timeout (default 60 s). */
  timeoutMs?: number;
}

export interface GetOptions {
  priority?: Priority;
  signal?: AbortSignal;
}

export type Query = Record<string, string | number | boolean | null | undefined>;

export interface HttpStats {
  requests: number;
  retries: number;
  rateLimited: number;
}

export class AlpacaHttp {
  readonly bucket: TokenBucket;
  readonly stats: HttpStats = { requests: 0, retries: 0, rateLimited: 0 };
  private readonly headers: Record<string, string>;
  private readonly dataBase: string;
  private readonly tradingBase: string;
  private readonly fetchImpl: FetchLike;
  private readonly clock: Clock;
  private readonly random: () => number;
  private readonly maxRetries: number;
  private readonly retryBaseMs: number;
  private readonly retryMaxMs: number;
  private readonly max429: number;
  private readonly timeoutMs: number;

  constructor(opts: AlpacaHttpOptions) {
    if (!opts.keyId || !opts.secretKey)
      throw new Error('Alpaca keys are missing (ALPACA_KEY_ID / ALPACA_SECRET_KEY)');
    this.headers = {
      'APCA-API-KEY-ID': opts.keyId,
      'APCA-API-SECRET-KEY': opts.secretKey,
      Accept: 'application/json',
    };
    this.dataBase = opts.dataUrl ?? DATA_ORIGIN;
    this.tradingBase = opts.tradingUrl ?? TRADING_ORIGIN;
    this.fetchImpl = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.clock = opts.clock ?? systemClock;
    this.bucket = opts.bucket ?? new TokenBucket({ clock: this.clock });
    this.random = opts.random ?? Math.random;
    this.maxRetries = opts.maxRetries ?? 5;
    this.retryBaseMs = opts.retryBaseMs ?? 1_000;
    this.retryMaxMs = opts.retryMaxMs ?? 30_000;
    this.max429 = opts.max429 ?? 8;
    this.timeoutMs = opts.timeoutMs ?? 60_000;
  }

  /** URL on the market-data host (not yet checked; `get` checks). */
  dataUrl(path: string, query: Query = {}): URL {
    return withQuery(new URL(path, this.dataBase), query);
  }

  tradingUrl(path: string, query: Query = {}): URL {
    return withQuery(new URL(path, this.tradingBase), query);
  }

  data<T>(path: string, query: Query = {}, opts: GetOptions = {}): Promise<T> {
    return this.get<T>(this.dataUrl(path, query), opts);
  }

  trading<T>(path: '/v2/clock' | '/v2/calendar', query: Query = {}, opts: GetOptions = {}): Promise<T> {
    return this.get<T>(this.tradingUrl(path, query), opts);
  }

  /** GET a JSON document. Refuses anything off the allowlist before touching the network. */
  async get<T>(input: string | URL, opts: GetOptions = {}): Promise<T> {
    const url = assertAllowedRequest('GET', input);
    const label = url.pathname;
    const priority = opts.priority ?? 'backfill';
    let attempt = 0;
    let limited = 0;
    for (;;) {
      await this.bucket.acquire(priority);
      opts.signal?.throwIfAborted();
      this.stats.requests++;
      let res: ResponseLike;
      try {
        const timeout = AbortSignal.timeout(this.timeoutMs);
        res = await this.fetchImpl(url.href, {
          method: 'GET',
          headers: this.headers,
          redirect: 'error',
          signal: opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout,
        });
      } catch (err) {
        opts.signal?.throwIfAborted();
        if (attempt >= this.maxRetries) throw new AlpacaHttpError(0, label, errorText(err));
        attempt++;
        this.stats.retries++;
        await this.clock.sleep(this.backoff(attempt));
        continue;
      }
      if (res.status === 429) {
        this.stats.rateLimited++;
        if (++limited > this.max429) throw new AlpacaHttpError(429, label, 'rate limited too many times');
        await drain(res);
        this.bucket.blockUntil(resetAt(res.headers.get('x-ratelimit-reset'), this.clock.now()));
        continue;
      }
      if (res.status >= 500) {
        const body = await safeText(res);
        if (attempt >= this.maxRetries) throw new AlpacaHttpError(res.status, label, body);
        attempt++;
        this.stats.retries++;
        await this.clock.sleep(this.backoff(attempt));
        continue;
      }
      if (!res.ok) throw new AlpacaHttpError(res.status, label, await safeText(res));
      return (await res.json()) as T;
    }
  }

  /** Jittered exponential backoff for retry `attempt` (1-based). */
  private backoff(attempt: number): number {
    const cap = Math.min(this.retryMaxMs, this.retryBaseMs * 2 ** (attempt - 1));
    return Math.round(cap / 2 + (this.random() * cap) / 2);
  }
}

function withQuery(url: URL, query: Query): URL {
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  return url;
}

/**
 * When to retry after a 429: X-RateLimit-Reset is epoch seconds. Missing or
 * unparseable headers wait 30 s; a reset in the past (clock skew) waits 1 s.
 */
export function resetAt(header: string | null, nowMs: number): number {
  const sec = header === null ? Number.NaN : Number(header);
  if (!Number.isFinite(sec) || sec <= 0) return nowMs + 30_000;
  const ms = sec * 1_000 + 250;
  return Math.min(nowMs + 120_000, Math.max(nowMs + 1_000, ms));
}

async function drain(res: ResponseLike): Promise<void> {
  try {
    await res.text();
  } catch {
    // ignore: the body of a 429 is not needed
  }
}

async function safeText(res: ResponseLike): Promise<string> {
  try {
    const t = (await res.text()).replace(/\s+/g, ' ').trim();
    return t.length > 300 ? `${t.slice(0, 300)}...` : t;
  } catch {
    return '(no body)';
  }
}

function errorText(err: unknown): string {
  if (err instanceof Error) {
    const cause = (err as Error & { cause?: unknown }).cause;
    return cause instanceof Error ? `${err.message} (${cause.message})` : err.message;
  }
  return String(err);
}

export interface Page<T> {
  items: T[];
  /** Token used to fetch this page (null for the first page). */
  token: string | null;
  /** Token for the next page; null on the last page. */
  next: string | null;
  /** 0-based page number within this pagination run. */
  page: number;
}

/**
 * Follow `next_page_token` until it runs out. `fetchPage(token)` performs one
 * request; start from `startToken` to resume an interrupted pagination.
 */
export async function* paginate<T>(
  fetchPage: (token: string | null) => Promise<{ items: T[]; next: string | null }>,
  startToken: string | null = null,
): AsyncGenerator<Page<T>> {
  let token = startToken;
  for (let page = 0; ; page++) {
    const { items, next } = await fetchPage(token);
    yield { items, token, next, page };
    if (!next) return;
    if (next === token) throw new Error('pagination did not advance (same next_page_token)');
    token = next;
  }
}
