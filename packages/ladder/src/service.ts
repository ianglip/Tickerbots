/**
 * The competitive service: callsigns, each player's bot in each arena, ranked matches and the tables.
 *
 * It is one function, `handleLadder`, that takes a web Request and answers a web Response, over a
 * small SQLite interface. The alpha's Worker runs it inside a Durable Object (apps/alpha), the tests
 * run it on Node's own SQLite, and both get the same behaviour. The routes and the shapes of the
 * answers are in types.ts.
 *
 * What it trusts: nothing a browser sends. A fund is parsed and held to its arena's rules before it is
 * kept (rules.ts, checkFund), and the service plays every match itself. Ratings only ever change here.
 *
 * Signing in is a callsign and a sign-in code. The code is made here, shown once, and kept only as a
 * hash, like the session token in the browser's cookie. The service holds no passwords and no email
 * addresses, and no network addresses either: the limits on new callsigns and on wrong codes count
 * under a hash of the caller's address and a secret of the service's own (`fromOf`).
 *
 * What it keeps of a player can be taken away again by that player: a bot withdrawn from an arena
 * (`withdraw`), or the callsign and everything under it deleted (`remove`).
 *
 * Everything that waits (reading the body, hashing) happens before the database is touched, and the
 * database work of one request then runs without a pause. A Durable Object handles one such stretch
 * at a time, so two requests can never interleave their reads and writes. The one read that comes
 * before a wait is the service's secret, which is written once and never changes.
 */
import { LEVEL_BY_ID, type LevelDef, type Loadout } from '@tb/content';
import { houseBots } from './house.ts';
import {
  checkFund,
  cleanName,
  eloChange,
  LADDER_LEVELS,
  ladderLevel,
  matchDays,
  nameKey,
  playMatch,
  START_RATING,
  ticketsOf,
} from './rules.ts';
import {
  type ArenaBoard,
  type ArenaRow,
  type JoinResult,
  type LadderError,
  type LadderState,
  type MatchResult,
  type MatchSide,
  type MatchSummary,
  type OverallRow,
  type Player,
  SESSION_DAYS,
} from './types.ts';

type Value = string | number | null;

/** The one thing the service needs from a database: run a statement, get its rows. `?` binds in order. */
export interface Sql {
  all<T = Record<string, Value>>(sql: string, ...params: Value[]): T[];
}

export interface LadderDeps {
  sql: Sql;
  /** Epoch milliseconds. */
  now(): number;
  /**
   * The caller's network address, for the limits on new callsigns and sign-in tries. It is hashed
   * with the service's secret before anything is counted, and is never kept or sent.
   */
  ip: string;
  /** Random bytes (default: Web Crypto). A test may make them predictable. */
  random?(n: number): Uint8Array;
}

// ── Limits ──

const BODY_MAX = 256 * 1024;
const DAY_MS = 86_400_000;
/** New callsigns from one address in a day, and callsigns in all. */
const JOINS_PER_DAY = 6;
const PLAYERS_MAX = 2_000;
/** Wrong sign-in codes from one address in a day. */
const SIGNIN_TRIES_PER_DAY = 30;
/** A player's matches: the pause between two, and how many in a day. */
const PLAY_GAP_MS = 2_000;
const PLAYS_PER_DAY = 400;
/**
 * Bots a player may withdraw in a day: enough to leave every arena twice, however many arenas there
 * are. A bot entered again starts at the starting rating, so without a limit a rating could be reset
 * as often as it fell.
 */
const WITHDRAWALS_PER_DAY = 2 * LADDER_LEVELS.length;
/** Rows of a table that are sent. */
const ROWS = 25;
const RECENT = 12;
/** A person is a fair match within this many rating points. */
const NEAR = 300;
const COOKIE = 'tb_ladder';
/**
 * What a match keeps in place of a player's id once their bot is withdrawn or their callsign deleted.
 * No player has this id, so nothing ties the match to them any more.
 */
const GONE = '-';
/** The name such a match shows for that side. No player may take it as a callsign. */
const GONE_NAME = 'a withdrawn bot';

class Refusal extends Error {
  readonly status: number;
  readonly problems?: string[];
  constructor(status: number, message: string, problems?: string[]) {
    super(message);
    this.status = status;
    this.problems = problems;
  }
}

// ── The tables ──

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS players (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     key TEXT NOT NULL UNIQUE,
     house INTEGER NOT NULL DEFAULT 0,
     code_hash TEXT UNIQUE,
     created INTEGER NOT NULL,
     last_play INTEGER NOT NULL DEFAULT 0,
     play_day INTEGER NOT NULL DEFAULT 0,
     plays INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS sessions (
     token_hash TEXT PRIMARY KEY,
     player TEXT NOT NULL,
     created INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS entries (
     level TEXT NOT NULL,
     player TEXT NOT NULL,
     fund TEXT NOT NULL,
     tickets INTEGER NOT NULL,
     entered INTEGER NOT NULL,
     rating INTEGER NOT NULL,
     played INTEGER NOT NULL DEFAULT 0,
     won INTEGER NOT NULL DEFAULT 0,
     lost INTEGER NOT NULL DEFAULT 0,
     drawn INTEGER NOT NULL DEFAULT 0,
     last_opp TEXT,
     PRIMARY KEY (level, player)
   )`,
  `CREATE TABLE IF NOT EXISTS matches (
     n INTEGER PRIMARY KEY,
     id TEXT NOT NULL UNIQUE,
     level TEXT NOT NULL,
     at INTEGER NOT NULL,
     a TEXT NOT NULL,
     b TEXT NOT NULL,
     a_usd INTEGER NOT NULL,
     b_usd INTEGER NOT NULL,
     a_before INTEGER NOT NULL,
     a_after INTEGER NOT NULL,
     b_before INTEGER NOT NULL,
     b_after INTEGER NOT NULL,
     outcome TEXT NOT NULL
   )`,
  'CREATE INDEX IF NOT EXISTS matches_a ON matches (a, n)',
  'CREATE INDEX IF NOT EXISTS matches_b ON matches (b, n)',
  `CREATE TABLE IF NOT EXISTS hits (
     key TEXT NOT NULL,
     day INTEGER NOT NULL,
     n INTEGER NOT NULL,
     PRIMARY KEY (key, day)
   )`,
  // The service's own: its secret (saltOf). Nothing here is a player's, and no route sends it.
  `CREATE TABLE IF NOT EXISTS meta (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   )`,
];

/**
 * Make the tables, and enter the house bots: every arena has some from the start, so a new player
 * always has someone to play. Run it once when the service starts. It is safe to run again: a house
 * bot keeps its rating, and takes its fund from the game's current version.
 */
export function prepare(sql: Sql, now: number): void {
  for (const statement of SCHEMA) sql.all(statement);
  // An earlier version counted its limits under the network address itself ("join:203.0.113.7").
  // Those counts go: nothing here keeps an address.
  sql.all("DELETE FROM hits WHERE key LIKE 'join:%' OR key LIKE 'signin:%'");
  for (const id of LADDER_LEVELS) {
    const level = LEVEL_BY_ID.get(id)!;
    for (const bot of houseBots(level)) {
      const player = `house:${nameKey(bot.name)}`;
      sql.all(
        'INSERT INTO players (id, name, key, house, created) VALUES (?, ?, ?, 1, ?) ON CONFLICT (id) DO NOTHING',
        player,
        bot.name,
        nameKey(bot.name),
        now,
      );
      const fund = JSON.stringify(bot.fund);
      sql.all(
        `INSERT INTO entries (level, player, fund, tickets, entered, rating) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (level, player) DO UPDATE SET fund = excluded.fund, tickets = excluded.tickets`,
        id,
        player,
        fund,
        ticketsOf(bot.fund),
        now,
        START_RATING,
      );
    }
  }
}

// ── Small tools ──

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function bytes(deps: LadderDeps, n: number): Uint8Array {
  return deps.random ? deps.random(n) : crypto.getRandomValues(new Uint8Array(n));
}

function hex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

async function sha256(text: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}

/** A sign-in code: 20 characters that are hard to misread, in four groups. About 100 bits. */
function newCode(deps: LadderDeps): string {
  const chars = Array.from(bytes(deps, 20), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]!);
  return [0, 5, 10, 15].map((k) => chars.slice(k, k + 5).join('')).join('-');
}

/** A code as it is hashed: capitals and digits only, however it was typed or pasted. */
function codeKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const key = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return key.length === 20 ? key : null;
}

function cookieOf(req: Request): string | null {
  const header = req.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === COOKIE) return rest.join('=') || null;
  }
  return null;
}

function setCookie(req: Request, token: string | null): string {
  const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
  const life = token === null ? 0 : SESSION_DAYS * 86_400;
  return `${COOKIE}=${token ?? ''}; Path=/api/ladder; HttpOnly; SameSite=Strict; Max-Age=${life}${secure}`;
}

function json(body: unknown, status = 200, cookie?: string): Response {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  if (cookie) headers.set('set-cookie', cookie);
  return new Response(JSON.stringify(body), { status, headers });
}

/**
 * A request that changes something must come from the game's own page: JSON, which another site cannot
 * send without the browser asking first, and from this origin. The session cookie is SameSite=Strict
 * as well.
 */
function guardPost(req: Request): void {
  if (!/^application\/json\b/i.test(req.headers.get('content-type') ?? ''))
    throw new Refusal(415, 'Send JSON.');
  const origin = req.headers.get('origin');
  const site = req.headers.get('sec-fetch-site');
  if ((origin !== null && origin !== new URL(req.url).origin) || (site !== null && site === 'cross-site'))
    throw new Refusal(403, 'This service only answers the game’s own page.');
}

async function bodyOf(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (text.length > BODY_MAX) throw new Refusal(413, 'That is too much to send.');
  try {
    const parsed: unknown = text === '' ? {} : JSON.parse(text);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed))
      return parsed as Record<string, unknown>;
  } catch {
    // Falls through to the refusal.
  }
  throw new Refusal(400, 'Send a JSON object.');
}

/**
 * The service's secret: 32 random bytes, made the first time it is needed and kept in the service's own
 * database. It is mixed into the hash of a network address, so that the hash says nothing to anyone
 * who does not hold it. No route sends it.
 */
function saltOf(deps: LadderDeps): string {
  const { sql } = deps;
  const read = () => sql.all<{ value: string }>("SELECT value FROM meta WHERE key = 'salt'")[0]?.value;
  const kept = read();
  if (kept !== undefined) return kept;
  sql.all(
    "INSERT INTO meta (key, value) VALUES ('salt', ?) ON CONFLICT (key) DO NOTHING",
    hex(bytes(deps, 32)),
  );
  return read()!;
}

/**
 * Where a request comes from, as the limits count it: a hash of the caller's network address and the
 * service's secret. The same address always gives the same hash, so the limits hold as they would on
 * the address, and the address itself is never written down.
 */
async function fromOf(deps: LadderDeps): Promise<string> {
  return sha256(`${saltOf(deps)}:${deps.ip}`);
}

/**
 * Remove the counts of days gone by. A count is kept for its own day and the day after: the page's
 * note on what is kept says two days. It runs whenever something is counted and whenever the tables
 * are read, so no count outlives that while the game is in use.
 */
function expire(sql: Sql, now: number): void {
  sql.all('DELETE FROM hits WHERE day < ?', Math.floor(now / DAY_MS) - 1);
}

/** Count one more of something today, and say whether that is still within the limit. */
function allow(sql: Sql, key: string, now: number, limit: number): boolean {
  const day = Math.floor(now / DAY_MS);
  const [row] = sql.all<{ n: number }>(
    `INSERT INTO hits (key, day, n) VALUES (?, ?, 1)
     ON CONFLICT (key, day) DO UPDATE SET n = n + 1 RETURNING n`,
    key,
    day,
  );
  expire(sql, now);
  return (row?.n ?? 1) <= limit;
}

// ── Reading the tables ──

interface PlayerRow {
  id: string;
  name: string;
  house: number;
  last_play: number;
  play_day: number;
  plays: number;
}

interface EntryRow {
  level: string;
  player: string;
  name: string;
  house: number;
  fund: string;
  tickets: number;
  entered: number;
  rating: number;
  played: number;
  won: number;
  lost: number;
  drawn: number;
  last_opp: string | null;
}

const ENTRY_COLUMNS = `e.level, e.player, p.name, p.house, e.fund, e.tickets, e.entered, e.rating, e.played,
  e.won, e.lost, e.drawn, e.last_opp`;
/** A table's order: rating, then the bot that has proved it over more matches, then the older entry. */
const TABLE_ORDER = 'e.rating DESC, e.played DESC, e.entered ASC, e.player ASC';

function playerOf(sql: Sql, tokenHash: string | null, now: number): PlayerRow | null {
  if (!tokenHash) return null;
  const [row] = sql.all<PlayerRow>(
    `SELECT p.id, p.name, p.house, p.last_play, p.play_day, p.plays
       FROM sessions s JOIN players p ON p.id = s.player
      WHERE s.token_hash = ? AND s.created > ?`,
    tokenHash,
    now - SESSION_DAYS * DAY_MS,
  );
  return row ?? null;
}

function entriesOf(sql: Sql, level: string): EntryRow[] {
  return sql.all<EntryRow>(
    `SELECT ${ENTRY_COLUMNS} FROM entries e JOIN players p ON p.id = e.player
      WHERE e.level = ? ORDER BY ${TABLE_ORDER}`,
    level,
  );
}

function boardOf(rows: readonly EntryRow[], levelId: string, me: PlayerRow | null): ArenaBoard {
  const line = (e: EntryRow, k: number): ArenaRow => ({
    rank: k + 1,
    name: e.name,
    you: e.player === me?.id,
    house: e.house === 1,
    rating: e.rating,
    played: e.played,
    won: e.won,
    lost: e.lost,
    drawn: e.drawn,
  });
  const at = me ? rows.findIndex((e) => e.player === me.id) : -1;
  const mine = at >= 0 ? rows[at]! : null;
  const shown = rows.slice(0, ROWS).map(line);
  if (mine && at >= ROWS) shown.push(line(mine, at));
  return {
    levelId,
    entrants: rows.length,
    rows: shown,
    mine: mine && {
      rating: mine.rating,
      rank: at + 1,
      played: mine.played,
      won: mine.won,
      lost: mine.lost,
      drawn: mine.drawn,
      tickets: mine.tickets,
      enteredAt: mine.entered,
    },
  };
}

function overallOf(sql: Sql, me: PlayerRow | null): OverallRow[] {
  const rows = sql.all<{ player: string; name: string; points: number; arenas: number; best: number }>(
    `SELECT e.player, p.name, SUM(MAX(0, e.rating - ?)) AS points, COUNT(*) AS arenas, MAX(e.rating) AS best
       FROM entries e JOIN players p ON p.id = e.player
      WHERE p.house = 0
      GROUP BY e.player
      ORDER BY points DESC, best DESC, p.created ASC, e.player ASC`,
    START_RATING,
  );
  const line = (r: (typeof rows)[number], k: number): OverallRow => ({
    rank: k + 1,
    name: r.name,
    you: r.player === me?.id,
    points: r.points,
    arenas: r.arenas,
    best: r.best,
  });
  const shown = rows.slice(0, ROWS).map(line);
  const at = me ? rows.findIndex((r) => r.player === me.id) : -1;
  if (at >= ROWS) shown.push(line(rows[at]!, at));
  return shown;
}

interface MatchRow {
  id: string;
  level: string;
  at: number;
  a: string;
  b: string;
  /** Null for a side whose bot was withdrawn or whose callsign was deleted. */
  a_name: string | null;
  b_name: string | null;
  a_house: number | null;
  b_house: number | null;
  a_usd: number;
  b_usd: number;
  a_before: number;
  a_after: number;
  b_before: number;
  b_after: number;
  outcome: 'win' | 'loss' | 'draw';
}

/** A match as `me` sees it. `outcome` is kept from the side of `a`, the player who asked for it. */
function summaryOf(m: MatchRow, me: string): MatchSummary {
  const side = (
    name: string | null,
    house: number | null,
    scoreUsd: number,
    before: number,
    after: number,
  ): MatchSide =>
    name === null
      ? { name: GONE_NAME, house: false, scoreUsd, before, after, withdrawn: true }
      : { name, house: house === 1, scoreUsd, before, after };
  const a = side(m.a_name, m.a_house, m.a_usd, m.a_before, m.a_after);
  const b = side(m.b_name, m.b_house, m.b_usd, m.b_before, m.b_after);
  const mine = m.a === me;
  const flipped = m.outcome === 'win' ? 'loss' : m.outcome === 'loss' ? 'win' : 'draw';
  return {
    id: m.id,
    levelId: m.level,
    at: m.at,
    you: mine ? a : b,
    them: mine ? b : a,
    outcome: mine ? m.outcome : flipped,
    challenger: mine,
  };
}

function recentOf(sql: Sql, me: PlayerRow | null): MatchSummary[] {
  if (!me) return [];
  return sql
    .all<MatchRow>(
      `SELECT m.id, m.level, m.at, m.a, m.b, pa.name AS a_name, pb.name AS b_name, pa.house AS a_house,
              pb.house AS b_house, m.a_usd, m.b_usd, m.a_before, m.a_after, m.b_before, m.b_after, m.outcome
         FROM matches m LEFT JOIN players pa ON pa.id = m.a LEFT JOIN players pb ON pb.id = m.b
        WHERE m.a = ? OR m.b = ?
        ORDER BY m.n DESC LIMIT ?`,
      me.id,
      me.id,
      RECENT,
    )
    .map((m) => summaryOf(m, me.id));
}

function stateOf(sql: Sql, me: PlayerRow | null): LadderState {
  const all = sql.all<EntryRow>(
    `SELECT ${ENTRY_COLUMNS} FROM entries e JOIN players p ON p.id = e.player ORDER BY ${TABLE_ORDER}`,
  );
  const byLevel = new Map<string, EntryRow[]>();
  for (const e of all) {
    const list = byLevel.get(e.level);
    if (list) list.push(e);
    else byLevel.set(e.level, [e]);
  }
  return {
    me: me && { id: me.id, name: me.name },
    arenas: LADDER_LEVELS.map((id) => boardOf(byLevel.get(id) ?? [], id, me)),
    overall: overallOf(sql, me),
    recent: recentOf(sql, me),
  };
}

// ── Matchmaking ──

/**
 * Who a player meets next: another person's bot rated near their own when there is one, else a house
 * bot. Never the bot they have just played, when there is anyone else, and among the closest few it
 * is a draw of the cards.
 */
function opponentFor(rows: readonly EntryRow[], mine: EntryRow, deps: LadderDeps): EntryRow | null {
  const others = rows.filter((e) => e.player !== mine.player);
  if (others.length === 0) return null;
  const fresh = others.filter((e) => e.player !== mine.last_opp);
  const from = fresh.length > 0 ? fresh : others;
  const gap = (e: EntryRow) => Math.abs(e.rating - mine.rating);
  const people = from.filter((e) => e.house === 0 && gap(e) <= NEAR);
  const pool = (people.length > 0 ? people : from).slice().sort((x, y) => gap(x) - gap(y));
  const closest = pool.slice(0, 3);
  return closest[bytes(deps, 1)[0]! % closest.length]!;
}

// ── The routes ──

function needPlayer(me: PlayerRow | null): PlayerRow {
  if (!me) throw new Refusal(401, 'Join with a callsign first.');
  return me;
}

function needLevel(body: Record<string, unknown>): LevelDef {
  const level = ladderLevel(body.levelId);
  if (!level) throw new Refusal(400, 'There is no such arena.');
  return level;
}

async function join(req: Request, deps: LadderDeps): Promise<Response> {
  const body = await bodyOf(req);
  const cleaned = cleanName(body.name);
  if ('error' in cleaned) throw new Refusal(400, cleaned.error);
  const code = newCode(deps);
  const token = hex(bytes(deps, 32));
  const [codeHash, tokenHash, from] = await Promise.all([
    sha256(codeKey(code)!),
    sha256(token),
    fromOf(deps),
  ]);
  const { sql } = deps;
  const now = deps.now();
  const key = nameKey(cleaned.name);
  if (key === nameKey(GONE_NAME) || sql.all('SELECT 1 FROM players WHERE key = ?', key).length > 0)
    throw new Refusal(409, 'That callsign is taken. Choose another.');
  const [count] = sql.all<{ n: number }>('SELECT COUNT(*) AS n FROM players WHERE house = 0');
  if ((count?.n ?? 0) >= PLAYERS_MAX) throw new Refusal(503, 'The alpha is full for now. Try again later.');
  if (!allow(sql, `join#${from}`, now, JOINS_PER_DAY))
    throw new Refusal(429, 'Too many new callsigns from here today. Try again tomorrow.');
  const player: Player = { id: hex(bytes(deps, 12)), name: cleaned.name };
  sql.all(
    'INSERT INTO players (id, name, key, house, code_hash, created) VALUES (?, ?, ?, 0, ?, ?)',
    player.id,
    player.name,
    key,
    codeHash,
    now,
  );
  sql.all('INSERT INTO sessions (token_hash, player, created) VALUES (?, ?, ?)', tokenHash, player.id, now);
  return json({ player, code } satisfies JoinResult, 200, setCookie(req, token));
}

async function signIn(req: Request, deps: LadderDeps): Promise<Response> {
  const body = await bodyOf(req);
  const key = codeKey(body.code);
  const token = hex(bytes(deps, 32));
  const [codeHash, tokenHash, from] = await Promise.all([
    key ? sha256(key) : null,
    sha256(token),
    fromOf(deps),
  ]);
  const { sql } = deps;
  const now = deps.now();
  const [row] = codeHash
    ? sql.all<{ id: string; name: string }>(
        'SELECT id, name FROM players WHERE code_hash = ? AND house = 0',
        codeHash,
      )
    : [];
  if (!row) {
    if (!allow(sql, `signin#${from}`, now, SIGNIN_TRIES_PER_DAY))
      throw new Refusal(429, 'Too many tries from here today. Try again tomorrow.');
    throw new Refusal(401, 'That is not a sign-in code this game knows. Check it and try again.');
  }
  sql.all('DELETE FROM sessions WHERE created < ?', now - SESSION_DAYS * DAY_MS);
  sql.all('INSERT INTO sessions (token_hash, player, created) VALUES (?, ?, ?)', tokenHash, row.id, now);
  return json({ player: { id: row.id, name: row.name } satisfies Player }, 200, setCookie(req, token));
}

function signOut(req: Request, deps: LadderDeps, tokenHash: string | null): Response {
  if (tokenHash) deps.sql.all('DELETE FROM sessions WHERE token_hash = ?', tokenHash);
  return json({ ok: true }, 200, setCookie(req, null));
}

/** A new sign-in code. The old one stops working, and so does every other browser's session. */
async function recode(deps: LadderDeps, tokenHash: string | null): Promise<Response> {
  const code = newCode(deps);
  const codeHash = await sha256(codeKey(code)!);
  const { sql } = deps;
  const me = needPlayer(playerOf(sql, tokenHash, deps.now()));
  sql.all('UPDATE players SET code_hash = ? WHERE id = ?', codeHash, me.id);
  sql.all('DELETE FROM sessions WHERE player = ? AND token_hash <> ?', me.id, tokenHash);
  return json({ code });
}

async function enter(req: Request, deps: LadderDeps, tokenHash: string | null): Promise<Response> {
  const body = await bodyOf(req);
  const { sql } = deps;
  const now = deps.now();
  const me = needPlayer(playerOf(sql, tokenHash, now));
  const level = needLevel(body);
  const check = checkFund(level, body.fund);
  if (!check.fund) throw new Refusal(400, 'That bot cannot be entered here yet.', check.problems);
  // A new bot takes over the rating and the record its player has in this arena.
  sql.all(
    `INSERT INTO entries (level, player, fund, tickets, entered, rating) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (level, player) DO UPDATE
       SET fund = excluded.fund, tickets = excluded.tickets, entered = excluded.entered`,
    level.id,
    me.id,
    JSON.stringify(check.fund),
    ticketsOf(check.fund),
    now,
    START_RATING,
  );
  return json({ arena: boardOf(entriesOf(sql, level.id), level.id, me) });
}

/**
 * Take a player's bot out of one arena, or out of every arena (`level` null). Its entry goes, and with
 * it its place on the table, its rating and its record there. In the matches it played, the player's
 * id is replaced: the other side keeps such a match in its list, against "a withdrawn bot", and
 * nothing ties it to the callsign any more. A match that no player is left in is removed, but for the
 * newest one: the next match's number, which chooses its practice days, is one more than the last.
 */
function forget(sql: Sql, player: string, level: string | null): void {
  const there = level === null ? '' : ' AND level = ?';
  const args = level === null ? [player] : [player, level];
  sql.all(`UPDATE matches SET a = ? WHERE a = ?${there}`, GONE, ...args);
  sql.all(`UPDATE matches SET b = ? WHERE b = ?${there}`, GONE, ...args);
  sql.all(`DELETE FROM entries WHERE player = ?${there}`, ...args);
  sql.all(`UPDATE entries SET last_opp = NULL WHERE last_opp = ?${there}`, ...args);
  sql.all(
    `DELETE FROM matches
      WHERE n < (SELECT MAX(n) FROM matches)
        AND a NOT IN (SELECT id FROM players WHERE house = 0)
        AND b NOT IN (SELECT id FROM players WHERE house = 0)`,
  );
}

/** Withdraw the player's bot from an arena. A bot entered there later starts again. */
async function withdraw(req: Request, deps: LadderDeps, tokenHash: string | null): Promise<Response> {
  const body = await bodyOf(req);
  const { sql } = deps;
  const now = deps.now();
  const me = needPlayer(playerOf(sql, tokenHash, now));
  const level = needLevel(body);
  if (sql.all('SELECT 1 FROM entries WHERE level = ? AND player = ?', level.id, me.id).length === 0)
    throw new Refusal(409, 'You have no bot in this arena.');
  if (!allow(sql, `withdraw#${me.id}`, now, WITHDRAWALS_PER_DAY))
    throw new Refusal(429, 'That is every withdrawal for today. They come back at midnight UTC.');
  forget(sql, me.id, level.id);
  return json({ arena: boardOf(entriesOf(sql, level.id), level.id, me) });
}

/**
 * Delete the player's callsign and everything kept under it: every bot, the sign-in code's hash and
 * every session. It cannot be undone. The request names the callsign it means, so a page that shows
 * one callsign can never delete another that a second tab signed in as since.
 */
async function remove(req: Request, deps: LadderDeps, tokenHash: string | null): Promise<Response> {
  const body = await bodyOf(req);
  const { sql } = deps;
  const me = needPlayer(playerOf(sql, tokenHash, deps.now()));
  // A house bot has no sign-in code, so no session is ever one's. Were there one, it would delete nothing.
  if (me.house === 1) throw new Refusal(403, 'That callsign is the game’s own.');
  if (typeof body.name !== 'string' || nameKey(body.name) !== nameKey(me.name))
    throw new Refusal(409, 'That is not the callsign this browser is signed in as. Nothing was deleted.');
  forget(sql, me.id, null);
  sql.all('DELETE FROM sessions WHERE player = ?', me.id);
  sql.all('DELETE FROM hits WHERE key = ?', `withdraw#${me.id}`);
  sql.all('DELETE FROM players WHERE id = ? AND house = 0', me.id);
  return json({ ok: true }, 200, setCookie(req, null));
}

async function play(req: Request, deps: LadderDeps, tokenHash: string | null): Promise<Response> {
  const body = await bodyOf(req);
  const { sql } = deps;
  const now = deps.now();
  const me = needPlayer(playerOf(sql, tokenHash, now));
  const level = needLevel(body);
  const rows = entriesOf(sql, level.id);
  const mine = rows.find((e) => e.player === me.id);
  if (!mine) throw new Refusal(409, 'Enter a bot in this arena first.');
  if (now - me.last_play < PLAY_GAP_MS) throw new Refusal(429, 'One match at a time. Try again in a moment.');
  const day = Math.floor(now / DAY_MS);
  const playsToday = me.play_day === day ? me.plays : 0;
  if (playsToday >= PLAYS_PER_DAY)
    throw new Refusal(429, 'That is every ranked match for today. They come back at midnight UTC.');
  const them = opponentFor(rows, mine, deps);
  if (!them) throw new Refusal(409, 'Nobody else has a bot in this arena yet.');

  const [last] = sql.all<{ n: number }>('SELECT COALESCE(MAX(n), 0) AS n FROM matches');
  const n = (last?.n ?? 0) + 1;
  const myFund = JSON.parse(mine.fund) as Loadout;
  const theirFund = JSON.parse(them.fund) as Loadout;
  const played = playMatch(
    level,
    { name: mine.name, fund: myFund },
    { name: them.name, fund: theirFund },
    matchDays(n),
  );
  const change = eloChange(mine.rating, them.rating, played.outcome);
  const tally = (who: EntryRow, delta: number, result: 'win' | 'loss' | 'draw', opp: string) =>
    sql.all(
      `UPDATE entries SET rating = ?, played = played + 1, won = won + ?, lost = lost + ?, drawn = drawn + ?,
              last_opp = ?
        WHERE level = ? AND player = ?`,
      who.rating + delta,
      result === 'win' ? 1 : 0,
      result === 'loss' ? 1 : 0,
      result === 'draw' ? 1 : 0,
      opp,
      level.id,
      who.player,
    );
  const theirs = played.outcome === 'win' ? 'loss' : played.outcome === 'loss' ? 'win' : 'draw';
  tally(mine, change, played.outcome, them.player);
  tally(them, -change, theirs, mine.player);
  const id = `m${n.toString(36)}${hex(bytes(deps, 4))}`;
  sql.all(
    `INSERT INTO matches (n, id, level, at, a, b, a_usd, b_usd, a_before, a_after, b_before, b_after, outcome)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    n,
    id,
    level.id,
    now,
    mine.player,
    them.player,
    played.youUsd,
    played.themUsd,
    mine.rating,
    mine.rating + change,
    them.rating,
    them.rating - change,
    played.outcome,
  );
  sql.all(
    'UPDATE players SET last_play = ?, play_day = ?, plays = ? WHERE id = ?',
    now,
    day,
    playsToday + 1,
    me.id,
  );
  const result: MatchResult = {
    id,
    levelId: level.id,
    at: now,
    you: {
      name: mine.name,
      house: false,
      scoreUsd: played.youUsd,
      before: mine.rating,
      after: mine.rating + change,
    },
    them: {
      name: them.name,
      house: them.house === 1,
      scoreUsd: played.themUsd,
      before: them.rating,
      after: them.rating - change,
    },
    outcome: played.outcome,
    challenger: true,
    legs: played.legs,
    replay: { you: myFund, them: theirFund },
  };
  return json(result);
}

/** Answer one request to /api/ladder/*. Anything else is "not found". */
export async function handleLadder(req: Request, deps: LadderDeps): Promise<Response> {
  const route = new URL(req.url).pathname.replace(/^.*\/api\/ladder/, '');
  try {
    const cookie = cookieOf(req);
    const tokenHash = cookie ? await sha256(cookie) : null;
    if (req.method === 'GET' && route === '/state') {
      const now = deps.now();
      expire(deps.sql, now);
      return json(stateOf(deps.sql, playerOf(deps.sql, tokenHash, now)));
    }
    if (req.method !== 'POST') throw new Refusal(404, 'There is nothing here.');
    guardPost(req);
    switch (route) {
      case '/join':
        return await join(req, deps);
      case '/signin':
        return await signIn(req, deps);
      case '/signout':
        return signOut(req, deps, tokenHash);
      case '/code':
        return await recode(deps, tokenHash);
      case '/enter':
        return await enter(req, deps, tokenHash);
      case '/withdraw':
        return await withdraw(req, deps, tokenHash);
      case '/delete':
        return await remove(req, deps, tokenHash);
      case '/play':
        return await play(req, deps, tokenHash);
      default:
        throw new Refusal(404, 'There is nothing here.');
    }
  } catch (err) {
    if (err instanceof Refusal)
      return json({ error: err.message, problems: err.problems } satisfies LadderError, err.status);
    // What went wrong stays in the service's own log, not in the answer.
    console.error('[ladder]', err);
    return json({ error: 'Something went wrong on the game’s side. Try again.' } satisfies LadderError, 500);
  }
}
