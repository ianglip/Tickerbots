/**
 * A stand-in for the competitive service, for the browser tests: every route of the contract in
 * packages/ladder/src/types.ts, answered from memory that lasts as long as the browser context.
 *
 * It runs in Node, with the game's own rules: a fund is checked with checkFund, an arena starts with
 * its house bots, and a match is a real one, played with playMatch and scored with eloChange. So what
 * the page shows after a match is what the rules say, and a day replayed in the pit is the day that
 * was scored.
 *
 * Register it after lessonkit's mockServer, which refuses every /api call it does not answer: the
 * route registered last wins.
 */
import type { BrowserContext } from '@playwright/test';
import type { Loadout } from '@tb/content';
import {
  type ArenaBoard,
  type ArenaRow,
  checkFund,
  cleanName,
  eloChange,
  houseBots,
  LADDER_LEVELS,
  type LadderState,
  ladderLevel,
  type MatchLeg,
  type MatchResult,
  type MatchSide,
  type MatchSummary,
  matchDays,
  nameKey,
  type OverallRow,
  type Player,
  playMatch,
  START_RATING,
  ticketsOf,
} from '@tb/ladder';

/** Rows an arena's table lists before the signed-in player's own. */
const TOP = 10;
/** Matches kept on a player's list. */
const RECENT = 12;
const COOKIE = 'tb_ladder';

export async function mockLadder(context: BrowserContext): Promise<void> {
  // ── What the service remembers ──
  interface Account extends Player {
    code: string;
  }
  interface Entrant {
    name: string;
    house: boolean;
    /** The player whose bot this is; null for a house bot. */
    playerId: string | null;
    fund: Loadout;
    rating: number;
    played: number;
    won: number;
    lost: number;
    drawn: number;
    enteredAt: number;
    /** The order of entry, to rank bots whose ratings are level. */
    seat: number;
  }
  interface Played {
    id: string;
    levelId: string;
    at: number;
    /** The side that asked for the match, and the side it was matched against. */
    a: MatchSide & { playerId: string | null; fund: Loadout };
    b: MatchSide & { playerId: string | null; fund: Loadout };
    /** From the first side's point of view. */
    outcome: 'win' | 'loss' | 'draw';
    legs: MatchLeg[];
  }

  const accounts = new Map<string, Account>();
  const sessions = new Map<string, string>();
  const arenas = new Map<string, Entrant[]>();
  const matches: Played[] = [];
  let seats = 0;

  const entrantsOf = (levelId: string): Entrant[] => {
    let list = arenas.get(levelId);
    if (!list) {
      const level = ladderLevel(levelId)!;
      list = houseBots(level).map((h) => ({
        name: h.name,
        house: true,
        playerId: null,
        fund: h.fund,
        rating: START_RATING,
        played: 0,
        won: 0,
        lost: 0,
        drawn: 0,
        enteredAt: 0,
        seat: seats++,
      }));
      arenas.set(levelId, list);
    }
    return list;
  };

  const ranked = (levelId: string): Entrant[] =>
    entrantsOf(levelId)
      .slice()
      .sort((p, q) => q.rating - p.rating || p.seat - q.seat);

  const boardOf = (levelId: string, me: Account | null): ArenaBoard => {
    const order = ranked(levelId);
    const row = (e: Entrant, k: number): ArenaRow => ({
      rank: k + 1,
      name: e.name,
      you: me !== null && e.playerId === me.id,
      house: e.house,
      rating: e.rating,
      played: e.played,
      won: e.won,
      lost: e.lost,
      drawn: e.drawn,
    });
    const rows = order.slice(0, TOP).map(row);
    const at = me ? order.findIndex((e) => e.playerId === me.id) : -1;
    if (at >= TOP) rows.push(row(order[at]!, at));
    const mine = at < 0 ? null : order[at]!;
    return {
      levelId,
      entrants: order.length,
      rows,
      mine: mine && {
        rating: mine.rating,
        rank: at + 1,
        played: mine.played,
        won: mine.won,
        lost: mine.lost,
        drawn: mine.drawn,
        tickets: ticketsOf(mine.fund),
        enteredAt: mine.enteredAt,
      },
    };
  };

  const overall = (me: Account | null): OverallRow[] => {
    const rows = [...accounts.values()]
      .map((p) => {
        const mine = LADDER_LEVELS.flatMap((id) => (arenas.get(id) ?? []).filter((e) => e.playerId === p.id));
        return {
          name: p.name,
          you: me !== null && p.id === me.id,
          points: mine.reduce((sum, e) => sum + Math.max(0, e.rating - START_RATING), 0),
          arenas: mine.length,
          best: mine.reduce((top, e) => Math.max(top, e.rating), 0),
        };
      })
      .filter((r) => r.arenas > 0)
      .sort((p, q) => q.points - p.points || q.best - p.best || p.name.localeCompare(q.name));
    return rows.map((r, k) => ({ rank: k + 1, ...r }));
  };

  const side = (s: Played['a']): MatchSide => ({
    name: s.name,
    house: s.house,
    scoreUsd: s.scoreUsd,
    before: s.before,
    after: s.after,
  });
  const flip = (o: Played['outcome']): Played['outcome'] => (o === 'win' ? 'loss' : o === 'loss' ? 'win' : o);

  /** A match as one of its two players sees it. */
  const summary = (m: Played, asked: boolean): MatchSummary => ({
    id: m.id,
    levelId: m.levelId,
    at: m.at,
    you: side(asked ? m.a : m.b),
    them: side(asked ? m.b : m.a),
    outcome: asked ? m.outcome : flip(m.outcome),
    challenger: asked,
  });

  const stateOf = (me: Account | null): LadderState => ({
    me: me && { id: me.id, name: me.name },
    arenas: LADDER_LEVELS.map((id) => boardOf(id, me)),
    overall: overall(me),
    recent: me
      ? matches
          .filter((m) => m.a.playerId === me.id || m.b.playerId === me.id)
          .slice(-RECENT)
          .reverse()
          .map((m) => summary(m, m.a.playerId === me.id))
      : [],
  });

  // ── The service: a request in, an answer out ──
  const json = (body: unknown, status = 200, cookie?: string): Response =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...(cookie ? { 'set-cookie': cookie } : {}) },
    });
  const refuse = (status: number, error: string, problems?: string[]): Response =>
    json(problems ? { error, problems } : { error }, status);
  const newCode = (): string => {
    const raw = crypto.randomUUID().replace(/-/g, '').toUpperCase();
    return `TB-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
  };
  const signedIn = (playerId: string): string => {
    const token = crypto.randomUUID();
    sessions.set(token, playerId);
    return `${COOKIE}=${token}; Path=/api/ladder; HttpOnly; SameSite=Lax`;
  };
  const tokenOf = (req: Request): string | null =>
    new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(req.headers.get('cookie') ?? '')?.[1] ?? null;

  const serve = async (req: Request): Promise<Response> => {
    const path = new URL(req.url).pathname.replace(/^.*\/api\/ladder/, '');
    const token = tokenOf(req);
    const me = (token && accounts.get(sessions.get(token) ?? '')) || null;
    if (req.method === 'GET')
      return path === '/state' ? json(stateOf(me)) : refuse(404, 'There is no such page.');
    if (req.method !== 'POST') return refuse(405, 'That cannot be done here.');
    let body: Record<string, unknown> = {};
    try {
      const sent: unknown = await req.json();
      if (typeof sent === 'object' && sent !== null) body = sent as Record<string, unknown>;
    } catch {
      // A request with no body asks for nothing in particular.
    }

    if (path === '/join') {
      const clean = cleanName(body.name);
      if ('error' in clean) return refuse(400, clean.error);
      const taken = [...accounts.values()].some((p) => nameKey(p.name) === nameKey(clean.name));
      if (taken) return refuse(409, 'That callsign is taken. Choose another.');
      const player: Account = { id: `p${accounts.size + 1}`, name: clean.name, code: newCode() };
      accounts.set(player.id, player);
      return json(
        { player: { id: player.id, name: player.name }, code: player.code },
        200,
        signedIn(player.id),
      );
    }
    if (path === '/signin') {
      const code = typeof body.code === 'string' ? body.code.trim() : '';
      const player = [...accounts.values()].find((p) => p.code === code);
      if (!player) return refuse(401, 'That sign-in code is not one we know. Check it and try again.');
      return json({ player: { id: player.id, name: player.name } }, 200, signedIn(player.id));
    }
    if (path === '/signout') {
      if (token) sessions.delete(token);
      return json({ ok: true }, 200, `${COOKIE}=; Path=/api/ladder; HttpOnly; SameSite=Lax; Max-Age=0`);
    }
    if (!me) return refuse(401, 'Join with a callsign first, or sign in with your code.');
    if (path === '/code') {
      me.code = newCode();
      return json({ code: me.code });
    }

    const level = ladderLevel(body.levelId);
    if (path === '/enter') {
      if (!level) return refuse(404, 'There is no such arena.');
      const check = checkFund(level, body.fund);
      if (!check.fund) return refuse(400, 'That bot cannot be entered in this arena.', check.problems);
      const list = entrantsOf(level.id);
      const was = list.find((e) => e.playerId === me.id);
      // A new bot takes the place of the old one. The rating is the player's, and stays.
      if (was) Object.assign(was, { fund: check.fund, enteredAt: Date.now() });
      else
        list.push({
          name: me.name,
          house: false,
          playerId: me.id,
          fund: check.fund,
          rating: START_RATING,
          played: 0,
          won: 0,
          lost: 0,
          drawn: 0,
          enteredAt: Date.now(),
          seat: seats++,
        });
      return json({ arena: boardOf(level.id, me) });
    }
    if (path === '/play') {
      if (!level) return refuse(404, 'There is no such arena.');
      const list = entrantsOf(level.id);
      const mine = list.find((e) => e.playerId === me.id);
      if (!mine) return refuse(409, 'Enter a bot in this arena first.');
      // One of the three bots nearest in rating, a different one each time.
      const near = list
        .filter((e) => e !== mine)
        .sort(
          (p, q) => Math.abs(p.rating - mine.rating) - Math.abs(q.rating - mine.rating) || p.seat - q.seat,
        )
        .slice(0, 3);
      const other = near[mine.played % near.length];
      if (!other) return refuse(409, 'There is nobody else in this arena yet.');
      const played = playMatch(
        level,
        { name: mine.name, fund: mine.fund },
        { name: other.name, fund: other.fund },
        matchDays(matches.length),
      );
      const moved = eloChange(mine.rating, other.rating, played.outcome);
      const end = (e: Entrant, scoreUsd: number, by: number, o: Played['outcome']): Played['a'] => {
        const before = e.rating;
        e.rating += by;
        e.played += 1;
        if (o === 'win') e.won += 1;
        else if (o === 'loss') e.lost += 1;
        else e.drawn += 1;
        return {
          name: e.name,
          house: e.house,
          playerId: e.playerId,
          fund: e.fund,
          scoreUsd,
          before,
          after: e.rating,
        };
      };
      const match: Played = {
        id: `m${matches.length + 1}`,
        levelId: level.id,
        at: Date.now(),
        a: end(mine, played.youUsd, moved, played.outcome),
        b: end(other, played.themUsd, -moved, flip(played.outcome)),
        outcome: played.outcome,
        legs: played.legs,
      };
      matches.push(match);
      const result: MatchResult = {
        ...summary(match, true),
        legs: match.legs,
        replay: { you: match.a.fund, them: match.b.fund },
      };
      return json(result);
    }
    return refuse(404, 'There is no such page.');
  };

  // ── The browser's side: its cookies go in with the request, and the answer's are kept ──
  await context.route('**/api/ladder/**', async (route) => {
    const sent = route.request();
    const url = sent.url();
    const jar = await context.cookies(url);
    const res = await serve(
      new Request(url, {
        method: sent.method(),
        headers: {
          'content-type': 'application/json',
          cookie: jar.map((c) => `${c.name}=${c.value}`).join('; '),
        },
        body: sent.method() === 'GET' ? undefined : (sent.postData() ?? ''),
      }),
    );
    for (const line of res.headers.getSetCookie()) {
      const [pair = '', ...attrs] = line.split(';').map((part) => part.trim());
      const cut = pair.indexOf('=');
      const name = pair.slice(0, cut);
      const value = pair.slice(cut + 1);
      const attr = (key: string) =>
        attrs.find((a) => a.toLowerCase().startsWith(`${key}=`))?.slice(key.length + 1);
      if (value === '' || attr('max-age') === '0') await context.clearCookies({ name });
      else
        await context.addCookies([
          {
            name,
            value,
            domain: new URL(url).hostname,
            path: attr('path') ?? '/',
            httpOnly: attrs.some((a) => a.toLowerCase() === 'httponly'),
            sameSite: 'Lax',
          },
        ]);
    }
    await route.fulfill({ status: res.status, contentType: 'application/json', body: await res.text() });
  });
}
