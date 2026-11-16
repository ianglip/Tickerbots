/**
 * The pit behind the main menu: which sessions it plays, and under whose names. The sessions here
 * are worked out by the same function the simulation worker runs.
 */
import { LEVEL_BY_ID, LEVELS, levelsOf, RIVALS, starterLoadout } from '@tb/content';
import { checkFund, HOUSE_NAMES, houseBots, lessonFund } from '@tb/ladder';
import { describe, expect, it } from 'vitest';
import { runSeries } from '../src/arena/panels.tsx';
import { run } from '../src/sim/compute.ts';
import type { RunView } from '../src/sim/types.ts';
import {
  castOf,
  focusPnl,
  HOUSE_CALLSIGNS,
  type Pit,
  playlist,
  recast,
  SHOW_DAYS,
  SHOW_FIRST_DAY,
  type Show,
  STILL_SHOW,
  showing,
  showLevels,
  stage,
  stillShow,
} from '../src/ui/pitShow.ts';

const pit: Pit = (levelId, fund, variant, guests, focus) =>
  run(levelId, fund, focus, undefined, { variant, guests });

const take = (seed: number, n: number, market: 'stocks' | 'crypto' = 'stocks'): Show[] => {
  const next = playlist(seed, market);
  return Array.from({ length: n }, () => next());
};

/** The stock campaign's levels: the menu's pit plays them unless the game is on the coin campaign. */
const STOCKS = levelsOf('stocks');

/** Every name the panels could print: a unit's, a fund's, a bot's result, who picked the fund off. */
function namesIn(view: RunView): string[] {
  return [
    ...view.units.flatMap((u) => [u.name, u.badge]),
    ...view.results.flatMap((f) => [f.name, ...f.units.map((u) => u.name)]),
    ...Object.keys(view.day?.pickedBy ?? {}),
    ...runSeries(view).funds.flatMap((f) => [f.name, f.badge]),
  ];
}

describe('the playlist', () => {
  it('plays every level of the campaign before any comes up again', () => {
    for (const market of ['stocks', 'crypto'] as const) {
      const levels = showLevels(market);
      for (const seed of [1, 2, 3, 99, 2_026_111_100]) {
        const shows = take(seed, levels.length * 3, market);
        for (let round = 0; round < 3; round++) {
          const ids = shows.slice(round * levels.length, (round + 1) * levels.length).map((s) => s.levelId);
          expect(new Set(ids).size, `${market}, seed ${seed}, round ${round}`).toBe(levels.length);
          // Only the levels of the campaign the game is on.
          for (const id of ids) expect(levels.map((l) => l.id)).toContain(id);
        }
      }
    }
    expect(showLevels('stocks')).toEqual(STOCKS);
    expect(STOCKS.length).toBeGreaterThanOrEqual(10);
  });

  it('plays a coin level once it has a fund its lesson ends with, and every coin level while none has', () => {
    const coins = levelsOf('crypto');
    const built = coins.filter((l) => lessonFund(l.id) !== null);
    expect(showLevels('crypto')).toEqual(built.length > 0 ? built : coins);
    expect(showLevels('crypto').length).toBeGreaterThan(0);
    for (const show of take(4, 30, 'crypto')) expect(LEVEL_BY_ID.get(show.levelId)?.coin).toBeTruthy();
  });

  it('never plays a level twice running', () => {
    for (const market of ['stocks', 'crypto'] as const) {
      for (let seed = 0; seed < 300; seed++) {
        const ids = take(seed, 45, market).map((s) => s.levelId);
        for (let k = 1; k < ids.length; k++)
          expect(ids[k], `${market}, seed ${seed}, show ${k}`).not.toBe(ids[k - 1]);
      }
    }
  });

  it('is the same list for the same seed, and another for another', () => {
    expect(take(7, 40)).toEqual(take(7, 40));
    const orders = new Set(
      Array.from({ length: 50 }, (_, seed) =>
        take(seed, 10)
          .map((s) => s.levelId)
          .join(),
      ),
    );
    expect(orders.size).toBeGreaterThan(40);
    // The order is pinned: a change to the generator shows up here.
    expect(take(7, 3).map((s) => `${s.levelId} day ${s.days[0]}`)).toEqual([
      'L1 day 82008',
      'L5 day 88085',
      'L9 day 86536',
    ]);
  });

  it('keeps to the practice days that are the menu’s own, and to bots the level has', () => {
    for (const show of [...take(5, 200), ...take(5, 60, 'crypto'), STILL_SHOW, stillShow('crypto')]) {
      const level = LEVEL_BY_ID.get(show.levelId)!;
      expect(show.days.length).toBeGreaterThan(1);
      expect(new Set(show.days).size).toBe(show.days.length);
      for (const day of show.days) {
        expect(day).toBeGreaterThanOrEqual(SHOW_FIRST_DAY);
        expect(day).toBeLessThan(SHOW_FIRST_DAY + SHOW_DAYS);
      }
      expect(show.focus).toBeLessThan(level.bots?.length ?? 1);
      // One lane on its own is not a pit, and eight are too many to read.
      if (level.rivals.length === 0) expect(show.guest, show.levelId).not.toBeNull();
      expect(level.rivals.length + (show.guest === null ? 1 : 2), show.levelId).toBeLessThanOrEqual(7);
    }
    const seated = take(5, 200).filter((s) => s.guest !== null).length;
    expect(seated).toBeGreaterThan(60);
    expect(seated).toBeLessThan(160);
  });
});

describe('the cast', () => {
  it('is the lesson’s fund, a nudged copy of it when a second player is seated, and a name for every fund', () => {
    for (const level of LEVELS.filter((l) => lessonFund(l.id) !== null)) {
      for (const guest of [null, 0, 1]) {
        const cast = castOf({ levelId: level.id, days: [SHOW_FIRST_DAY], guest, focus: 0, names: 11 });
        const house = houseBots(level);
        expect(cast.fund, level.id).toEqual(lessonFund(level.id));
        // The fund in focus plays under the callsign that enters it in the level's arena.
        expect(house[1]!.fund, level.id).toEqual(
          checkFund(level, structuredClone(lessonFund(level.id))).fund,
        );
        expect(cast.names[0], level.id).toBe(house[1]!.name);
        expect(cast.guests.length).toBe(guest === null ? 0 : 1);
        if (guest !== null) {
          expect(cast.guests[0]!.name).toBe(house[2 + guest]!.name);
          expect(cast.guests[0]!.loadout).toEqual(house[2 + guest]!.fund);
          expect(cast.guests[0]!.loadout).not.toEqual(cast.fund);
        }
        expect(cast.names.length, level.id).toBe(1 + cast.guests.length + level.rivals.length);
        expect(new Set(cast.names).size, level.id).toBe(cast.names.length);
        for (const name of cast.names) expect(HOUSE_NAMES, name).toContain(name);
      }
    }
  });

  it('plays a level whose lesson has no fund yet with its starter, under a name of the house', () => {
    for (const level of LEVELS.filter((l) => lessonFund(l.id) === null)) {
      const cast = castOf({ levelId: level.id, days: [SHOW_FIRST_DAY], guest: 0, focus: 0, names: 11 });
      expect(cast.fund, level.id).toEqual(starterLoadout(level));
      // No nudged copy of a fund that is not there: nobody sits beside it.
      expect(cast.guests, level.id).toEqual([]);
      expect(cast.names.length, level.id).toBe(1 + level.rivals.length);
      expect(new Set(cast.names).size, level.id).toBe(cast.names.length);
      for (const name of cast.names) expect(HOUSE_NAMES, name).toContain(name);
    }
  });

  it('names the house traders with callsigns no house bot plays under', () => {
    const playing = new Set(LEVELS.flatMap((l) => houseBots(l).map((h) => h.name)));
    const kept = HOUSE_NAMES.slice(HOUSE_CALLSIGNS);
    for (const name of kept) expect(playing.has(name), name).toBe(false);
    // Enough of them for the fullest pit.
    expect(kept.length).toBeGreaterThanOrEqual(Math.max(...LEVELS.map((l) => l.rivals.length)));
    for (const show of take(3, 30)) {
      const level = LEVEL_BY_ID.get(show.levelId)!;
      const traders = castOf(show).names.slice(-level.rivals.length || Number.POSITIVE_INFINITY);
      for (const name of traders) expect(kept, `${show.levelId}: ${name}`).toContain(name);
    }
  });

  it('shuffles the house traders’ names by the show’s seed', () => {
    const a = castOf({ levelId: 'L10', days: [SHOW_FIRST_DAY], guest: null, focus: 0, names: 1 }).names;
    const b = castOf({ levelId: 'L10', days: [SHOW_FIRST_DAY], guest: null, focus: 0, names: 2 }).names;
    expect(a[0]).toBe(b[0]);
    expect(a).not.toEqual(b);
  });
});

describe('a session under players’ names', () => {
  const HOUSE_TRADERS = RIVALS.map((r) => r.name);

  it('leaves nobody called "You", and no house trader’s own name', () => {
    for (const show of [STILL_SHOW, ...take(11, 10)]) {
      const cast = castOf(show);
      const raw = run(show.levelId, cast.fund, show.focus, undefined, {
        variant: show.days[0]!,
        guests: cast.guests,
      });
      const view = recast({ ...raw, pace: { kind: 'last', pnl: new Float64Array(raw.ticks) } }, cast.names);
      const names = namesIn(view);
      for (const name of names) {
        expect(name, show.levelId).not.toMatch(/^you$|^your\b|^last run$|^starter bot$/i);
        expect(HOUSE_TRADERS, show.levelId).not.toContain(name);
      }
      expect(view.owner, show.levelId).toBe(cast.names[0]);
      // No run is raced beside it: there is no "Last run" lane.
      expect(view.pace).toBeUndefined();
      expect(runSeries(view).pace).toBeNull();
      // One lane a fund, each under its own player's name, the fund in focus first.
      const series = runSeries(view);
      expect(
        series.funds.map((f) => f.name),
        show.levelId,
      ).toEqual(cast.names);
      expect(series.you.name).toBe(cast.names[0]);
      expect(new Set(series.funds.map((f) => f.name)).size).toBe(series.funds.length);
      // Every bot wears a badge of its own: three capital letters.
      for (const u of view.units) expect(u.badge, u.name).toMatch(/^[A-Z]{3}$/);
      expect(new Set(view.units.map((u) => u.badge)).size, show.levelId).toBe(view.units.length);
      // Only the names changed: the session is the one that was run.
      expect(view.fills).toBe(raw.fills);
      expect(view.equity).toBe(raw.equity);
      expect(view.results.map((f) => f.pnl)).toEqual(raw.results.map((f) => f.pnl));
      expect(raw.results[0]!.name).toBe('You');
    }
  });

  it('keeps the money each fund lost to pick-offs under the new names', () => {
    const cast = castOf(STILL_SHOW);
    const raw = run('L4', cast.fund, 0, undefined, { variant: SHOW_FIRST_DAY, guests: cast.guests });
    const view = recast(raw, cast.names);
    const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
    expect(sum(view.day!.pickedBy)).toBe(sum(raw.day!.pickedBy));
    expect(Object.keys(view.day!.pickedBy).length).toBe(Object.keys(raw.day!.pickedBy).length);
  });
});

describe('staging a session', () => {
  it('plays the first of its days on which the fund in focus ends in profit, ahead of every house trader', async () => {
    for (const show of [STILL_SHOW, ...take(21, 10)]) {
      const cast = castOf(show);
      const view = (await stage(show, pit))!;
      const days = show.days.map(
        (day) => pit(show.levelId, cast.fund, day, cast.guests, show.focus) as RunView,
      );
      const first = days.find((d) => showing(d) === 2);
      const fallback = [...days].sort((a, b) => showing(b) - showing(a) || focusPnl(b) - focusPnl(a))[0]!;
      expect(focusPnl(view), show.levelId).toBe(focusPnl(first ?? fallback));
      expect(view.r, show.levelId).toEqual((first ?? fallback).r);
      expect(view.levelId).toBe(show.levelId);
      expect(view.owner).toBe(cast.names[0]);
    }
    // Some 130 sessions are played here: three seconds alone, and past the usual five with every other
    // test file running beside it on a small laptop.
  }, 30_000);

  it('marks a day by how the fund in focus ended it', () => {
    const cast = castOf(STILL_SHOW);
    const day = pit('L4', cast.fund, SHOW_FIRST_DAY, cast.guests, 0) as RunView;
    const ended = (mine: number, guest: number, trader: number): RunView => ({
      ...day,
      results: day.results.map((f) => ({ ...f, pnl: (f.id === 0 ? mine : f.npc ? trader : guest) * 10_000 })),
    });
    expect(showing(ended(-5, 100, -100))).toBe(0);
    expect(showing(ended(0.4, -100, -100))).toBe(0);
    expect(showing(ended(50, 10, 400))).toBe(1);
    expect(showing(ended(50, 10, 50))).toBe(1);
    // A second player's copy may finish ahead: both are bots somebody built.
    expect(showing(ended(50, 900, 49))).toBe(2);
    expect(showing(ended(50, 10, -400))).toBe(2);
  });

  it('shows bots that work: over three rounds nearly every session ends with the fund in focus ahead', async () => {
    const shows = take(2_026, STOCKS.length * 3);
    const marks = [0, 0, 0];
    for (const show of shows) marks[showing((await stage(show, pit))!)] += 1;
    // None at a loss, and all but a few ahead of every house trader.
    expect(marks[0]).toBe(0);
    expect(marks[2]).toBeGreaterThanOrEqual(shows.length - 3);
  });

  it('stages a session of every coin level, and the still picture of the coin campaign', async () => {
    for (const level of showLevels('crypto')) {
      const show: Show = {
        levelId: level.id,
        days: [SHOW_FIRST_DAY, SHOW_FIRST_DAY + 1],
        guest: 0,
        focus: 0,
        names: 3,
      };
      const view = (await stage(show, pit))!;
      expect(view.levelId).toBe(level.id);
      expect(view.coin, level.id).toBeDefined();
      expect(view.owner).toBe(castOf(show).names[0]);
    }
    const still = stillShow('crypto');
    expect(LEVEL_BY_ID.get(still.levelId)?.coin).toBeTruthy();
    expect(stillShow('stocks')).toBe(STILL_SHOW);
  }, 30_000);

  it('asks for nothing once nobody is waiting', async () => {
    let asked = 0;
    const counted: Pit = (...args) => {
      asked += 1;
      return pit(...args);
    };
    expect(await stage(take(1, 1)[0]!, counted, () => true)).toBeNull();
    expect(asked).toBe(0);
    // Leaving half way stops it before the next day is tried.
    let gone = false;
    const leaving: Pit = (...args) => {
      asked += 1;
      gone = true;
      return pit(...args);
    };
    expect(await stage(take(1, 1)[0]!, leaving, () => gone)).toBeNull();
    expect(asked).toBe(1);
  });
});
