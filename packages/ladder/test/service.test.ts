import { DatabaseSync } from 'node:sqlite';
import { LEVEL_BY_ID, LEVELS, starterLoadout } from '@tb/content';
import { describe, expect, it } from 'vitest';
import {
  HOUSE_NAMES,
  type JoinResult,
  type LadderError,
  type LadderState,
  lessonFund,
  MATCH_DAYS,
  type MatchResult,
  playMatch,
  START_RATING,
} from '../src/index.ts';
import { handleLadder, prepare, type Sql } from '../src/service.ts';

const ORIGIN = 'https://alpha.example';
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Everything a service's database holds, as one text: what a test searches for something that must not be kept. */
function everything(sql: Sql): string {
  const tables = sql.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'");
  return JSON.stringify(tables.map((t) => [t.name, sql.all(`SELECT * FROM ${t.name}`)]));
}

/** A service on a database of its own, with a clock the test moves. */
function service() {
  const db = new DatabaseSync(':memory:');
  const sql: Sql = { all: (q, ...params) => db.prepare(q).all(...params) as never[] };
  const clock = { now: Date.UTC(2026, 10, 11, 12) };
  prepare(sql, clock.now);
  /** A browser: it keeps the cookie the service sets, and sends it back. */
  const browser = (ip = '203.0.113.7') => {
    let cookie = '';
    const call = async <T>(
      method: 'GET' | 'POST',
      path: string,
      body?: unknown,
      headers: Record<string, string> = {},
    ): Promise<{ status: number; body: T; setCookie: string | null }> => {
      const res = await handleLadder(
        new Request(`${ORIGIN}/api/ladder${path}`, {
          method,
          headers: {
            ...(method === 'POST' ? { 'content-type': 'application/json', origin: ORIGIN } : {}),
            ...(cookie ? { cookie } : {}),
            ...headers,
          },
          body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
        }),
        { sql, now: () => clock.now, ip },
      );
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0]!;
      expect(res.headers.get('cache-control')).toBe('no-store');
      return { status: res.status, body: (await res.json()) as T, setCookie: set };
    };
    return {
      call,
      state: async () => (await call<LadderState>('GET', '/state')).body,
      join: (name: string) => call<JoinResult & LadderError>('POST', '/join', { name }),
      enter: (levelId: string, fund: unknown) => call<LadderError>('POST', '/enter', { levelId, fund }),
      play: (levelId: string) => call<MatchResult & LadderError>('POST', '/play', { levelId }),
      withdraw: (levelId: string) => call<LadderError>('POST', '/withdraw', { levelId }),
      remove: (name: string) => call<LadderError>('POST', '/delete', { name }),
    };
  };
  return { browser, clock, sql };
}

describe('a new service', () => {
  it('has house bots in every arena, marked as the house’s, and nobody signed in', async () => {
    const { browser } = service();
    const state = await browser().state();
    expect(state.me).toBeNull();
    expect(state.overall).toEqual([]);
    expect(state.recent).toEqual([]);
    expect(state.arenas.map((a) => a.levelId)).toEqual(LEVELS.map((l) => l.id));
    for (const arena of state.arenas) {
      expect(arena.entrants).toBeGreaterThanOrEqual(3);
      expect(arena.mine).toBeNull();
      for (const row of arena.rows) {
        expect(row.house).toBe(true);
        expect(row.rating).toBe(START_RATING);
        expect(HOUSE_NAMES).toContain(row.name);
      }
    }
  });

  it('can be prepared again without losing a rating', async () => {
    const { browser, sql, clock } = service();
    const me = browser();
    await me.join('Night Owl');
    await me.enter('L4', lessonFund('L4'));
    const match = (await me.play('L4')).body;
    prepare(sql, clock.now);
    const arena = (await me.state()).arenas.find((a) => a.levelId === 'L4')!;
    expect(arena.rows.find((r) => r.name === match.them.name)!.rating).toBe(match.them.after);
    expect(arena.mine!.rating).toBe(match.you.after);
  });
});

describe('signing in', () => {
  it('takes a callsign, shows a code once, and keeps the browser signed in by a cookie', async () => {
    const { browser } = service();
    const me = browser();
    const joined = await me.join('  Night   Owl ');
    expect(joined.status).toBe(200);
    expect(joined.body.player.name).toBe('Night Owl');
    expect(joined.body.code).toMatch(/^[A-HJ-NP-Z2-9]{5}(-[A-HJ-NP-Z2-9]{5}){3}$/);
    expect(joined.setCookie).toMatch(/HttpOnly/);
    expect(joined.setCookie).toMatch(/SameSite=Strict/);
    expect(joined.setCookie).toMatch(/Secure/);
    expect(joined.setCookie).toMatch(/Path=\/api\/ladder/);
    expect((await me.state()).me).toEqual(joined.body.player);
    // Another browser knows nothing of it.
    expect((await browser().state()).me).toBeNull();
  });

  it('refuses a callsign that is taken, the house’s, or not a callsign', async () => {
    const { browser } = service();
    expect((await browser().join('Night Owl')).status).toBe(200);
    for (const name of ['night_owl', 'NIGHT-OWL', HOUSE_NAMES[0]!, 'Lazy Larry', 'ab', '<script>', '']) {
      const res = await browser().join(name);
      expect(res.status, name).toBeGreaterThanOrEqual(400);
      expect(res.body.error, name).toBeTruthy();
    }
  });

  it('lets another browser in with the code, however it is typed, and nobody with a wrong one', async () => {
    const { browser } = service();
    const { body } = await browser().join('Night Owl');
    const other = browser();
    const wrong = await other.call<LadderError>('POST', '/signin', { code: 'AAAAA-AAAAA-AAAAA-AAAAA' });
    expect(wrong.status).toBe(401);
    expect((await other.call<LadderError>('POST', '/signin', { code: 7 })).status).toBe(401);
    const typed = ` ${body.code.toLowerCase().replaceAll('-', ' ')} `;
    expect((await other.call('POST', '/signin', { code: typed })).status).toBe(200);
    expect((await other.state()).me?.name).toBe('Night Owl');
    expect((await other.call('POST', '/signout')).status).toBe(200);
    expect((await other.state()).me).toBeNull();
  });

  it('gives a new code that retires the old one and signs other browsers out', async () => {
    const { browser } = service();
    const me = browser();
    const { body } = await me.join('Night Owl');
    const other = browser();
    await other.call('POST', '/signin', { code: body.code });
    const fresh = await me.call<{ code: string }>('POST', '/code');
    expect(fresh.status).toBe(200);
    expect(fresh.body.code).not.toBe(body.code);
    expect((await other.state()).me).toBeNull();
    expect((await me.state()).me?.name).toBe('Night Owl');
    expect((await other.call('POST', '/signin', { code: body.code })).status).toBe(401);
    expect((await other.call('POST', '/signin', { code: fresh.body.code })).status).toBe(200);
    expect((await browser().call('POST', '/code')).status).toBe(401);
  });

  it('answers only the game’s own page, in JSON', async () => {
    const { browser } = service();
    const b = browser();
    expect(
      (await b.call('POST', '/join', { name: 'Night Owl' }, { origin: 'https://elsewhere.example' })).status,
    ).toBe(403);
    expect(
      (await b.call('POST', '/join', { name: 'Night Owl' }, { 'sec-fetch-site': 'cross-site' })).status,
    ).toBe(403);
    expect(
      (await b.call('POST', '/join', { name: 'Night Owl' }, { 'content-type': 'text/plain' })).status,
    ).toBe(415);
    expect((await b.call('GET', '/join')).status).toBe(404);
    expect((await b.call('POST', '/nothing')).status).toBe(404);
    expect((await b.state()).me).toBeNull();
  });

  it('limits new callsigns from one address in a day', async () => {
    const { browser, clock } = service();
    const names = ['Alpha1', 'Bravo2', 'Charlie3', 'Delta4', 'Echo5', 'Foxtrot6', 'Golf7'];
    const got: number[] = [];
    for (const name of names) got.push((await browser('198.51.100.9').join(name)).status);
    expect(got).toEqual([200, 200, 200, 200, 200, 200, 429]);
    expect((await browser('198.51.100.10').join('Hotel8')).status).toBe(200);
    clock.now += 86_400_000;
    expect((await browser('198.51.100.9').join('Golf7')).status).toBe(200);
  });

  it('limits wrong sign-in codes from one address in a day, and not the right one', async () => {
    const { browser, clock } = service();
    const { body } = await browser('198.51.100.1').join('Night Owl');
    const guess = { code: 'AAAAA-AAAAA-AAAAA-AAAAA' };
    const from = browser('198.51.100.9');
    const got: number[] = [];
    for (let k = 0; k < 32; k++) got.push((await from.call('POST', '/signin', guess)).status);
    expect(got).toEqual([...Array<number>(30).fill(401), 429, 429]);
    // Another address is counted on its own, and the right code is never counted.
    expect((await browser('198.51.100.10').call('POST', '/signin', guess)).status).toBe(401);
    expect((await from.call('POST', '/signin', { code: body.code })).status).toBe(200);
    clock.now += 86_400_000;
    expect((await from.call('POST', '/signin', guess)).status).toBe(401);
  });
});

describe('a network address', () => {
  const ADDRESSES = ['198.51.100.9', '198.51.100.10', '2001:db8::7:1'];

  it('is never kept: the limits count under a hash of it and the service’s own secret', async () => {
    const { browser, sql, clock } = service();
    for (const [k, ip] of ADDRESSES.entries()) {
      const b = browser(ip);
      expect((await b.join(`Player${k}`)).status).toBe(200);
      expect((await b.call('POST', '/signin', { code: 'AAAAA-AAAAA-AAAAA-AAAAA' })).status).toBe(401);
    }
    const kept = everything(sql);
    for (const ip of ADDRESSES) expect(kept).not.toContain(ip);
    // One count for each address and each limit, under 64 hexadecimal digits.
    const hits = sql.all<{ key: string; n: number }>('SELECT key, n FROM hits ORDER BY key');
    expect(hits).toHaveLength(2 * ADDRESSES.length);
    for (const h of hits) expect(h.key).toMatch(/^(join|signin)#[0-9a-f]{64}$/);
    expect(new Set(hits.map((h) => h.key.split('#')[1])).size).toBe(ADDRESSES.length);
    // The same address counts under the same hash the next time, and on the next day.
    expect((await browser(ADDRESSES[0]).join('Again1')).status).toBe(200);
    const again = sql.all<{ key: string; n: number }>("SELECT key, n FROM hits WHERE key LIKE 'join#%'");
    expect(again.map((h) => h.n).sort()).toEqual([1, 1, 2]);
    const twice = again.find((h) => h.n === 2)!.key;
    clock.now += 86_400_000;
    await browser(ADDRESSES[0]).join('Again2');
    const nextDay = sql.all<{ key: string; n: number }>(
      "SELECT key, n FROM hits WHERE key LIKE 'join#%' AND day = ?",
      Math.floor(clock.now / 86_400_000),
    );
    expect(nextDay).toEqual([{ key: twice, n: 1 }]);
    // A count lasts its own day and the next. Reading the tables is enough to remove it after that.
    clock.now += 86_400_000;
    expect(sql.all('SELECT 1 FROM hits').length).toBe(2 * ADDRESSES.length + 1);
    await browser().state();
    expect(sql.all<{ key: string }>('SELECT key FROM hits')).toEqual([{ key: twice }]);
    clock.now += 86_400_000;
    await browser().state();
    expect(sql.all('SELECT 1 FROM hits')).toEqual([]);
  });

  it('is hashed with a secret that is made once, kept, and never sent', async () => {
    const { browser, sql, clock } = service();
    expect(sql.all('SELECT 1 FROM meta')).toEqual([]);
    const seen: string[] = [];
    const me = browser(ADDRESSES[0]);
    const note = async (res: Promise<{ body: unknown; setCookie: string | null }>) => {
      const out = await res;
      seen.push(JSON.stringify(out.body), out.setCookie ?? '');
    };
    await note(me.join('Night Owl'));
    const [salt] = sql.all<{ value: string }>("SELECT value FROM meta WHERE key = 'salt'");
    expect(salt!.value).toMatch(/^[0-9a-f]{64}$/);
    await note(me.call('POST', '/signin', { code: 'AAAAA-AAAAA-AAAAA-AAAAA' }));
    await note(me.call('GET', '/state'));
    await note(me.enter('L4', lessonFund('L4')));
    await note(me.play('L4'));
    await note(me.call('POST', '/code'));
    await note(me.withdraw('L4'));
    await note(me.remove('Night Owl'));
    for (const text of seen) expect(text).not.toContain(salt!.value);
    // Starting the service again keeps the secret, so the day's counts still hold.
    prepare(sql, clock.now);
    expect(sql.all("SELECT value FROM meta WHERE key = 'salt'")).toEqual([salt]);
    // Another service has another secret: the same address is another hash there.
    const other = service();
    await other.browser(ADDRESSES[0]).join('Night Owl');
    const key = (s: Sql) => s.all<{ key: string }>("SELECT key FROM hits WHERE key LIKE 'join#%'")[0]!.key;
    expect(key(other.sql)).not.toBe(key(sql));
  });

  it('kept by an earlier version is removed when the service starts', async () => {
    const { sql, clock } = service();
    const day = Math.floor(clock.now / 86_400_000);
    sql.all("INSERT INTO hits (key, day, n) VALUES ('join:203.0.113.7', ?, 3)", day);
    sql.all("INSERT INTO hits (key, day, n) VALUES ('signin:2001:db8::1', ?, 9)", day);
    sql.all("INSERT INTO hits (key, day, n) VALUES ('join#abc', ?, 1)", day);
    prepare(sql, clock.now);
    expect(sql.all('SELECT key FROM hits')).toEqual([{ key: 'join#abc' }]);
  });
});

describe('entering a bot', () => {
  it('needs a callsign, an arena and a fund that passes the arena’s check', async () => {
    const { browser } = service();
    const me = browser();
    expect((await me.enter('L4', lessonFund('L4'))).status).toBe(401);
    await me.join('Night Owl');
    expect((await me.enter('L99', lessonFund('L4'))).status).toBe(400);
    expect((await me.enter('L4', { bots: [] })).status).toBe(400);
    // A maker's fund in a scalper's arena.
    const wrong = await me.enter('L4', lessonFund('L3'));
    expect(wrong.status).toBe(400);
    expect(wrong.body.problems!.length).toBeGreaterThan(0);
    const model = copy(starterLoadout(LEVEL_BY_ID.get('L10')!));
    model.desk.readers[0]!.model = 'llm';
    expect((await me.enter('L10', model)).body.problems![0]).toMatch(/language model/);
    expect((await me.state()).arenas.every((a) => a.mine === null)).toBe(true);
  });

  it('puts the player on the arena’s table at the starting rating', async () => {
    const { browser } = service();
    const me = browser();
    await me.join('Night Owl');
    const before = (await me.state()).arenas.find((a) => a.levelId === 'L4')!;
    expect((await me.enter('L4', lessonFund('L4'))).status).toBe(200);
    const state = await me.state();
    const arena = state.arenas.find((a) => a.levelId === 'L4')!;
    expect(arena.entrants).toBe(before.entrants + 1);
    expect(arena.mine).toMatchObject({ rating: START_RATING, played: 0, tickets: 8 });
    expect(arena.rows.filter((r) => r.you)).toHaveLength(1);
    expect(arena.rows.find((r) => r.you)).toMatchObject({ name: 'Night Owl', house: false });
    expect(state.overall).toEqual([
      { rank: 1, name: 'Night Owl', you: true, points: 0, arenas: 1, best: START_RATING },
    ]);
  });
});

describe('a ranked match', () => {
  it('needs an entered bot', async () => {
    const { browser } = service();
    const me = browser();
    expect((await me.play('L4')).status).toBe(401);
    await me.join('Night Owl');
    expect((await me.play('L4')).status).toBe(409);
  });

  it('is played by the service, moves both ratings by the same amount, and can be replayed', async () => {
    const { browser } = service();
    const me = browser();
    await me.join('Night Owl');
    await me.enter('L4', lessonFund('L4'));
    const res = await me.play('L4');
    expect(res.status).toBe(200);
    const m = res.body;
    expect(m.legs).toHaveLength(2 * MATCH_DAYS);
    expect(m.you).toMatchObject({ name: 'Night Owl', house: false, before: START_RATING });
    expect(m.them.house).toBe(true);
    // What one gains the other loses. (Summed, so that a drawn match, which moves neither, is 0 and not -0.)
    expect(m.you.after - m.you.before + (m.them.after - m.them.before)).toBe(0);
    expect(m.you.scoreUsd).toBe(m.legs.reduce((s, l) => s + l.youUsd, 0));
    expect(m.challenger).toBe(true);
    // The funds that come back are the match: playing them again gives the same runs.
    const again = playMatch(
      LEVEL_BY_ID.get('L4')!,
      { name: m.you.name, fund: m.replay.you },
      { name: m.them.name, fund: m.replay.them },
      [...new Set(m.legs.map((l) => l.variant))],
    );
    expect(again.legs).toEqual(m.legs);
    expect(again.outcome).toBe(m.outcome);

    const state = await me.state();
    const arena = state.arenas.find((a) => a.levelId === 'L4')!;
    expect(arena.mine).toMatchObject({ rating: m.you.after, played: 1 });
    expect(arena.mine!.won + arena.mine!.lost + arena.mine!.drawn).toBe(1);
    const them = arena.rows.find((r) => r.name === m.them.name)!;
    expect(them).toMatchObject({ rating: m.them.after, played: 1 });
    expect(state.recent).toHaveLength(1);
    expect(state.recent[0]).toMatchObject({ id: m.id, outcome: m.outcome, challenger: true });
    expect(state.overall[0]!.points).toBe(Math.max(0, m.you.after - START_RATING));
    // The table is in order of rating.
    const ratings = arena.rows.map((r) => r.rating);
    expect(ratings).toEqual([...ratings].sort((a, b) => b - a));
    expect(arena.rows.map((r) => r.rank)).toEqual(arena.rows.map((_, k) => k + 1));
  });

  it('meets another player’s bot first, then someone else, and each sees it from their side', async () => {
    const { browser, clock } = service();
    const ann = browser();
    const bob = browser('203.0.113.8');
    await ann.join('Ann');
    await bob.join('Bob_Trades');
    await ann.enter('L2', lessonFund('L2'));
    await bob.enter('L2', starterLoadout(LEVEL_BY_ID.get('L2')!));
    const first = (await ann.play('L2')).body;
    expect(first.them).toMatchObject({ name: 'Bob_Trades', house: false });
    expect(first.outcome).toBe('win');
    const seen = (await bob.state()).recent[0]!;
    expect(seen).toMatchObject({ id: first.id, outcome: 'loss', challenger: false });
    expect(seen.you).toMatchObject({ name: 'Bob_Trades', after: first.them.after });
    expect(seen.them.name).toBe('Ann');
    // Too soon, then not the same bot twice running.
    expect((await ann.play('L2')).status).toBe(429);
    clock.now += 5_000;
    const second = (await ann.play('L2')).body;
    expect(second.them.name).not.toBe('Bob_Trades');
    expect(second.you.before).toBe(first.you.after);
    expect((await ann.state()).recent.map((r) => r.id)).toEqual([second.id, first.id]);
  });

  it('keeps a player’s rating and record when they enter a new bot', async () => {
    const { browser, clock } = service();
    const me = browser();
    await me.join('Night Owl');
    await me.enter('L4', lessonFund('L4'));
    const m = (await me.play('L4')).body;
    clock.now += 60_000;
    await me.enter('L4', starterLoadout(LEVEL_BY_ID.get('L4')!));
    const mine = (await me.state()).arenas.find((a) => a.levelId === 'L4')!.mine!;
    expect(mine).toMatchObject({ rating: m.you.after, played: 1, tickets: 1, enteredAt: clock.now });
  });
});

/** Ann and Bob in arena L2, where Ann has played Bob (and won), and then a house bot. */
async function annAndBob() {
  const s = service();
  const ann = s.browser();
  const bob = s.browser('203.0.113.8');
  const annCode = (await ann.join('Ann')).body.code;
  await bob.join('Bob_Trades');
  await ann.enter('L2', lessonFund('L2'));
  await bob.enter('L2', starterLoadout(LEVEL_BY_ID.get('L2')!));
  const first = (await ann.play('L2')).body;
  expect(first.them.name).toBe('Bob_Trades');
  s.clock.now += 5_000;
  const second = (await ann.play('L2')).body;
  expect(second.them.house).toBe(true);
  s.clock.now += 5_000;
  return { ...s, ann, bob, annCode, first, second };
}

const arenaOf = (state: LadderState, levelId: string) => state.arenas.find((a) => a.levelId === levelId)!;

describe('withdrawing a bot', () => {
  it('needs a callsign, an arena and a bot entered there, and answers only the game’s own page', async () => {
    const { browser } = service();
    const me = browser();
    expect((await me.withdraw('L4')).status).toBe(401);
    await me.join('Night Owl');
    expect((await me.withdraw('L99')).status).toBe(400);
    const none = await me.withdraw('L4');
    expect(none.status).toBe(409);
    expect(none.body.error).toBe('You have no bot in this arena.');
    await me.enter('L4', lessonFund('L4'));
    const elsewhere = { origin: 'https://elsewhere.example' };
    expect((await me.call('POST', '/withdraw', { levelId: 'L4' }, elsewhere)).status).toBe(403);
    expect((await me.call('GET', '/withdraw')).status).toBe(404);
    expect(arenaOf(await me.state(), 'L4').mine).not.toBeNull();
    // Nobody else can withdraw it: the session decides whose bot goes, and nothing in the request does.
    const other = browser();
    await other.join('Other One');
    expect((await other.call('POST', '/withdraw', { levelId: 'L4', player: 'Night Owl' })).status).toBe(409);
    expect(arenaOf(await me.state(), 'L4').mine).not.toBeNull();
  });

  it('takes the bot off that arena’s table and no other, with its rating and its record', async () => {
    const { ann, sql, first, second } = await annAndBob();
    await ann.enter('L4', lessonFund('L4'));
    const before = await ann.state();
    const out = await ann.call<{ arena: LadderState['arenas'][number] }>('POST', '/withdraw', {
      levelId: 'L2',
    });
    expect(out.status).toBe(200);
    expect(out.body.arena.mine).toBeNull();
    expect(out.body.arena.entrants).toBe(arenaOf(before, 'L2').entrants - 1);
    expect(out.body.arena.rows.some((r) => r.name === 'Ann')).toBe(false);

    const state = await ann.state();
    expect(state.me?.name).toBe('Ann');
    expect(arenaOf(state, 'L2').mine).toBeNull();
    expect(arenaOf(state, 'L4').mine).toMatchObject({ rating: START_RATING, played: 0 });
    expect(state.overall.find((r) => r.you)).toMatchObject({ arenas: 1 });
    // Her matches there are no longer hers.
    expect(state.recent).toEqual([]);
    // The other bots keep what those matches did to their ratings.
    const rows = arenaOf(state, 'L2').rows;
    expect(rows.find((r) => r.name === 'Bob_Trades')).toMatchObject({ rating: first.them.after, played: 1 });
    expect(rows.find((r) => r.name === second.them.name)).toMatchObject({ rating: second.them.after });
    // Nothing in the arena still points at her but her callsign's own row.
    const [player] = sql.all<{ id: string }>("SELECT id FROM players WHERE name = 'Ann'");
    const kept = JSON.stringify([
      sql.all('SELECT * FROM matches'),
      sql.all("SELECT * FROM entries WHERE level = 'L2'"),
    ]);
    expect(kept).not.toContain(player!.id);
  });

  it('leaves the match in the other player’s list, against a withdrawn bot', async () => {
    const { ann, bob, first } = await annAndBob();
    expect((await bob.state()).recent[0]!.them).toMatchObject({ name: 'Ann' });
    await ann.withdraw('L2');
    const seen = (await bob.state()).recent;
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ id: first.id, outcome: 'loss', challenger: false });
    expect(seen[0]!.them).toEqual({
      name: 'a withdrawn bot',
      house: false,
      withdrawn: true,
      scoreUsd: first.you.scoreUsd,
      before: first.you.before,
      after: first.you.after,
    });
    expect(seen[0]!.you).toMatchObject({ name: 'Bob_Trades', after: first.them.after });
    expect(JSON.stringify(seen)).not.toContain('Ann');
  });

  it('lets the player enter again, at the starting rating, and be matched again', async () => {
    const { ann, bob, clock } = await annAndBob();
    await ann.withdraw('L2');
    expect((await ann.play('L2')).status).toBe(409);
    await ann.enter('L2', lessonFund('L2'));
    expect(arenaOf(await ann.state(), 'L2').mine).toMatchObject({ rating: START_RATING, played: 0, won: 0 });
    clock.now += 5_000;
    const again = await ann.play('L2');
    expect(again.status).toBe(200);
    expect(again.body.them.name).toBe('Bob_Trades');
    // Bob has the old match, against a withdrawn bot, and the new one, against Ann.
    expect((await bob.state()).recent.map((m) => m.them.name)).toEqual(['Ann', 'a withdrawn bot']);
  });

  it('keeps match numbers going up, so no match is played on an earlier one’s days', async () => {
    const { browser, sql, clock } = service();
    const me = browser();
    await me.join('Night Owl');
    await me.enter('L4', lessonFund('L4'));
    const days = (m: MatchResult) => [...new Set(m.legs.map((l) => l.variant))];
    const first = (await me.play('L4')).body;
    clock.now += 5_000;
    const second = (await me.play('L4')).body;
    await me.withdraw('L4');
    // Only a house bot was on the other side: the first match is gone, the newest is kept for its number.
    expect(sql.all<{ n: number }>('SELECT n FROM matches').map((m) => m.n)).toEqual([2]);
    await me.enter('L4', lessonFund('L4'));
    clock.now += 5_000;
    const third = (await me.play('L4')).body;
    expect(days(third)).not.toEqual(days(first));
    expect(days(third)).not.toEqual(days(second));
    expect(sql.all<{ n: number }>('SELECT n FROM matches ORDER BY n').map((m) => m.n)).toEqual([2, 3]);
  });

  it('is limited in a day to twice the number of arenas', async () => {
    const { browser, clock } = service();
    const me = browser();
    await me.join('Night Owl');
    const limit = 2 * LEVELS.length;
    const got: number[] = [];
    for (let k = 0; k < limit + 1; k++) {
      await me.enter('L4', lessonFund('L4'));
      got.push((await me.withdraw('L4')).status);
    }
    expect(got).toEqual([...Array<number>(limit).fill(200), 429]);
    expect(arenaOf(await me.state(), 'L4').mine).not.toBeNull();
    clock.now += 86_400_000;
    expect((await me.withdraw('L4')).status).toBe(200);
  });
});

describe('deleting a callsign', () => {
  it('needs a session, and the callsign it is signed in as', async () => {
    const { browser } = service();
    const me = browser();
    expect((await me.remove('Night Owl')).status).toBe(401);
    await me.join('Night Owl');
    const other = browser();
    await other.join('Other One');
    // Naming another callsign, or none, deletes nothing.
    for (const body of [{ name: 'Other One' }, { name: 7 }, {}]) {
      const res = await me.call<LadderError>('POST', '/delete', body);
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/Nothing was deleted/);
    }
    expect(
      (await me.call('POST', '/delete', { name: 'Night Owl' }, { origin: 'https://x.example' })).status,
    ).toBe(403);
    expect((await me.call('GET', '/delete')).status).toBe(404);
    expect((await me.state()).me?.name).toBe('Night Owl');
    expect((await other.state()).me?.name).toBe('Other One');
    // However it is typed, as a callsign is compared.
    expect((await me.remove(' night_owl ')).status).toBe(200);
    expect((await other.state()).me?.name).toBe('Other One');
  });

  it('removes the player, every bot, every session and the sign-in code, and signs the browser out', async () => {
    const { ann, bob, browser, sql, annCode, first } = await annAndBob();
    await ann.enter('L4', lessonFund('L4'));
    const laptop = browser();
    expect((await laptop.call('POST', '/signin', { code: annCode })).status).toBe(200);
    await ann.withdraw('L4');
    await ann.enter('L4', lessonFund('L4'));
    const [player] = sql.all<{ id: string }>("SELECT id FROM players WHERE name = 'Ann'");
    const before = await bob.state();

    const out = await ann.remove('Ann');
    expect(out.status).toBe(200);
    expect(out.body).toEqual({ ok: true });
    expect(out.setCookie).toMatch(/^tb_ladder=;/);
    expect(out.setCookie).toMatch(/Max-Age=0/);

    // Signed out everywhere, and the code opens nothing.
    expect((await ann.state()).me).toBeNull();
    expect((await laptop.state()).me).toBeNull();
    expect((await laptop.call('POST', '/signin', { code: annCode })).status).toBe(401);
    // Off every table.
    const state = await bob.state();
    for (const arena of state.arenas) expect(arena.rows.some((r) => r.name === 'Ann')).toBe(false);
    expect(arenaOf(state, 'L2').entrants).toBe(arenaOf(before, 'L2').entrants - 1);
    expect(arenaOf(state, 'L4').entrants).toBe(arenaOf(before, 'L4').entrants - 1);
    expect(state.overall.map((r) => r.name)).toEqual(['Bob_Trades']);
    // Bob keeps his match, his rating and his record, against a withdrawn bot.
    expect(state.recent).toHaveLength(1);
    expect(state.recent[0]).toMatchObject({ id: first.id, outcome: 'loss' });
    expect(state.recent[0]!.them).toMatchObject({ name: 'a withdrawn bot', withdrawn: true });
    const was = arenaOf(before, 'L2').mine!;
    // She was above him on the table, so he moves up one place.
    expect(arenaOf(state, 'L2').mine).toEqual({ ...was, rank: was.rank - 1 });
    // Nothing the service holds names her, or her id, any more.
    const kept = everything(sql);
    expect(kept).not.toContain(player!.id);
    expect(kept).not.toMatch(/"Ann"|"ann"/);
    expect(sql.all('SELECT 1 FROM sessions WHERE player = ?', player!.id)).toEqual([]);
    expect(sql.all("SELECT 1 FROM hits WHERE key LIKE 'withdraw#%'")).toEqual([]);
  });

  it('frees the callsign for anyone, and leaves every house bot as it was', async () => {
    const { ann, browser, sql, second } = await annAndBob();
    const house = () =>
      sql.all(
        'SELECT p.id, p.name, e.level, e.fund FROM players p JOIN entries e ON e.player = p.id WHERE p.house = 1 ORDER BY p.id, e.level',
      );
    const before = house();
    expect(before.length).toBeGreaterThanOrEqual(30);
    expect((await browser('203.0.113.9').join('ann')).status).toBe(409);
    await ann.remove('Ann');
    expect(house()).toEqual(before);
    // The house bot she played keeps the rating that match gave it.
    const row = arenaOf(await ann.state(), 'L2').rows.find((r) => r.name === second.them.name)!;
    expect(row).toMatchObject({ house: true, rating: second.them.after, played: 1 });
    // The name can be taken again: it is a new player, with nothing of the old one's.
    const next = browser('203.0.113.9');
    expect((await next.join('ann')).status).toBe(200);
    const state = await next.state();
    expect(state.recent).toEqual([]);
    expect(state.arenas.every((a) => a.mine === null)).toBe(true);
  });

  it('cannot be asked of a house bot, and nobody may take the name a withdrawn bot is shown under', async () => {
    const { browser, sql, clock } = service();
    // No route makes a session for a house bot. Were one to exist, it would delete nothing.
    const token = 'a'.repeat(64);
    const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))).toString(
      'hex',
    );
    const [bot] = sql.all<{ id: string; name: string }>(
      'SELECT id, name FROM players WHERE house = 1 LIMIT 1',
    );
    sql.all('INSERT INTO sessions (token_hash, player, created) VALUES (?, ?, ?)', hash, bot!.id, clock.now);
    const forged = await browser().call<LadderError>(
      'POST',
      '/delete',
      { name: bot!.name },
      { cookie: `tb_ladder=${token}` },
    );
    expect(forged.status).toBe(403);
    expect(sql.all('SELECT 1 FROM players WHERE id = ?', bot!.id)).toHaveLength(1);
    for (const name of ['a withdrawn bot', 'A_Withdrawn-Bot']) {
      const res = await browser().join(name);
      expect(res.status, name).toBe(409);
      expect(res.body.error).toBe('That callsign is taken. Choose another.');
    }
  });
});
