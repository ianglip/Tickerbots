import { LEVEL_BY_ID, LEVELS, starterLoadout } from '@tb/content';
import { describe, expect, it } from 'vitest';
import {
  checkFund,
  cleanName,
  eloChange,
  HOUSE_NAMES,
  K_FACTOR,
  LADDER_LEVELS,
  ladderLevel,
  lessonFund,
  MATCH_DAYS,
  matchDays,
  nameKey,
  playMatch,
  runLeg,
  ticketsOf,
} from '../src/index.ts';

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe('what may be entered', () => {
  it('takes every level’s starter fund, and cleans what it takes', () => {
    for (const lv of LEVELS) {
      const sent = { ...copy(starterLoadout(lv)), extra: 'dropped' };
      const check = checkFund(lv, sent);
      expect(check.problems, lv.id).toEqual([]);
      expect(check.fund).toEqual(starterLoadout(lv));
    }
    expect(LADDER_LEVELS).toEqual(LEVELS.map((l) => l.id));
    expect(ladderLevel('L4')?.id).toBe('L4');
    expect(ladderLevel('nope')).toBeNull();
    expect(ladderLevel(4)).toBeNull();
  });

  it('refuses what is not a fund', () => {
    const lv = LEVEL_BY_ID.get('L1')!;
    for (const bad of [null, 7, 'fund', {}, { bots: [], desk: { readers: [] } }, { bots: [{}] }]) {
      const check = checkFund(lv, bad);
      expect(check.fund).toBeNull();
      expect(check.problems.length).toBeGreaterThan(0);
    }
  });

  it('holds a bot to the level’s own slot limit', () => {
    const lv = LEVEL_BY_ID.get('L1')!;
    const fund = copy(starterLoadout(lv));
    const pb = fund.bots[0]!.playbook;
    for (let k = 0; k < lv.budget + 1; k++) {
      const id = `extra${k}`;
      pb.nodes[id] = { kind: 'act', a: 'hold', p: {} } as (typeof pb.nodes)[string];
      (pb.nodes[pb.root] as { ch: string[] }).ch.push(id);
    }
    expect(ticketsOf(fund)).toBeGreaterThan(lv.budget);
    const check = checkFund(lv, fund);
    expect(check.fund).toBeNull();
    expect(check.problems.length).toBeGreaterThan(0);
  });

  it('refuses a reader that asks a language model', () => {
    const lv = LEVEL_BY_ID.get('L10')!;
    const fund = copy(starterLoadout(lv));
    fund.desk.readers[0]!.model = 'llm';
    const check = checkFund(lv, fund);
    expect(check.fund).toBeNull();
    expect(check.problems[0]).toMatch(/language model/);
  });
});

describe('a match', () => {
  it('is played on days of its own, a different three for every match', () => {
    const a = matchDays(0);
    const b = matchDays(1);
    expect(a).toHaveLength(MATCH_DAYS);
    expect(new Set([...a, ...b]).size).toBe(2 * MATCH_DAYS);
    expect(Math.min(...a)).toBeGreaterThan(1_000);
    // A day's number stays small enough for the engine's integer arithmetic, however many matches.
    expect(Math.max(...matchDays(987_654_321))).toBeLessThan(3_000_000);
  });

  it('puts both funds in one pit, where they change each other’s day', () => {
    const lv = LEVEL_BY_ID.get('L4')!;
    const sniper = { name: 'a', fund: lessonFund('L4')! };
    const [alone] = runLeg(lv, sniper, { name: 'b', fund: starterLoadout(lv) }, 70_001);
    const [shared] = runLeg(lv, sniper, { name: 'b', fund: lessonFund('L4')! }, 70_001);
    // The starter only holds. A second sniper takes the same stale quotes.
    expect(alone).toBeGreaterThan(0);
    expect(shared).toBeLessThan(alone);
  });

  it('is the same match every time, and the mirror of itself from the other side', () => {
    const lv = LEVEL_BY_ID.get('L2')!;
    const a = { name: 'a', fund: lessonFund('L2')! };
    const b = { name: 'b', fund: starterLoadout(lv) };
    const days = matchDays(5);
    const m = playMatch(lv, a, b, days);
    expect(playMatch(lv, copy(a), copy(b), days)).toEqual(m);
    expect(m.legs).toHaveLength(2 * MATCH_DAYS);
    expect(m.youUsd).toBe(m.legs.reduce((s, l) => s + l.youUsd, 0));
    expect(m.outcome).toBe('win');
    const back = playMatch(lv, b, a, days);
    expect(back.outcome).toBe('loss');
    expect([back.youUsd, back.themUsd]).toEqual([m.themUsd, m.youUsd]);
    // The run with a fund seated first is the one its player can replay.
    const home = m.legs.find((l) => l.home && l.variant === days[0])!;
    expect(runLeg(lv, a, b, days[0]!)).toEqual([home.youUsd, home.themUsd]);
  });

  it('is a draw between two bots that do nothing', () => {
    const lv = LEVEL_BY_ID.get('L4')!;
    const idle = { name: 'a', fund: starterLoadout(lv) };
    expect(playMatch(lv, idle, { ...idle, name: 'b' }, matchDays(1)).outcome).toBe('draw');
  });
});

describe('ratings', () => {
  it('move by Elo: more for an upset, nothing lost overall', () => {
    expect(eloChange(1200, 1200, 'win')).toBe(K_FACTOR / 2);
    expect(eloChange(1200, 1200, 'draw')).toBe(0);
    expect(eloChange(1200, 1200, 'loss')).toBe(-K_FACTOR / 2);
    expect(eloChange(1200, 1600, 'win')).toBeGreaterThan(eloChange(1600, 1200, 'win'));
    expect(eloChange(1600, 1200, 'win')).toBeGreaterThanOrEqual(1);
    for (const [a, b] of [
      [1200, 1350],
      [1810, 1195],
      [1000, 1000],
    ] as const) {
      expect(eloChange(a, b, 'win') + eloChange(b, a, 'loss')).toBe(0);
      expect(eloChange(a, b, 'draw') + eloChange(b, a, 'draw')).toBe(0);
    }
  });
});

describe('callsigns', () => {
  it('are cleaned, and the game’s own names are refused', () => {
    expect(cleanName('  Night   Owl ')).toEqual({ name: 'Night Owl' });
    expect(cleanName('Ian_A-1')).toEqual({ name: 'Ian_A-1' });
    for (const bad of [
      'ab',
      'x'.repeat(17),
      '<b>bold</b>',
      '-dash',
      'Quick Quinn',
      'quickquinn',
      'the street',
      'YOU',
      HOUSE_NAMES[0],
      7,
      null,
    ])
      expect(cleanName(bad), String(bad)).toHaveProperty('error');
    expect(nameKey('Night Owl')).toBe(nameKey('night_owl'));
    expect(nameKey('Night Owl')).toBe(nameKey('NIGHT-OWL'));
  });

  it('of the house are callsigns a player could have typed', () => {
    for (const name of HOUSE_NAMES) expect(name, name).toMatch(/^[A-Za-z0-9][A-Za-z0-9 _-]{2,15}$/);
    expect(new Set(HOUSE_NAMES.map(nameKey)).size).toBe(HOUSE_NAMES.length);
  });
});
