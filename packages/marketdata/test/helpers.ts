/** Test doubles shared by the market-data tests (no network anywhere). */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ResponseLike } from '../src/alpaca/http.ts';
import type { WebSocketLike } from '../src/alpaca/stream.ts';
import type { Quote, Trade } from '../src/frames.ts';

export function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): ResponseLike {
  const h = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => h.get(name.toLowerCase()) ?? null },
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

export class FakeSocket implements WebSocketLike {
  binaryType = 'blob';
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  readonly url: string;
  readonly sent: Array<Record<string, unknown>> = [];
  closed: { code?: number; reason?: string } | null = null;

  constructor(url: string) {
    this.url = url;
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  close(code?: number, reason?: string): void {
    this.closed = { ...(code !== undefined ? { code } : {}), ...(reason !== undefined ? { reason } : {}) };
  }

  /** Server -> client: one JSON array frame. */
  emit(msgs: object | object[]): void {
    this.onmessage?.({ data: JSON.stringify(Array.isArray(msgs) ? msgs : [msgs]) });
  }

  /** Server closes the connection. */
  drop(code = 1006): void {
    this.onclose?.({ code, reason: '' });
  }

  /** Run the Alpaca handshake up to the core subscription ack. */
  handshake(): void {
    this.emit({ T: 'success', msg: 'connected' });
    this.emit({ T: 'success', msg: 'authenticated' });
    const sub = this.sent.find((m) => m.action === 'subscribe');
    this.emit({ T: 'subscription', trades: sub?.trades ?? [], quotes: sub?.quotes ?? [] });
  }
}

export function socketFactory(): { sockets: FakeSocket[]; create: (url: string) => FakeSocket } {
  const sockets: FakeSocket[] = [];
  return {
    sockets,
    create: (url: string) => {
      const s = new FakeSocket(url);
      sockets.push(s);
      return s;
    },
  };
}

export function tempDir(prefix = 'tb-md-'): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Epoch microseconds `sec` seconds after `openMs`. */
export function at(openMs: number, sec: number): number {
  return Math.round((openMs + sec * 1_000) * 1_000);
}

export function trade(
  t: number,
  dollars: number,
  s: number,
  c: string[] = ['@'],
  extra: Partial<Trade> = {},
): Trade {
  return { t, x: 'Q', p: Math.round(dollars * 10_000), s, c, i: t % 1_000_000, z: 'C', ...extra };
}

export function quote(t: number, bid: number, ask: number, extra: Partial<Quote> = {}): Quote {
  return {
    t,
    bx: 'V',
    bp: Math.round(bid * 10_000),
    bs: 1,
    ax: 'V',
    ap: Math.round(ask * 10_000),
    as: 1,
    c: ['R'],
    z: 'C',
    ...extra,
  };
}
