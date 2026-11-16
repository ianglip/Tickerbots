/**
 * The Academy curriculum must stay teachable. Every lesson's bot is a valid playbook
 * of its level's class at every knob setting, the start setting fails the
 * understanding run, a known setting inside the passing band passes it, and each
 * knob moves the metric the lab plots. A balance change that breaks a lesson fails
 * here before it reaches a player.
 *
 * The labs of chapter 5 test a whole fund, so there every setting must be a fund the
 * lab's level would let a player run: its bots, their trade types and its news desk.
 */
import { COINS, LEVEL_BY_ID, marketOf, validateLoadout } from '@tb/content';
import { validate } from '@tb/playbook';
import { describe, expect, it } from 'vitest';
import { COIN_CHAPTER, FUNDING_DAYS, WAVE_DAYS } from '../src/academy/coinLabs.ts';
import { fundFacts, knobFacts, knobRules, rulesOf } from '../src/academy/fund.ts';
import { CHAPTERS, FILLER, LESSONS } from '../src/academy/lessons.ts';
import { METRICS, measure, meets } from '../src/academy/metrics.ts';
import {
  type FundLesson,
  LAB_DAYS,
  LAB_FIRST,
  type Lesson,
  type LessonParam,
  subject,
} from '../src/academy/types.ts';
import { profile } from '../src/sim/compute.ts';

type Setting = Record<string, number>;

/** A setting inside each lesson's passing band on the lab's hidden days. */
const SOLUTIONS: Record<string, Record<string, number>> = {
  a01: { size: 4 },
  a02: { every: 4, size: 4 },
  a03: { stop: 35 },
  a04: { size: 7, stop: 35 },
  a05: { off: 5 },
  a06: { width: 2 },
  a07: { size: 10 },
  a08: { skew: 120 },
  a09: { edge: 20 },
  a10: { wait: 40 },
  a11: { move: 16, dir: -1 },
  a12: { skew: 120, size: 6 },
  a13: { wide: 55 },
  a14: { wait: 1, model: 1 },
  a15: { repeats: 80, filter: 1 },
  a16: { size: 8, type: 2 },
  a17: { aside: 16, close: 1 },
  a18: { lev: 3, margin: 0 },
  a19: { at: 0, side: 1 },
  a20: { calm: 10, lev: 5 },
};

/**
 * Where each fund lab's passing band ends, as its text describes it: settings that pass, and their
 * nearest neighbours that do not.
 */
const BANDS: Record<string, { pass: Setting[]; fail: Setting[] }> = {
  a14: {
    pass: [
      { wait: 0, model: 1 },
      { wait: 3, model: 1 },
    ],
    fail: [
      { wait: 4, model: 1 },
      { wait: 0, model: 0 },
    ],
  },
  a15: {
    pass: [
      { repeats: 60, filter: 1 },
      { repeats: 120, filter: 1 },
    ],
    fail: [
      { repeats: 50, filter: 1 },
      { repeats: 120, filter: 0 },
    ],
  },
  a16: {
    pass: [
      { size: 6, type: 2 },
      { size: 9, type: 2 },
    ],
    fail: [
      { size: 5, type: 2 },
      { size: 10, type: 2 },
      { size: 20, type: 1 },
      { size: 20, type: 0 },
    ],
  },
  a17: {
    pass: [
      { aside: 10, close: 1 },
      { aside: 20, close: 1 },
    ],
    fail: [
      { aside: 8, close: 1 },
      { aside: 22, close: 1 },
      { aside: 16, close: 0 },
    ],
  },
  // Only 5× meets every goal, on either margin.
  a18: {
    pass: [
      { lev: 3, margin: 0 },
      { lev: 3, margin: 1 },
    ],
    fail: [
      { lev: 2, margin: 0 },
      { lev: 4, margin: 0 },
      { lev: 5, margin: 1 },
    ],
  },
  // Only the short that holds through every payment.
  a19: {
    pass: [{ at: 0, side: 1 }],
    fail: [
      { at: 2, side: 1 },
      { at: 1, side: 1 },
      { at: 1, side: 0 },
    ],
  },
  // At 20×, from 7 quiet ticks to 16; at 10× the average day is too small.
  a20: {
    pass: [
      { calm: 7, lev: 5 },
      { calm: 16, lev: 5 },
    ],
    fail: [
      { calm: 6, lev: 5 },
      { calm: 17, lev: 5 },
      { calm: 10, lev: 4 },
    ],
  },
};

/** Every value a knob can take, stepped the way a slider steps: min + k × step. */
function values(q: LessonParam): number[] {
  const n = Math.round((q.max - q.min) / q.step);
  return Array.from({ length: n + 1 }, (_, k) => q.min + k * q.step);
}

function grid(l: Lesson): Setting[] {
  return l.params.reduce<Setting[]>(
    (acc, q) => acc.flatMap((p) => values(q).map((v) => ({ ...p, [q.id]: v }))),
    [{}],
  );
}

const startOf = (l: Lesson): Setting => Object.fromEntries(l.params.map((q) => [q.id, q.start]));

const onGrid = (q: LessonParam, v: number) =>
  v >= q.min && v <= q.max && Math.abs((v - q.min) / q.step - Math.round((v - q.min) / q.step)) < 1e-9;

function lab(l: Lesson, p: Setting) {
  return measure(profile(l.levelId, subject(l, p), LAB_DAYS, LAB_FIRST).days);
}

const passes = (l: Lesson, p: Setting) => {
  const m = lab(l, p);
  return l.goals.every((g) => meets(g.op, m[g.metric], g.value));
};

const funds = LESSONS.filter((l): l is FundLesson => l.fund !== undefined);
const fundLab = (id: string) => funds.find((l) => l.id === id)!;

describe('academy curriculum', () => {
  it('is well formed: ids, chapters, levels, knobs, metrics, goals and text', () => {
    expect(new Set(LESSONS.map((l) => l.id)).size).toBe(LESSONS.length);
    expect(CHAPTERS.map((c) => c.n)).toEqual(CHAPTERS.map((_, k) => k + 1));
    expect(LESSONS.map((l) => l.chapter)).toEqual(LESSONS.map((l) => l.chapter).sort((a, b) => a - b));
    expect(Object.keys(SOLUTIONS).sort()).toEqual(LESSONS.map((l) => l.id).sort());
    for (const l of LESSONS) {
      const at = l.id;
      expect(
        CHAPTERS.some((c) => c.n === l.chapter),
        at,
      ).toBe(true);
      expect(LEVEL_BY_ID.has(l.levelId), at).toBe(true);
      expect(l.params.length, at).toBeGreaterThanOrEqual(1);
      expect(l.params.length, at).toBeLessThanOrEqual(2);
      expect(new Set(l.params.map((q) => q.id)).size, at).toBe(l.params.length);
      for (const q of l.params) {
        expect(q.step, `${at}.${q.id}`).toBeGreaterThan(0);
        expect(onGrid(q, q.start), `${at}.${q.id} start`).toBe(true);
        expect(onGrid(q, q.max), `${at}.${q.id} max`).toBe(true);
        expect(q.hint.length, `${at}.${q.id} hint`).toBeGreaterThan(0);
        expect(onGrid(q, SOLUTIONS[l.id]![q.id]!), `${at}.${q.id} solution`).toBe(true);
      }
      expect(l.metrics.length, at).toBeGreaterThan(0);
      for (const id of [...l.metrics, ...l.goals.map((g) => g.metric)])
        expect(METRICS[id], `${at} ${id}`).toBeDefined();
      // A lab's own name for a metric is for one it shows.
      for (const id of Object.keys(l.labels ?? {})) expect(l.metrics, `${at} label ${id}`).toContain(id);
      // Exactly one of the two: a bot, or a whole fund.
      expect(typeof l.bot === 'function', at).not.toBe(typeof l.fund === 'function');
      expect(l.goals.length, at).toBeGreaterThan(0);
      for (const t of l.tiers) {
        expect(t.paragraphs.length, `${at} ${t.title}`).toBeGreaterThanOrEqual(2);
        expect(t.paragraphs.length, `${at} ${t.title}`).toBeLessThanOrEqual(4);
      }
      expect(l.explore, at).toBeGreaterThanOrEqual(1);
      expect(l.explore, at).toBeLessThanOrEqual(grid(l).length);
      if (l.predict) {
        expect(l.predict.answer, at).toBeGreaterThanOrEqual(0);
        expect(l.predict.answer, at).toBeLessThan(l.predict.options.length);
      }
    }
  });

  for (const l of LESSONS) {
    describe(`${l.id} ${l.title}`, () => {
      if (l.fund) {
        it('builds a fund its level would let a player run, at every knob setting', () => {
          const lv = LEVEL_BY_ID.get(l.levelId)!;
          for (const p of grid(l)) expect(validateLoadout(lv, l.fund(p)), JSON.stringify(p)).toEqual([]);
        });
      } else {
        it("builds a valid playbook of the level's class at every knob setting", () => {
          const cls = LEVEL_BY_ID.get(l.levelId)!.cls;
          for (const p of grid(l)) {
            const pb = l.bot(p);
            expect(validate(pb), JSON.stringify(p)).toEqual([]);
            expect(pb.cls).toBe(cls);
          }
        });
      }

      it('starts on a setting that fails at least one goal', () => {
        const m = lab(l, startOf(l));
        const failed = l.goals.filter((g) => !meets(g.op, m[g.metric], g.value));
        expect(failed.length).toBeGreaterThan(0);
      });

      it('passes every goal at a known setting', () => {
        const m = lab(l, SOLUTIONS[l.id]!);
        for (const g of l.goals)
          expect(meets(g.op, m[g.metric], g.value), `${g.label}: ${m[g.metric]}`).toBe(true);
      });

      it('moves the plotted metric with every knob', () => {
        const first = l.metrics[0]!;
        for (const q of l.params) {
          const lo = lab(l, { ...startOf(l), [q.id]: q.min })[first];
          const hi = lab(l, { ...startOf(l), [q.id]: q.max })[first];
          expect(lo, `${q.id}: ${first} at min and max`).not.toBe(hi);
        }
      });

      const band = BANDS[l.id];
      if (band) {
        it('passes and fails where its text says the band ends', () => {
          for (const p of band.pass) expect(passes(l, p), `pass ${JSON.stringify(p)}`).toBe(true);
          for (const p of band.fail) expect(passes(l, p), `fail ${JSON.stringify(p)}`).toBe(false);
        });
      }
    });
  }
});

describe('fund labs', () => {
  it('cover the four things chapter 5 adds, one lab each', () => {
    const news = funds.filter((l) => l.chapter === 5);
    expect(news.map((l) => l.id)).toEqual(['a14', 'a15', 'a16', 'a17']);
    expect(Object.keys(BANDS).sort()).toEqual(funds.map((l) => l.id).sort());
    // One bot, then two: the last lab is the only one with a team.
    expect(news.map((l) => l.fund(startOf(l)).bots.length)).toEqual([1, 1, 1, 2]);
  });

  it('filter on the same filler words as the campaign’s own desks', () => {
    const starter = LEVEL_BY_ID.get('L9')!.desk!.starter.readers[0]!;
    expect(FILLER).toEqual(starter.exclude);
  });

  it('say “news desk” before a bare “desk”, and never the plural that means a risk desk', () => {
    for (const l of funds) {
      const texts = [
        l.skill,
        ...l.params.map((q) => q.hint),
        ...(l.predict ? [l.predict.question, l.predict.why] : []),
        ...l.tiers.flatMap((t) => t.paragraphs),
      ];
      for (const text of texts) {
        expect(/(?<!news )\bdesks\b/.test(text), `${l.id}: ${text.slice(0, 60)}`).toBe(false);
        // "Desk bill" is a term of its own, with its own card.
        const bare = text.search(/(?<!news )\bdesk\b(?! bill)/i);
        const full = text.search(/news desk/);
        if (bare >= 0) expect(full >= 0 && full < bare, `${l.id}: ${text.slice(0, 60)}`).toBe(true);
      }
    }
  });

  it('describe the fund in sentences: trade types, and what the news desk does', () => {
    const l = fundLab('a16');
    const lv = LEVEL_BY_ID.get(l.levelId)!;
    const text = (p: Setting) =>
      fundFacts(lv, l.fund(p))
        .filter((f) => !f.quiet)
        .map((f) => `${f.label}: ${f.text}`);
    expect(text({ size: 8, type: 2 })).toEqual([
      'Scalper: Futures: up to 20× its money, long or short.',
      'News desk: A reader gives every headline on the news wire to the Word counter model. It sends signal A when the score is 20 or more either way.',
    ]);
    expect(text({ size: 8, type: 0 })[0]).toBe('Scalper: Shares, cash only: up to 1× its money, long only.');
    // The model that takes no side says so.
    const race = fundLab('a14');
    const any = fundFacts(LEVEL_BY_ID.get('L6')!, race.fund({ wait: 0, model: 0 }));
    expect(any.find((f) => f.key === 'desk.0.model')!.text).toContain('always 0');
  });

  it('mark what a knob turns, and show a filter that is off only when a knob can switch it on', () => {
    const turned = (id: string) => {
      const l = fundLab(id);
      return [...knobFacts(l, LEVEL_BY_ID.get(l.levelId)!, startOf(l))].sort();
    };
    expect(turned('a14')).toEqual(['desk.0.model']);
    expect(turned('a15')).toEqual(['desk.0.filter', 'desk.0.repeats']);
    expect(turned('a16')).toEqual(['bot.0.type']);
    // In the last lab both knobs are inside the Maker's playbook.
    expect(turned('a17')).toEqual([]);
    const clean = fundLab('a15');
    const off = fundFacts(LEVEL_BY_ID.get('L8')!, clean.fund(startOf(clean)));
    expect(off.filter((f) => f.quiet).map((f) => f.key)).toEqual(['desk.0.repeats', 'desk.0.filter']);
    const on = fundFacts(LEVEL_BY_ID.get('L8')!, clean.fund(SOLUTIONS.a15!));
    expect(on.some((f) => f.quiet)).toBe(false);
    expect(on.find((f) => f.key === 'desk.0.repeats')!.text).toBe(
      'It drops an item that repeats one from the last 80 ticks.',
    );
  });

  it('read a bot’s rules in order, and mark the ones a knob changes', () => {
    const l = fundLab('a17');
    const fund = l.fund(SOLUTIONS.a17!);
    const [scalper, maker] = fund.bots.map((b) => rulesOf(b.playbook));
    expect(scalper![0]).toMatchObject({ depth: 0, kind: 'If', text: 'Signal age (A) < 1 tick' });
    expect(scalper![1]).toMatchObject({
      depth: 1,
      kind: 'Say',
      text: 'News signal (A) on radio channel 1',
    });
    expect(maker![0]).toMatchObject({ depth: 0, kind: 'If', text: 'Radio silence (channel 1) ≤ 16 ticks' });
    expect(maker!.at(-1)).toMatchObject({ depth: 0, kind: 'Do' });
    const [bySeat0, bySeat1] = knobRules(l, SOLUTIONS.a17!);
    // Nothing the knobs do reaches the Scalper.
    expect(bySeat0!.size).toBe(0);
    const marked = maker!.filter((r) => bySeat1!.has(r.id)).map((r) => r.text);
    // How long it steps aside, and the two closes the second knob adds.
    expect(marked).toEqual([
      'Radio silence (channel 1) ≤ 16 ticks',
      'Position < 0%',
      'Close 100% by taking',
      'Position > 0%',
      'Close 100% by taking',
    ]);
    // A bot lesson's knob shows up the same way: the size rule of the leverage lab.
    const lev = fundLab('a16');
    const rules = rulesOf(lev.fund(SOLUTIONS.a16!).bots[0]!.playbook);
    const changed = knobRules(lev, SOLUTIONS.a16!)[0]!;
    expect(rules.filter((r) => changed.has(r.id)).map((r) => r.kind)).toEqual(['If', 'Do', 'If', 'Do']);
  });
});

describe('coin labs', () => {
  const coin = funds.filter((l) => l.chapter === COIN_CHAPTER.n);
  /** Within 2% of the number the words cite. */
  const near = (measured: number, cited: number) =>
    expect(Math.abs(measured - cited), `${measured} vs ${cited}`).toBeLessThanOrEqual(Math.abs(cited) * 0.02);

  it('are the last chapter, one lab each on crypto levels 2, 3 and 5, every bot on a perpetual', () => {
    expect(CHAPTERS.at(-1)).toBe(COIN_CHAPTER);
    expect(coin.map((l) => [l.id, l.levelId])).toEqual([
      ['a18', 'C2'],
      ['a19', 'C3'],
      ['a20', 'C5'],
    ]);
    for (const l of coin) {
      expect(marketOf(LEVEL_BY_ID.get(l.levelId)!), l.id).toBe('crypto');
      for (const p of grid(l)) expect(l.fund(p).bots.map((b) => b.account)).toEqual(['perp']);
    }
  });

  it('say what the practice days are beside every number of funding or of a rebound', () => {
    const says = (id: string, sentence: string) => {
      const l = fundLab(id);
      expect(l.predict!.why, id).toContain(sentence);
      for (const t of l.tiers) expect(t.paragraphs.join(' '), `${id} ${t.title}`).toContain(sentence);
    };
    says('a19', FUNDING_DAYS);
    says('a20', WAVE_DAYS);
  });

  it('describe a perpetual by its own leverage setting and margin mode', () => {
    const l = fundLab('a18');
    const lv = LEVEL_BY_ID.get('C2')!;
    const text = (p: Setting) => fundFacts(lv, l.fund(p)).map((f) => `${f.label}: ${f.text}`);
    expect(text({ lev: 5, margin: 0 })).toEqual([
      'Scalper: Perpetual on isolated margin: up to 20× its money, long or short. A move of about 4.5% against a position closes it by force.',
    ]);
    expect(text({ lev: 3, margin: 1 })).toEqual([
      'Scalper: Perpetual on cross margin: up to 5× its money, long or short. At full size, a move of about 19.5% against it closes it by force, and takes the account with it.',
    ]);
    const turned = (id: string) => {
      const lab = fundLab(id);
      return [...knobFacts(lab, LEVEL_BY_ID.get(lab.levelId)!, startOf(lab))].sort();
    };
    expect(turned('a18')).toEqual(['bot.0.type']);
    // Who pays funding turns only the playbook: the side, and when it holds.
    expect(turned('a19')).toEqual([]);
    expect(turned('a20')).toEqual(['bot.0.type']);
    // The rules read in a coin market's words.
    const wave = rulesOf(fundLab('a20').fund(SOLUTIONS.a20!).bots[0]!.playbook, COINS.DOGE);
    expect(wave.map((r) => r.text).join(' | ')).not.toMatch(/shares|¢/);
  });

  it('a18: the setting is the room, and 20× is closed by force', () => {
    const l = fundLab('a18');
    const at = (lev: number, margin = 0) => lab(l, { lev, margin });
    const [x1, x5, x10, x20] = [at(0), at(3), at(4), at(5)];
    near(x1.mean, 4_120);
    near(x5.mean, 16_800);
    near(x10.mean, 22_000);
    near(x1.worst, -4_000);
    near(x5.worst, -22_600);
    near(x10.worst, -44_200);
    expect([x1, x5, x10].map((m) => m.forced)).toEqual([0, 0, 0]);
    expect(x20.forced).toBe(7);
    near(x20.mean, -22_700);
    const cross = at(5, 1);
    expect(cross.forced).toBe(4);
    near(cross.mean, -29_400);
    // Below 20× the margin mode changes nothing.
    expect(at(4, 1).mean).toBe(x10.mean);
  });

  it('a19: the side decides who pays, and stepping out costs what it saves', () => {
    const l = fundLab('a19');
    const at = (when: number, side: number) => lab(l, { at: when, side });
    const [longHolds, longOut, shortHolds, shortOut, shortOnly] = [
      at(0, 0),
      at(1, 0),
      at(0, 1),
      at(1, 1),
      at(2, 1),
    ];
    near(longHolds.funding, -22_400);
    near(shortHolds.funding, 22_400);
    expect(Math.abs(longOut.funding)).toBeLessThan(100);
    near(longOut.take + longOut.fees, -24_600);
    near(longHolds.mean, -18_800);
    near(longOut.mean, -18_600);
    near(shortOut.mean, -30_600);
    near(shortOnly.funding, 22_100);
    near(shortOnly.mean, -1_840);
    near(shortHolds.mean, 14_300);
    expect(shortHolds.winRate).toBeCloseTo((100 * 10) / 12, 5);
  });

  it('a20: the pause between the legs is not the end of the wave', () => {
    const l = fundLab('a20');
    const at = (calm: number, lev = 5) => lab(l, { calm, lev });
    for (const calm of [1, 6]) expect(at(calm).forced, `${calm} ticks`).toBe(12);
    near(at(1).mean, -8_900);
    near(at(6).mean, -10_800);
    near(at(2).mean, -9_700);
    near(at(1, 4).mean, 4_200);
    near(at(6, 4).mean, 3_100);
    expect(at(6, 4).forced).toBe(0);
    near(at(7, 4).mean, 10_300);
    near(at(7).mean, 20_600);
    expect(at(7).winRate).toBe(100);
    near(at(10).mean, 19_700);
    near(at(16).mean, 15_700);
    near(at(20).mean, 12_300);
  });
});
