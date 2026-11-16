/**
 * A fund through the client's data layer: several bots, trade types, a news desk and the radio, as the
 * simulation worker measures them and as the store keeps them.
 */
import { LEVEL_BY_ID, type Loadout, NEWSROOM, NEWSROOM_DESK, starterLoadout } from '@tb/content';
import { reader } from '@tb/desk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { analystToolsFor } from '../src/analyst/tools.ts';
import { clearProfiles, profile, run, stars } from '../src/sim/compute.ts';
import { gather } from '../src/sim/readings.ts';
import { hasFund, loadoutOf, slotKey } from '../src/store.ts';

const level = (id: string) => LEVEL_BY_ID.get(id)!;

/** The house fund on the level built for it. */
const HOUSE: Loadout = {
  bots: [
    { playbook: NEWSROOM.playbooks[0]!, account: 'futures' },
    { playbook: NEWSROOM.playbooks[1]!, account: 'margin' },
  ],
  desk: NEWSROOM_DESK,
};

describe('a run of a fund', () => {
  const view = run('L10', HOUSE, 1);

  it('follows the bot in focus and carries every bot', () => {
    expect(view.bots.map((b) => [b.name, b.cls, b.account])).toEqual([
      ['Scalper', 'scalper', 'futures'],
      ['Maker', 'maker', 'margin'],
    ]);
    expect(view.player).toBe(view.bots[1]!.unit);
    expect(view.playbook).toBe(HOUSE.bots[1]!.playbook);
    expect(view.traces).toBe(view.bots[1]!.traces);
    expect(view.bots[0]!.traces.length).toBe(view.ticks);
    // A bot goes by its seat on the floor, and both wear the fund's jacket.
    const mine = view.bots.map((b) => view.units[b.unit]!);
    expect(mine.map((u) => u.badge)).toEqual(['SCA', 'MAK']);
    expect(new Set(mine.map((u) => u.jacket)).size).toBe(1);
  });

  it('carries the news, what the desk made of it, and what was said on the radio', () => {
    expect(view.news.length).toBeGreaterThan(10);
    expect(view.desk?.spec).toBe(NEWSROOM_DESK);
    const signals = view.desk!.reads.filter((r) => r.status === 'signal');
    expect(signals.length).toBe(view.metrics.signals);
    expect(view.desk!.grades.map((g) => g.reader)).toEqual(NEWSROOM_DESK.readers.map((r) => r.id));
    expect(view.desk!.unread).toBe(0);
    // The Scalper calls each signal the tick it lands, and only the fund's own bots are heard.
    expect(view.says.length).toBeGreaterThan(0);
    for (const s of view.says) {
      expect(s.unit).toBe(view.bots[0]!.unit);
      expect(signals.some((r) => r.at === s.i && r.score === s.v)).toBe(true);
    }
  });

  it('splits the day so the parts add up, the desk bill and borrowing among them', () => {
    const x = view.day!.split;
    expect(x.spread + x.swept + x.take + x.weather + x.fees + x.carry + x.desk + x.funding).toBe(
      view.day!.pnlUsd,
    );
    expect(x.desk).toBeLessThan(0);
    expect(view.day!.botPnlUsd).toEqual(view.metrics.botPnlUsd);
    expect(view.day!.botPnlUsd.reduce((a, b) => a + b, 0)).toBeCloseTo(view.day!.pnlUsd, -1);
  });

  it('earns its stars the way the campaign says', () => {
    const got = stars('L10', HOUSE, run('L10', HOUSE).metrics);
    expect(got.stars.map((s) => s.earned)).toEqual([true, true, true]);
    expect(got.days).toHaveLength(level('L10').hiddenWindows);
  });
});

describe('a profile of a fund', () => {
  beforeEach(() => clearProfiles());

  it('counts the tickets of the bot in focus', () => {
    const scalper = profile('L10', HOUSE, 2, 101, 0);
    const maker = profile('L10', HOUSE, 2, 101, 1);
    expect(scalper.focus).toBe(0);
    expect(maker.focus).toBe(1);
    expect(Object.keys(scalper.usage)).toHaveLength(Object.keys(HOUSE.bots[0]!.playbook.nodes).length);
    expect(Object.keys(maker.usage)).toHaveLength(Object.keys(HOUSE.bots[1]!.playbook.nodes).length);
    // The days are the fund's, whichever bot is in focus.
    expect(maker.days).toEqual(scalper.days);
    expect(profile('L10', HOUSE, 2, 101, 1)).toBe(maker);
  });

  it('measures a lone playbook as the first bot beside the level’s starters', () => {
    const lv = level('L9');
    const alone = profile('L9', lv.starter, 2);
    expect(alone.days).toEqual(profile('L9', starterLoadout(lv), 2).days);
    expect(alone.days[0]!.botPnlUsd).toHaveLength(2);
  });
});

describe('the analyst’s tools', () => {
  it('leaves out what a level does not have', () => {
    expect(analystToolsFor(level('L1'))).not.toContain('desk');
    expect(analystToolsFor(level('L1'))).not.toContain('team');
    expect(analystToolsFor(level('L1'))).not.toContain('borrowing');
    expect(analystToolsFor(level('L6'))).toContain('desk');
    expect(analystToolsFor(level('L6'))).not.toContain('borrowing');
    expect(analystToolsFor(level('L7'))).toContain('borrowing');
    expect(analystToolsFor(level('L9'))).toEqual(expect.arrayContaining(['desk', 'team', 'borrowing']));
  });
});

describe('language-model readings', () => {
  const LLM_DESK = {
    readers: [
      reader({
        id: 'r1',
        model: 'llm',
        llm: { provider: 'openai', key: 'house' },
        dedupe: 80,
        minScore: 20,
      }),
    ],
  };
  const fund: Loadout = { ...starterLoadout(level('L10')), desk: LLM_DESK };
  let asked: { provider: string; source: string; items: { id: string; text: string }[] }[] = [];

  beforeEach(() => {
    asked = [];
  });
  afterEach(() => vi.unstubAllGlobals());

  /** A server that scores every item +60, or one that cannot be reached. */
  function serve(online: boolean): void {
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      if (!online) throw new TypeError('fetch failed');
      const body = JSON.parse(init.body) as (typeof asked)[number];
      asked.push(body);
      return new Response(
        JSON.stringify({
          results: body.items.map((it) => ({ id: it.id, score: 60, conf: 80, cached: false })),
          errors: [],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
  }

  it('asks nothing for a desk with no language model', async () => {
    serve(true);
    const got = await gather('L10', starterLoadout(level('L10')), [0, 1]);
    expect(asked).toHaveLength(0);
    expect(got.at(0)).toBeUndefined();
    expect(got.error).toBeNull();
  });

  it('fetches each text once, in batches, and hands the run its readings', async () => {
    serve(true);
    const got = await gather('L10', fund, [0, 1, 2]);
    expect(got.error).toBeNull();
    expect(asked.length).toBeGreaterThan(0);
    for (const a of asked) {
      expect(a.provider).toBe('openai');
      expect(a.source).toBe('house');
      expect(a.items.length).toBeLessThanOrEqual(64);
    }
    const texts = asked.flatMap((a) => a.items.map((it) => it.text));
    expect(new Set(texts).size).toBe(texts.length);
    const readings = got.at(0)!;
    expect(Object.keys(readings.r1 ?? {}).length).toBeGreaterThan(0);
    // With its readings the reader signals; a second ask for the same days costs nothing.
    const view = run('L10', fund, 0, readings);
    expect(view.desk!.unread).toBe(0);
    expect(view.metrics.signals).toBeGreaterThan(0);
    const before = asked.length;
    await gather('L10', fund, [0, 1, 2]);
    expect(asked.length).toBe(before);
  });

  it('leaves items unread, and says why, when the server cannot be reached', async () => {
    serve(false);
    const other: Loadout = {
      ...fund,
      desk: { readers: [{ ...LLM_DESK.readers[0]!, llm: { provider: 'anthropic', key: 'house' } }] },
    };
    const got = await gather('L10', other, [0]);
    expect(got.error).toMatch(/game server is not running/);
    const view = run('L10', other, 0, got.at(0));
    expect(view.desk!.unread).toBeGreaterThan(0);
    expect(view.metrics.signals).toBe(0);
  });
});

describe('the store’s fund', () => {
  it('keeps each bot’s playbook in a slot of its own', () => {
    expect(slotKey('L9', 0)).toBe('L9');
    expect(slotKey('L9', 1)).toBe('L9#1');
  });

  it('builds a level’s fund from what the player changed, and the starter for the rest', () => {
    const lv = level('L9');
    const start = starterLoadout(lv);
    expect(loadoutOf({ drafts: {}, setups: {} }, 'L9')).toEqual(start);
    const maker = { ...start.bots[1]!.playbook, name: 'Mine' };
    const mine = loadoutOf(
      { drafts: { 'L9#1': maker }, setups: { L9: { accounts: ['futures', 'cash'], desk: NEWSROOM_DESK } } },
      'L9',
    );
    expect(mine.bots[0]!.playbook).toBe(start.bots[0]!.playbook);
    expect(mine.bots[1]!.playbook).toBe(maker);
    expect(mine.bots[0]!.account).toBe('futures');
    // A trade type the level does not offer that bot falls back to its default.
    expect(mine.bots[1]!.account).toBe(start.bots[1]!.account);
    expect(mine.desk).toBe(NEWSROOM_DESK);
  });

  it('knows which levels are played with a fund', () => {
    expect(hasFund(level('L5'))).toBe(false);
    for (const id of ['L6', 'L7', 'L8', 'L9', 'L10']) expect(hasFund(level(id)), id).toBe(true);
  });
});
