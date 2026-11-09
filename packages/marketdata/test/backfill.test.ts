import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  backfillSymbolDay,
  backfillWindow,
  type Checkpoint,
  measureSymbolDay,
  SIP_DELAY_MS,
} from '../src/alpaca/backfill.ts';
import { checkpointPath, listParts, partPath, rawDir, readTradeParts } from '../src/archive-fs.ts';
import { FakeClock } from '../src/clock.ts';
import {
  AFTER,
  expectedKeys,
  FIRST,
  fakeClient,
  fakeServer,
  makeDay,
  SESSION,
  STEP_MS,
} from './fake-alpaca.ts';
import { tempDir } from './helpers.ts';

const dirs: Array<() => void> = [];
afterEach(() => {
  for (const d of dirs.splice(0)) d();
});

function root() {
  const t = tempDir();
  dirs.push(t.cleanup);
  return t.dir;
}

function stored(dir: string): string[] {
  return [...readTradeParts(dir)].map((t) => `${t.t}.${t.ns}:${t.x}:${t.i}`);
}

describe('backfill', () => {
  const DAY = makeDay(2_350);

  it('fetches every page into parts and a done checkpoint', async () => {
    const data = root();
    const clock = new FakeClock(AFTER);
    const srv = fakeServer(DAY);
    const r = await backfillSymbolDay({
      http: fakeClient(srv, clock),
      root: data,
      feed: 'sip',
      symbol: 'SPY',
      session: SESSION,
      clock,
      limit: 500,
    });
    expect(r).toMatchObject({ status: 'done', pages: 5, records: 2_350, parts: 5, resumed: false });
    const dir = rawDir(data, 'sip', SESSION.date, 'SPY');
    expect(listParts(dir)).toEqual([0, 1, 2, 3, 4]);
    expect(stored(dir)).toEqual(expectedKeys(DAY));
    const cp = JSON.parse(readFileSync(checkpointPath(dir), 'utf8')) as Checkpoint;
    expect(cp).toMatchObject({ done: true, token: null, parts: 5, records: 2_350, lastId: 1_000 + 2_349 });
    const again = await backfillSymbolDay({
      http: fakeClient(srv, clock),
      root: data,
      feed: 'sip',
      symbol: 'SPY',
      session: SESSION,
      clock,
    });
    expect(again.status).toBe('skipped');
    expect(srv.calls).toHaveLength(5);
  });

  it('resumes after a crash mid-pagination with nothing lost or duplicated', async () => {
    const data = root();
    const clock = new FakeClock(AFTER);
    const srv = fakeServer(DAY);
    srv.failOn.add(3); // the third request dies
    const opts = { root: data, feed: 'sip' as const, symbol: 'SPY', session: SESSION, clock, limit: 500 };
    await expect(backfillSymbolDay({ ...opts, http: fakeClient(srv, clock) })).rejects.toThrow(/ECONNRESET/);
    const dir = rawDir(data, 'sip', SESSION.date, 'SPY');
    expect(listParts(dir)).toEqual([0, 1]);
    srv.failOn.clear();
    srv.overlap = 7; // the server repeats a few prints on the resumed page
    const r = await backfillSymbolDay({ ...opts, http: fakeClient(srv, clock) });
    expect(r).toMatchObject({ status: 'done', resumed: true, duplicates: 7, total: 2_350 });
    expect(stored(dir)).toEqual(expectedKeys(DAY));
  });

  it('survives dying between a part write and its checkpoint (kill -9)', async () => {
    const data = root();
    const clock = new FakeClock(AFTER);
    const srv = fakeServer(DAY);
    const opts = { root: data, feed: 'sip' as const, symbol: 'SPY', session: SESSION, clock, limit: 500 };
    let killed = false;
    await expect(
      backfillSymbolDay({
        ...opts,
        http: fakeClient(srv, clock),
        afterPart: (n) => {
          if (n === 2 && !killed) {
            killed = true;
            throw new Error('killed');
          }
        },
      }),
    ).rejects.toThrow('killed');
    const dir = rawDir(data, 'sip', SESSION.date, 'SPY');
    expect(existsSync(partPath(dir, 2))).toBe(true); // written but never committed
    const cp = JSON.parse(readFileSync(checkpointPath(dir), 'utf8')) as Checkpoint;
    expect(cp.parts).toBe(2);
    const r = await backfillSymbolDay({ ...opts, http: fakeClient(srv, clock) });
    expect(r).toMatchObject({ status: 'done', orphansRemoved: 1, duplicates: 0, total: 2_350 });
    expect(stored(dir)).toEqual(expectedKeys(DAY));
  });

  it('clamps SIP to now - 16 min and extends the window on a later run', async () => {
    const data = root();
    // The clamped end lands exactly on a print instant (11:51:00 ET), so both segments include it.
    const midday = FIRST + 300 * STEP_MS + SIP_DELAY_MS;
    const clock = new FakeClock(midday);
    const srv = fakeServer(DAY);
    const opts = { root: data, feed: 'sip' as const, symbol: 'SPY', session: SESSION, clock, limit: 500 };
    expect(backfillWindow(SESSION, 'sip', midday).endMs).toBe(midday - SIP_DELAY_MS);
    const first = await backfillSymbolDay({ ...opts, http: fakeClient(srv, clock) });
    expect(first.status).toBe('partial');
    expect(first.total).toBeGreaterThan(0);
    expect(first.total).toBeLessThan(2_350);
    await clock.advance(AFTER - midday);
    const second = await backfillSymbolDay({ ...opts, http: fakeClient(srv, clock) });
    expect(second.status).toBe('done');
    expect(second.duplicates).toBeGreaterThan(0); // the boundary instant is fetched twice
    expect(stored(rawDir(data, 'sip', SESSION.date, 'SPY'))).toEqual(expectedKeys(DAY));
  });

  it('measures pages without storing anything', async () => {
    const clock = new FakeClock(AFTER);
    const srv = fakeServer(DAY);
    const m = await measureSymbolDay({
      http: fakeClient(srv, clock),
      feed: 'sip',
      symbol: 'SPY',
      session: SESSION,
      clock,
      limit: 1_000,
    });
    expect(m).toMatchObject({ pages: 3, records: 2_350 });
  });
});

describe('backfill under a real kill -9', () => {
  const child = fileURLToPath(new URL('./fixtures/backfill-child.ts', import.meta.url));

  it.each(['fetch:3', 'part:2', 'part:0'])(
    'resumes after SIGKILL at %s with nothing lost or duplicated',
    async (how) => {
      const data = root();
      const run = spawnSync(process.execPath, [child, data, how], { encoding: 'utf8', timeout: 60_000 });
      expect(run.signal).toBe('SIGKILL');
      expect(run.stdout).not.toContain('finished');
      const dir = rawDir(data, 'sip', SESSION.date, 'SPY');
      const clock = new FakeClock(AFTER);
      const r = await backfillSymbolDay({
        http: fakeClient(fakeServer(makeDay(2_350)), clock),
        root: data,
        feed: 'sip',
        symbol: 'SPY',
        session: SESSION,
        clock,
        limit: 500,
      });
      expect(r).toMatchObject({ status: 'done', resumed: true, total: 2_350, duplicates: 0 });
      expect(stored(dir)).toEqual(expectedKeys(makeDay(2_350)));
    },
  );
});
