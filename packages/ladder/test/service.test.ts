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
