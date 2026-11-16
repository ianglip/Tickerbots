/**
 * Competitive play on the page's side: the client of the service against a stand-in for `fetch`, the
 * plain words the screen is written in, the words the glossary gained, and what a ranked day in the
 * pit does to the game's state. No service is called.
 */
import { LEVEL_BY_ID, type StarResult, starterLoadout } from '@tb/content';
import {
  checkFund,
  K_FACTOR,
  type LadderState,
  MATCH_DAYS,
  type MatchLeg,
  type MatchResult,
  type MatchSummary,
  START_RATING,
} from '@tb/ladder';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GLOSSARY } from '../src/analyst/glossary.ts';
import { splitTerms } from '../src/analyst/terms.ts';
import {
  deleteCallsign,
  enter,
  failureText,
  getState,
  join,
  LadderFailure,
  newCode,
  play,
  signIn,
  signOut,
  UNREACHABLE,
  unreachable,
  withdraw,
} from '../src/ladder/api.ts';
import { enteredMark, forgetEntered, rememberEntered } from '../src/ladder/entered.ts';
import {
  ago,
  botLines,
  change,
  classesOf,
  daysOf,
  fundMark,
  leaderOf,
  nth,
  outcomeWords,
  plainProblem,
  plainProblems,
  ratingChange,
  recentWords,
  themOf,
  whole,
} from '../src/ladder/words.ts';
import type { RunView } from '../src/sim/types.ts';
import { useStore } from '../src/store.ts';

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const L1 = LEVEL_BY_ID.get('L1')!;
const L9 = LEVEL_BY_ID.get('L9')!;

const side = (name: string, before: number, after: number, scoreUsd = 0, house = false) => ({
  name,
  house,
  scoreUsd,
  before,
  after,
});

const summary = (over: Partial<MatchSummary> = {}): MatchSummary => ({
  id: 'm1',
  levelId: 'L4',
  at: 1_000,
  you: side('Test Pilot', 1200, 1212, 900),
  them: side('mara_k', 1200, 1188, -40, true),
  outcome: 'win',
  challenger: true,
  ...over,
});

const LEGS: MatchLeg[] = [
  { variant: 70_003, home: true, youUsd: 10, themUsd: 5 },
  { variant: 70_003, home: false, youUsd: 11, themUsd: 6 },
  { variant: 70_004, home: true, youUsd: -3, themUsd: 2 },
  { variant: 70_004, home: false, youUsd: -4, themUsd: 1 },
  { variant: 70_005, home: true, youUsd: 0, themUsd: 0 },
  { variant: 70_005, home: false, youUsd: 7, themUsd: 7 },
];

/* ── The client ────────────────────────────────────────────── */

interface Call {
  url: string;
  init?: RequestInit;
}

let calls: Call[] = [];

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Answer the next calls to `fetch` with these, in order. An Error is a request that never arrived. */
function answer(...replies: (Response | Error)[]): void {
  const queue = [...replies];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const next = queue.shift();
    if (!next) throw new Error('no answer queued');
    if (next instanceof Error) throw next;
    return next;
  });
}

const sent = (k = 0): unknown => JSON.parse(String(calls[k]!.init!.body));

/** The failure a call ends in. */
async function failure(call: Promise<unknown>): Promise<LadderFailure> {
  try {
    await call;
  } catch (err) {
    expect(err).toBeInstanceOf(LadderFailure);
    return err as LadderFailure;
  }
  throw new Error('the call did not fail');
}

const EMPTY: LadderState = { me: null, arenas: [], overall: [], recent: [] };

beforeEach(() => {
  calls = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the client of the competitive service', () => {
  it('asks every route of the contract, at this page’s own address', async () => {
    const fund = starterLoadout(L1);
    answer(
      json(EMPTY),
      json({ player: { id: 'p1', name: 'Test Pilot' }, code: 'made-up-code' }),
      json({ player: { id: 'p1', name: 'Test Pilot' } }),
      json({ ok: true }),
      json({ code: 'another-made-up-code' }),
      json({ arena: { levelId: 'L1', entrants: 5, rows: [], mine: null } }),
      json({ id: 'm1' }),
      json({ arena: { levelId: 'L1', entrants: 4, rows: [], mine: null } }),
      json({ ok: true }),
    );
    expect(await getState()).toEqual(EMPTY);
    expect((await join('Test Pilot')).code).toBe('made-up-code');
    await signIn('  made-up-code \n');
    await signOut();
    expect((await newCode()).code).toBe('another-made-up-code');
    expect((await enter('L1', fund)).arena.entrants).toBe(5);
    await play('L1');
    expect((await withdraw('L1')).arena.entrants).toBe(4);
    expect(await deleteCallsign('Test Pilot')).toEqual({ ok: true });

    expect(calls.map((c) => `${c.init?.method} ${c.url}`)).toEqual([
      'GET /api/ladder/state',
      'POST /api/ladder/join',
      'POST /api/ladder/signin',
      'POST /api/ladder/signout',
      'POST /api/ladder/code',
      'POST /api/ladder/enter',
      'POST /api/ladder/play',
      'POST /api/ladder/withdraw',
      'POST /api/ladder/delete',
    ]);
    // The session is the service's cookie: every call carries it, and only to this page's own address.
    for (const c of calls) expect(c.init?.credentials).toBe('same-origin');
    expect(calls[0]!.init?.body).toBeUndefined();
    for (const c of calls.slice(1)) {
      expect(new Headers(c.init?.headers).get('content-type')).toBe('application/json');
    }
    expect(sent(1)).toEqual({ name: 'Test Pilot' });
    expect(sent(2)).toEqual({ code: 'made-up-code' });
    expect(sent(3)).toEqual({});
    expect(sent(5)).toEqual({ levelId: 'L1', fund: copy(fund) });
    expect(sent(6)).toEqual({ levelId: 'L1' });
    expect(sent(7)).toEqual({ levelId: 'L1' });
    // A delete names the callsign the page shows, so the service deletes that one or nothing.
    expect(sent(8)).toEqual({ name: 'Test Pilot' });
  });

  it('tells a refusal from the service, with its sentence and its reasons', async () => {
    answer(
      json({ error: 'That bot cannot be entered in this arena.', problems: ['one', 'two', 3] }, 400),
      json({ error: 'That callsign is taken. Choose another.' }, 409),
      json({ error: 'There is no such arena.' }, 404),
    );
    const refused = await failure(enter('L1', starterLoadout(L1)));
    expect(refused.kind).toBe('refused');
    expect(refused.status).toBe(400);
    expect(refused.message).toBe('That bot cannot be entered in this arena.');
    expect(refused.problems).toEqual(['one', 'two']);
    expect(unreachable(refused)).toBe(false);
    expect(failureText(refused)).toBe(refused.message);

    const taken = await failure(join('Test Pilot'));
    expect([taken.kind, taken.message, taken.problems]).toEqual([
      'refused',
      'That callsign is taken. Choose another.',
      [],
    ]);
    // "Not found" with the service's own sentence is the service saying no.
    expect((await failure(play('L99'))).kind).toBe('refused');
  });

  it('tells a service that cannot be reached from one that said no', async () => {
    answer(
      new TypeError('Failed to fetch'),
      // A dev server whose proxy found nothing behind it.
      new Response('', { status: 500 }),
      // Another server answering in its place: "not found", with a page or with nothing to say.
      new Response('<!doctype html><title>Not found</title>', { status: 404 }),
      json({}, 404),
      // A host that serves the game's page for every address it does not know.
      new Response('<!doctype html><title>Tickerbots</title>', { status: 200 }),
      json('ok'),
    );
    for (let k = 0; k < 6; k++) {
      const out = await failure(getState());
      expect(out.kind, `answer ${k}`).toBe('unreachable');
      expect(out.message).toBe(UNREACHABLE);
      expect(unreachable(out)).toBe(true);
    }
    expect(calls).toHaveLength(6);
    // Anything that is not a refusal counts as out of reach, and reads the same.
    expect(unreachable(new Error('boom'))).toBe(true);
    expect(failureText(new Error('boom'))).toBe(UNREACHABLE);
  });
});

/* ── Plain words ───────────────────────────────────────────── */

describe('competitive play in plain words', () => {
  it('writes ratings, changes and places', () => {
    expect(whole(START_RATING)).toBe('1,200');
    expect([change(12), change(-8), change(0), change(-0.4)]).toEqual(['+12', '−8', '0', '0']);
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 103, 111].map(nth)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '22nd',
      '103rd',
      '111th',
    ]);
    expect(ratingChange(side('a', 1200, 1188))).toBe(-12);
  });

  it('says who won, and never calls a house bot a person', () => {
    expect(outcomeWords(summary())).toBe('You beat mara_k');
    expect(outcomeWords(summary({ outcome: 'loss' }))).toBe('mara_k beat you');
    expect(outcomeWords(summary({ outcome: 'draw' }))).toBe('A draw with mara_k');
  });

  it('tells a match the player asked for from one played against their bot', () => {
    expect(recentWords(summary(), 'Sniper')).toBe('You played mara_k in Sniper: you won, +12');
    expect(
      recentWords(
        summary({ challenger: false, outcome: 'loss', you: side('Test Pilot', 1212, 1203) }),
        'Sniper',
      ),
    ).toBe('mara_k played your bot in Sniper: you lost, −9');
    expect(
      recentWords(summary({ outcome: 'draw', you: side('Test Pilot', 1200, 1200) }), 'Ring the Bell'),
    ).toBe('You played mara_k in Ring the Bell: a draw, 0');
  });

  it('calls a side that has left "a withdrawn bot", whatever name it is sent under', () => {
    const gone = { ...side('whatever the service sent', 1188, 1200, 40), withdrawn: true };
    expect(themOf(gone)).toBe('a withdrawn bot');
    expect(themOf(gone, true)).toBe('A withdrawn bot');
    expect(themOf(side('mara_k', 1200, 1188), true)).toBe('mara_k');
    expect(recentWords(summary({ them: gone }), 'Sniper')).toBe(
      'You played a withdrawn bot in Sniper: you won, +12',
    );
    expect(
      recentWords(
        summary({ them: gone, challenger: false, outcome: 'loss', you: side('Test Pilot', 1212, 1200) }),
        'Sniper',
      ),
    ).toBe('A withdrawn bot played your bot in Sniper: you lost, −12');
    expect(outcomeWords(summary({ them: gone }))).toBe('You beat a withdrawn bot');
    expect(outcomeWords(summary({ them: gone, outcome: 'loss' }))).toBe('A withdrawn bot beat you');
    expect(outcomeWords(summary({ them: gone, outcome: 'draw' }))).toBe('A draw with a withdrawn bot');
  });

  it('cuts a match into its days, each with the run the pit can replay', () => {
    const days = daysOf(LEGS);
    expect(days.map((d) => [d.n, d.variant])).toEqual([
      [1, 70_003],
      [2, 70_004],
      [3, 70_005],
    ]);
    expect(days).toHaveLength(MATCH_DAYS);
    for (const d of days) {
      expect(d.home?.home).toBe(true);
      expect(d.away?.home).toBe(false);
      expect(d.home?.variant).toBe(d.variant);
    }
    expect(days[1]!.home).toBe(LEGS[2]);
    expect(daysOf([])).toEqual([]);
    // A run of a day whose other run is missing still makes a day.
    expect(daysOf([LEGS[1]!])).toEqual([{ n: 1, variant: 70_003, home: null, away: LEGS[1] }]);
  });

  it('holds each bot of a fund against the arena’s slot limit', () => {
    expect(botLines(L1, starterLoadout(L1))).toEqual([
      { seat: 'Buy and hold', name: 'Buy and hold', cls: 'scalper', tickets: 2, limit: 6, over: false },
    ]);
    const two = botLines(L9, starterLoadout(L9));
    expect(two.map((b) => [b.seat, b.cls, b.limit, b.over])).toEqual([
      ['Scalper', 'scalper', 16, false],
      ['Maker', 'maker', 16, false],
    ]);
    expect(classesOf(L1)).toBe('Scalper');
    expect(classesOf(L9)).toBe('Scalper and maker');
    expect(classesOf(LEVEL_BY_ID.get('C4')!)).toBe('Two scalpers');

    const big = copy(starterLoadout(L1));
    const pb = big.bots[0]!.playbook;
    for (let k = 0; k < 7; k++) {
      pb.nodes[`x${k}`] = { kind: 'act', a: 'hold', p: {} } as (typeof pb.nodes)[string];
      (pb.nodes[pb.root] as { ch: string[] }).ch.push(`x${k}`);
    }
    expect(botLines(L1, big)[0]).toMatchObject({ tickets: 9, limit: 6, over: true });
    // What the rules say about it, in the player's words.
    expect(plainProblems(checkFund(L1, copy(big)).problems, L1)).toEqual([
      'This bot uses 9 slots. This arena allows 6 for each bot.',
    ]);
  });

  it('puts the rules’ reasons into sentences, naming a bot by its seat', () => {
    expect(plainProblem("Bot 2: 20 nodes is over this format's budget of 16", L9)).toBe(
      'Maker uses 20 slots. This arena allows 16 for each bot.',
    );
    expect(plainProblem('Bot 1: sensor "Signal" is not unlocked yet', L9)).toBe(
      'Scalper: sensor "Signal" is not unlocked yet.',
    );
    expect(plainProblem('this level has no news desk', L1)).toBe('This level has no news desk.');
    expect(plainProblem('Give that reader another model.', L9)).toBe('Give that reader another model.');
    expect(plainProblems(['a', 'a', 'b'], L1)).toEqual(['A.', 'B.']);
  });

  it('finds the top of a table, wherever the player’s own row is', () => {
    const row = (rank: number, name: string) => ({
      rank,
      name,
      you: false,
      house: true,
      rating: 1300 - rank,
      played: 0,
      won: 0,
      lost: 0,
      drawn: 0,
    });
    const board = { levelId: 'L1', entrants: 12, rows: [row(1, 'mara_k'), row(2, 'JunTakeda')], mine: null };
    expect(leaderOf(board)?.name).toBe('mara_k');
    expect(leaderOf({ ...board, rows: [] })).toBeNull();
    expect(leaderOf(undefined)).toBeNull();
  });

  it('marks a fund so a changed board can be told from the one entered', () => {
    const fund = starterLoadout(L1);
    expect(fundMark(fund)).toBe(fundMark(copy(fund)));
    const other = copy(fund);
    other.bots[0]!.playbook.name = 'Renamed';
    expect(fundMark(other)).not.toBe(fundMark(fund));
    expect(fundMark(starterLoadout(L9))).not.toBe(fundMark(fund));
  });

  it('forgets what this browser entered when a bot is withdrawn or a callsign deleted', () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    });
    rememberEntered('p1', 'L1', 'a.1');
    rememberEntered('p1', 'L4', 'b.2');
    rememberEntered('p12', 'L1', 'c.3');
    forgetEntered('p1', 'L1');
    expect([enteredMark('p1', 'L1'), enteredMark('p1', 'L4'), enteredMark('p12', 'L1')]).toEqual([
      null,
      'b.2',
      'c.3',
    ]);
    // Every mark of one player, and no other player's, even one whose id starts the same way.
    rememberEntered('p1', 'L1', 'a.1');
    forgetEntered('p1');
    expect([enteredMark('p1', 'L1'), enteredMark('p1', 'L4'), enteredMark('p12', 'L1')]).toEqual([
      null,
      null,
      'c.3',
    ]);
    expect(JSON.parse(kept.get('tickerbots/ladder-entered')!)).toEqual({ 'p12/L1': 'c.3' });
    // With storage blocked there is nothing to forget, and nothing breaks.
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(() => forgetEntered('p12')).not.toThrow();
  });

  it('says how long ago in a few words', () => {
    const now = Date.UTC(2026, 10, 11, 12);
    const min = 60_000;
    expect(ago(now - 20_000, now)).toBe('just now');
    expect(ago(now + 5_000, now)).toBe('just now');
    expect(ago(now - min, now)).toBe('1 minute ago');
    expect(ago(now - 59 * min, now)).toBe('59 minutes ago');
    expect(ago(now - 60 * min, now)).toBe('1 hour ago');
    expect(ago(now - 47 * 60 * min, now)).toBe('1 day ago');
    expect(ago(now - 7 * 24 * 60 * min, now)).toBe('7 days ago');
    expect(ago(now - 40 * 24 * 60 * min, now)).toMatch(/2026$/);
  });
});

/* ── The glossary's new words ──────────────────────────────── */

describe('the words of competitive play', () => {
  const found = (text: string) =>
    splitTerms(text)
      .filter((p) => p.term)
      .map((p) => `${p.text}=${p.term}`);

  it('are found in running text', () => {
    expect(found('Put a bot into an arena and play ranked matches. A win raises your rating.')).toEqual([
      'arena=arena',
      'ranked matches=rankedMatch',
      'rating=rating',
    ]);
    expect(found('Your callsign is the name on the table. Okonkwo is a house bot.')).toEqual([
      'callsign=callsign',
      'house bot=houseBot',
    ]);
    expect(found('Ranked play replays every match itself.')).toEqual(['Ranked play=rankedMatch']);
  });

  it('leave other screens’ words as they were', () => {
    // The practice news speaks of an analyst's rating, and the Test arena's lesson of its house bots.
    expect(found('Kernel downgrade fears fade as Halden keeps buy rating')).toEqual([]);
    expect(found('tick by tick, against the house bots')).toEqual(['tick=tick']);
  });

  it('say the numbers the rules use', () => {
    expect(START_RATING).toBe(1200);
    expect(GLOSSARY.rating.what).toContain(whole(START_RATING));
    expect(GLOSSARY.rating.what).toContain(`by up to ${K_FACTOR} a match`);
    expect(MATCH_DAYS).toBe(3);
    expect(GLOSSARY.rankedMatch.what).toContain('three practice days');
    // In this game "the ladder" is the price ladder: none of these cards says the word.
    for (const key of ['arena', 'rankedMatch', 'rating', 'callsign', 'houseBot'] as const) {
      const card = GLOSSARY[key];
      expect(`${card.title} ${card.what} ${card.why}`, key).not.toMatch(/ladder/i);
    }
  });
});

/* ── A ranked day in the pit ───────────────────────────────── */

describe('a day of a ranked match in the pit', () => {
  const run = { levelId: 'L4', ticks: 480 } as RunView;
  const result = { ...summary(), legs: LEGS, replay: { you: starterLoadout(L1), them: starterLoadout(L1) } };
  const s = () => useStore.getState();
  const star = (earned: boolean, k = 0): StarResult => ({ def: L1.stars[k]!, earned, detail: '' });

  beforeEach(() => {
    useStore.setState({ run: null, ranked: null, runStars: null, runDays: null, progress: {}, walk: null });
  });

  it('plays from the opening bell, as a ranked day', () => {
    useStore.setState({ tick: 200, playing: false, runStars: [star(true), star(true), star(true)] });
    s().watchRanked(run, { result: result as MatchResult, day: 2 });
    expect(s().run).toBe(run);
    expect(s().ranked).toEqual({ result, day: 2 });
    expect([s().tick, s().playing, s().runStars, s().runDays]).toEqual([0, true, null, null]);
  });

  it('earns no stars, even when an earlier run’s stars come in late', () => {
    s().watchRanked(run, { result: result as MatchResult, day: 1 });
    s().setRunStars([star(true), star(true), star(false)], []);
    expect(s().runStars).toBeNull();
    expect(s().progress).toEqual({});
  });

  it('is put down by an ordinary run, which earns its stars as before', () => {
    s().watchRanked(run, { result: result as MatchResult, day: 1 });
    s().setRun(run);
    expect(s().ranked).toBeNull();
    s().setRunStars([star(true), star(false), star(false)], []);
    expect(s().progress).toEqual({ L4: [true, false, false] });
  });

  it('is never left in a lesson’s pit', () => {
    s().watchRanked(run, { result: result as MatchResult, day: 1 });
    // Picked up part-way, a lesson keeps an ordinary run; a ranked day is not one.
    s().startWalk('the-pit', { screen: 'arena', levelId: 'L1' }, 3);
    expect([s().run, s().ranked]).toEqual([null, null]);
    useStore.setState({ walk: null });
  });

  it('keeps what the service last said, or why it has nothing to say', () => {
    expect([s().ladder, s().ladderDown]).toEqual([null, null]);
    s().setLadder(EMPTY);
    expect([s().ladder, s().ladderDown]).toEqual([EMPTY, null]);
    s().setLadder(null, UNREACHABLE);
    expect([s().ladder, s().ladderDown]).toEqual([null, UNREACHABLE]);
    s().setLadder(null);
  });
});
