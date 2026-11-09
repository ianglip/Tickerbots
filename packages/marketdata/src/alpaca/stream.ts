/**
 * Alpaca market-data stream client (v2 JSON protocol) on Node 22's global
 * WebSocket: wss://stream.data.alpaca.markets/v2/iex, or the 24/7 test stream
 * /v2/test (symbol FAKEPACA).
 *
 *   connect -> [{"T":"success","msg":"connected"}]
 *   send {"action":"auth","key","secret"} -> [{"T":"success","msg":"authenticated"}]
 *   send {"action":"subscribe","trades","quotes"} -> [{"T":"subscription",...}]   (live)
 *   send {"action":"subscribe","statuses","lulds"}  best effort: 409/410 just turn them off
 *
 * If no message arrives for `silenceMs` (30 s), or the socket closes, it
 * reconnects with exponential backoff + jitter and, once live again, reports
 * `onGap(fromMs, toMs)` so the caller can backfill the hole over REST. Alpaca
 * allows ONE stream connection per account; pass a `lock` (PidLock on
 * data/.stream.lock) so a second process refuses to connect.
 */
import { systemClock, type Timers } from '../clock.ts';
import { assertAllowedStreamUrl } from './allowlist.ts';
import type { StreamLuld, StreamMessage, StreamQuote, StreamStatus, StreamTrade } from './types.ts';

export type StreamState =
  | 'idle'
  | 'connecting'
  | 'authenticating'
  | 'subscribing'
  | 'live'
  | 'backoff'
  | 'stopped'
  | 'failed';

/** The part of the WHATWG WebSocket the client uses (Node's global WebSocket, or a fake). */
export interface WebSocketLike {
  binaryType: string;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type SocketFactory = (url: string) => WebSocketLike;

export const defaultSocketFactory: SocketFactory = (url) => new WebSocket(url) as unknown as WebSocketLike;

/** Stream error codes (Alpaca docs, "Streaming market data"). */
export const STREAM_ERRORS: Readonly<Record<number, string>> = {
  400: 'invalid syntax',
  401: 'not authenticated',
  402: 'auth failed',
  403: 'already authenticated',
  404: 'auth timeout',
  405: 'symbol limit exceeded',
  406: 'connection limit exceeded',
  407: 'slow client',
  409: 'insufficient subscription',
  410: 'invalid subscribe action for this feed',
  500: 'internal error',
};

export class StreamError extends Error {
  override name = 'StreamError';
  readonly code: number | null;
  readonly fatal: boolean;

  constructor(code: number | null, message: string, fatal: boolean) {
    super(code === null ? message : `stream error ${code}: ${message}`);
    this.code = code;
    this.fatal = fatal;
  }
}

export interface StreamSubscription {
  trades: string[];
  quotes: string[];
  /** Best effort: dropped if the feed or plan does not offer them. */
  statuses?: string[];
  lulds?: string[];
}

export interface StreamHandlers {
  onTrade?: (m: StreamTrade, recvMs: number) => void;
  onQuote?: (m: StreamQuote, recvMs: number) => void;
  onStatus?: (m: StreamStatus, recvMs: number) => void;
  onLuld?: (m: StreamLuld, recvMs: number) => void;
  /** Corrections ('c'), cancel/errors ('x'), bars and anything else. */
  onOther?: (m: StreamMessage, recvMs: number) => void;
  /** Every message (data and control) before dispatch, e.g. for raw recording. */
  onRaw?: (m: StreamMessage, recvMs: number) => void;
  /** Data may be missing between these epoch-ms instants (reported once live again). */
  onGap?: (fromMs: number, toMs: number) => void;
  onState?: (state: StreamState, detail: string) => void;
  onError?: (err: StreamError) => void;
}

export interface StreamLock {
  acquire(): void;
  release(): void;
}

export interface AlpacaStreamOptions extends StreamHandlers {
  url: string;
  key: string;
  secret: string;
  subscription: StreamSubscription;
  socket?: SocketFactory;
  timers?: Timers;
  random?: () => number;
  /** Reconnect after this long without any message (default 30 s). */
  silenceMs?: number;
  /** Watchdog period (default 1 s). */
  watchdogMs?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  lock?: StreamLock | null;
}

export interface StreamStats {
  connects: number;
  reconnects: number;
  messages: number;
  gaps: number;
  errors: number;
}

export class AlpacaStream {
  state: StreamState = 'idle';
  readonly stats: StreamStats = { connects: 0, reconnects: 0, messages: 0, gaps: 0, errors: 0 };
  /** Whether statuses/lulds are flowing ('unsupported' after a 405/409/410 on them). */
  optional: 'none' | 'pending' | 'ok' | 'unsupported';

  private readonly o: AlpacaStreamOptions;
  private readonly timers: Timers;
  private readonly socketFactory: SocketFactory;
  private readonly random: () => number;
  private readonly silenceMs: number;
  private readonly watchdogMs: number;
  private readonly baseMs: number;
  private readonly maxMs: number;
  private ws: WebSocketLike | null = null;
  private attempt = 0;
  private lastMsgAt = 0;
  private everLive = false;
  private gapFrom: number | null = null;
  private pendingSub: 'core' | 'optional' | null = null;
  private watchdog: unknown = null;
  private retry: unknown = null;
  private decoder: InstanceType<typeof TextDecoder> | null = null;

  constructor(opts: AlpacaStreamOptions) {
    assertAllowedStreamUrl(opts.url);
    this.o = opts;
    this.timers = opts.timers ?? systemClock;
    this.socketFactory = opts.socket ?? defaultSocketFactory;
    this.random = opts.random ?? Math.random;
    this.silenceMs = opts.silenceMs ?? 30_000;
    this.watchdogMs = opts.watchdogMs ?? 1_000;
    this.baseMs = opts.backoffBaseMs ?? 1_000;
    this.maxMs = opts.backoffMaxMs ?? 60_000;
    const s = opts.subscription;
    this.optional = (s.statuses?.length ?? 0) + (s.lulds?.length ?? 0) > 0 ? 'pending' : 'none';
  }

  /** Take the lock (throws if another process streams) and connect. */
  start(): void {
    if (this.state !== 'idle' && this.state !== 'stopped') throw new Error(`stream already ${this.state}`);
    this.o.lock?.acquire();
    this.attempt = 0;
    this.connect();
    this.armWatchdog();
  }

  /** Close the connection for good and release the lock. */
  stop(): void {
    if (this.state === 'stopped') return;
    this.clearTimers();
    this.dropSocket(1000, 'client stop');
    this.setState('stopped', 'stopped by client');
    this.o.lock?.release();
  }

  /** Reconnect delay for the n-th consecutive attempt: exponential, capped, equal jitter. */
  backoffDelay(attempt: number): number {
    const cap = Math.min(this.maxMs, this.baseMs * 2 ** attempt);
    return Math.round(cap / 2 + (this.random() * cap) / 2);
  }

  private setState(state: StreamState, detail: string): void {
    this.state = state;
    this.o.onState?.(state, detail);
  }

  private connect(): void {
    this.retry = null;
    this.stats.connects++;
    this.setState('connecting', this.o.url);
    this.lastMsgAt = this.timers.now();
    let ws: WebSocketLike;
    try {
      ws = this.socketFactory(this.o.url);
    } catch (err) {
      this.report(new StreamError(null, `connect failed: ${(err as Error).message}`, false));
      this.lost('connect failed');
      return;
    }
    this.ws = ws;
    try {
      ws.binaryType = 'arraybuffer';
    } catch {
      // not settable on every implementation
    }
    ws.onmessage = (ev) => {
      if (this.ws === ws) this.onData(ev.data);
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.lost(`socket closed (${ev.code ?? '?'}${ev.reason ? ` ${ev.reason}` : ''})`);
    };
    ws.onerror = () => {
      // a close event follows; the reconnect happens there
    };
  }

  private armWatchdog(): void {
    this.watchdog = this.timers.setTimeout(() => {
      this.watchdog = null;
      if (this.state === 'stopped' || this.state === 'failed') return;
      if (this.ws && this.timers.now() - this.lastMsgAt > this.silenceMs) {
        this.dropSocket(4000, 'silence');
        this.lost(`no message for ${Math.round((this.timers.now() - this.lastMsgAt) / 1000)} s`);
      }
      this.armWatchdog();
    }, this.watchdogMs);
  }

  private clearTimers(): void {
    if (this.watchdog !== null) this.timers.clearTimeout(this.watchdog);
    if (this.retry !== null) this.timers.clearTimeout(this.retry);
    this.watchdog = null;
    this.retry = null;
  }

  private dropSocket(code: number, reason: string): void {
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    ws.onmessage = null;
    ws.onclose = null;
    ws.onerror = null;
    try {
      ws.close(code, reason);
    } catch {
      // already closing
    }
  }

  /** The connection is gone: schedule a reconnect and remember where the gap started. */
  private lost(reason: string): void {
    if (this.state === 'stopped' || this.state === 'failed' || this.state === 'backoff') return;
    if (this.everLive && this.gapFrom === null) this.gapFrom = this.lastMsgAt;
    this.pendingSub = null;
    const delay = this.backoffDelay(this.attempt++);
    this.stats.reconnects++;
    this.setState('backoff', `${reason}; reconnecting in ${delay} ms`);
    this.retry = this.timers.setTimeout(() => this.connect(), delay);
  }

  private send(msg: object): void {
    try {
      this.ws?.send(JSON.stringify(msg));
    } catch (err) {
      this.report(new StreamError(null, `send failed: ${(err as Error).message}`, false));
    }
  }

  private onData(data: unknown): void {
    const now = this.timers.now();
    this.lastMsgAt = now;
    let text: string;
    if (typeof data === 'string') text = data;
    else if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
      this.decoder ??= new TextDecoder();
      text = this.decoder.decode(data as ArrayBuffer);
    } else return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      this.report(new StreamError(null, 'unparseable message', false));
      return;
    }
    const msgs = (Array.isArray(parsed) ? parsed : [parsed]) as StreamMessage[];
    for (const m of msgs) {
      if (!m || typeof m !== 'object') continue;
      if (this.state === 'stopped' || this.state === 'failed') return;
      this.stats.messages++;
      this.o.onRaw?.(m, now);
      this.dispatch(m, now);
    }
  }

  private dispatch(m: StreamMessage, now: number): void {
    switch (m.T) {
      case 't':
        this.o.onTrade?.(m as unknown as StreamTrade, now);
        return;
      case 'q':
        this.o.onQuote?.(m as unknown as StreamQuote, now);
        return;
      case 's':
        this.o.onStatus?.(m as unknown as StreamStatus, now);
        return;
      case 'l':
        this.o.onLuld?.(m as unknown as StreamLuld, now);
        return;
      case 'success':
        if (m.msg === 'connected') {
          this.setState('authenticating', 'connected');
          this.send({ action: 'auth', key: this.o.key, secret: this.o.secret });
        } else if (m.msg === 'authenticated') {
          const s = this.o.subscription;
          this.setState('subscribing', 'authenticated');
          this.pendingSub = 'core';
          this.send({ action: 'subscribe', trades: s.trades, quotes: s.quotes });
        }
        return;
      case 'subscription':
        this.onSubscription(m, now);
        return;
      case 'error':
        this.onStreamError(typeof m.code === 'number' ? m.code : 0, typeof m.msg === 'string' ? m.msg : '');
        return;
      default:
        this.o.onOther?.(m, now);
    }
  }

  private onSubscription(m: StreamMessage, now: number): void {
    if (this.pendingSub === 'core') {
      this.pendingSub = null;
      this.attempt = 0;
      this.everLive = true;
      this.setState('live', 'subscribed');
      if (this.gapFrom !== null) {
        const from = this.gapFrom;
        this.gapFrom = null;
        this.stats.gaps++;
        this.o.onGap?.(from, now);
      }
      if (this.optional === 'pending' || this.optional === 'ok') {
        const s = this.o.subscription;
        this.pendingSub = 'optional';
        this.send({ action: 'subscribe', statuses: s.statuses ?? [], lulds: s.lulds ?? [] });
      }
    } else if (this.pendingSub === 'optional') {
      this.pendingSub = null;
      const got =
        (Array.isArray(m.statuses) ? m.statuses.length : 0) + (Array.isArray(m.lulds) ? m.lulds.length : 0);
      this.optional = got > 0 ? 'ok' : 'unsupported';
    }
  }

  private onStreamError(code: number, msg: string): void {
    const text = msg || STREAM_ERRORS[code] || 'unknown error';
    if (code === 403) return; // already authenticated: harmless
    if (this.pendingSub === 'optional' && [400, 405, 409, 410].includes(code)) {
      // statuses/lulds are not available on this feed or plan: carry on without them
      this.pendingSub = null;
      this.optional = 'unsupported';
      this.report(new StreamError(code, `${text} (statuses/lulds disabled)`, false));
      return;
    }
    if (code === 402 || code === 400 || code === 405 || code === 409 || code === 410) {
      this.fail(new StreamError(code, text, true));
      return;
    }
    // 401, 404, 406 (another connection is still open), 407, 500, unknown: reconnect with backoff
    this.report(new StreamError(code, text, false));
    this.dropSocket(4000, `error ${code}`);
    this.lost(`error ${code} ${text}`);
  }

  private report(err: StreamError): void {
    this.stats.errors++;
    this.o.onError?.(err);
  }

  private fail(err: StreamError): void {
    this.report(err);
    this.clearTimers();
    this.dropSocket(1000, 'fatal error');
    this.setState('failed', err.message);
    this.o.lock?.release();
  }
}
