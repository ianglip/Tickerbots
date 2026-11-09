/**
 * Keep-awake hold for tickerbots-open.service, run under systemd-inhibit: wait
 * while the live feed records, so the PC stays awake exactly as long as a
 * session does (early closes included). Exits once the feed has stopped, if no
 * feed starts within 10 minutes (a holiday), or after 8 hours as a safety net.
 */
const PORT = Number(process.env.TB_PORT ?? 5318);
const POLL_MS = 30_000;
const NO_FEED_MS = 10 * 60_000;
const MAX_MS = 8 * 3_600_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function feedRunning(): Promise<boolean | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/status`);
    const s = (await res.json()) as { feed: { status: string } | null };
    return s.feed?.status === 'running';
  } catch {
    return null; // server restarting: keep holding
  }
}

const t0 = Date.now();
let seen = false;
for (;;) {
  const running = await feedRunning();
  if (running) seen = true;
  const waited = Date.now() - t0;
  if (running === false && (seen || waited > NO_FEED_MS)) break;
  if (waited > MAX_MS) break;
  await sleep(POLL_MS);
}
console.log(seen ? 'feed stopped: releasing the keep-awake hold' : 'no live feed today: releasing the hold');
