/**
 * Terminal price watcher: every symbol's price, second by second, from the
 * local server's live feed (the server owns the one Alpaca stream).
 *
 *   npm run watch                    all symbols, a table redrawn each second
 *   npm run watch -- SPY,NVDA        just these
 *   npm run watch -- --start iex     start the feed first (market hours)
 *   npm run watch -- --start fake    or Alpaca's 24/7 test stream
 *   npm run watch -- --lines         one line per second (for logs and pipes)
 */
import { parseArgs } from 'node:util';
import type { Pulse, PulseRow } from '@tb/marketdata';

const PORT = Number(process.env.TB_PORT ?? 5318);
const BASE = `http://127.0.0.1:${PORT}`;
const SPARK = '▁▂▃▄▅▆▇█';
const HISTORY = 60;

interface FeedInfo {
  kind: string;
  date: string;
  open: string;
  close: string;
  status: string;
}

type Msg =
  | { type: 'pulses'; feed: FeedInfo; pulses: Pulse[] }
  | { type: 'pulse'; pulse: Pulse }
  | { type: 'feed'; feed: FeedInfo }
  | { type: string };

const { values, positionals } = parseArgs({
  args: process.argv.slice(2),
  options: { start: { type: 'string' }, lines: { type: 'boolean' } },
  allowPositionals: true,
});
const only = positionals
  .join(',')
  .split(',')
  .map((s) => s.trim().toUpperCase())
  .filter(Boolean);
const tableMode = process.stdout.isTTY && !values.lines;

const dollars = (u: number) => (u > 0 ? (u / 10_000).toFixed(2) : '—');
const etClock = (sec: number) =>
  new Date(sec * 1_000).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour12: false });

/** Per-symbol history of last prices, oldest first. */
const history = new Map<string, number[]>();
const firstPx = new Map<string, number>();
let feed: FeedInfo | null = null;
let latest: Pulse | null = null;

function remember(p: Pulse): void {
  latest = p;
  for (const r of p.rows) {
    const px = r.last || mid(r);
    if (!px) continue;
    if (!firstPx.has(r.sym)) firstPx.set(r.sym, px);
    const h = history.get(r.sym) ?? [];
    h.push(px);
    if (h.length > HISTORY) h.shift();
    history.set(r.sym, h);
  }
}

function mid(r: PulseRow): number {
  return r.bid > 0 && r.ask > 0 ? Math.round((r.bid + r.ask) / 2) : 0;
}

function spark(h: number[]): string {
  if (h.length < 2) return '';
  const lo = Math.min(...h);
  const hi = Math.max(...h);
  if (hi === lo) return SPARK[3]!.repeat(h.length);
  return h.map((v) => SPARK[Math.min(7, Math.floor(((v - lo) / (hi - lo)) * 8))]).join('');
}

function change(r: PulseRow): string {
  const px = r.last || mid(r);
  const f = firstPx.get(r.sym);
  if (!px || !f) return '';
  const d = (px - f) / 10_000;
  return `${d >= 0 ? '+' : ''}${d.toFixed(2)}`;
}

function rowsOf(p: Pulse): PulseRow[] {
  return only.length ? p.rows.filter((r) => only.includes(r.sym)) : p.rows;
}

function header(): string {
  return feed
    ? `${feed.kind === 'fake' ? 'Test stream' : 'IEX live'} ${feed.date} ${feed.open}–${feed.close} ET (${feed.status})`
    : 'No live feed';
}

function drawTable(): void {
  if (!latest) return;
  const out: string[] = [];
  out.push(`\x1b[H\x1b[2J${header()}   ${etClock(latest.sec)} ET   (Ctrl-C to quit)`);
  out.push('');
  out.push(
    `${'SYM'.padEnd(6)}${'LAST'.padStart(10)}${'CHG'.padStart(8)}${'BID'.padStart(10)}${'ASK'.padStart(10)}${'SPRD¢'.padStart(7)}${'SH/s'.padStart(8)}${'TR/s'.padStart(6)}${'Q/s'.padStart(6)}  last ${HISTORY} s`,
  );
  for (const r of rowsOf(latest)) {
    const sprd = r.bid > 0 && r.ask > 0 ? ((r.ask - r.bid) / 100).toFixed(1) : '—';
    out.push(
      `${r.sym.padEnd(6)}${dollars(r.last).padStart(10)}${change(r).padStart(8)}${dollars(r.bid).padStart(10)}${dollars(r.ask).padStart(10)}${sprd.padStart(7)}${String(r.vol).padStart(8)}${String(r.trades).padStart(6)}${String(r.quotes).padStart(6)}  ${spark(history.get(r.sym) ?? [])}`,
    );
  }
  process.stdout.write(`${out.join('\n')}\n`);
}

function printLine(p: Pulse): void {
  const cells = rowsOf(p).map((r) => `${r.sym} ${dollars(r.last || mid(r))}${r.vol ? ` v${r.vol}` : ''}`);
  console.log(`${etClock(p.sec)}  ${cells.join('  ')}`);
}

async function startFeed(mode: string): Promise<void> {
  const res = await fetch(`${BASE}/api/feed/start`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode }),
  });
  const body = (await res.json()) as { error?: string };
  if (!res.ok) throw new Error(body.error ?? `server answered ${res.status}`);
}

async function main(): Promise<void> {
  try {
    await fetch(`${BASE}/api/health`);
  } catch {
    console.error(`The Tickerbots server is not running on ${BASE}. Start it with: npm run server`);
    process.exitCode = 1;
    return;
  }
  if (values.start) await startFeed(values.start);
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  let quiet: ReturnType<typeof setTimeout> | null = setTimeout(() => {
    console.log(
      'No prices yet. Start the feed with: npm run watch -- --start iex   (or --start fake for the test stream)',
    );
  }, 3_000);
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data)) as Msg;
    if (msg.type === 'pulses' && 'pulses' in msg) {
      feed = msg.feed;
      for (const p of msg.pulses) remember(p);
    } else if (msg.type === 'pulse' && 'pulse' in msg) {
      if (quiet) clearTimeout(quiet);
      quiet = null;
      remember(msg.pulse);
      if (tableMode) drawTable();
      else printLine(msg.pulse);
    } else if (msg.type === 'feed' && 'feed' in msg) {
      feed = msg.feed;
      if (feed.status === 'stopped') console.log(`${header()}: the feed stopped.`);
    }
  };
  ws.onclose = () => {
    console.log('Disconnected from the server.');
    process.exit(0);
  };
}

main().catch((err: Error) => {
  console.error(`error: ${err.message}`);
  process.exitCode = 1;
});
