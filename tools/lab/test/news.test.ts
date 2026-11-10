/**
 * The news lab, offline: the ladder on a handful of held-out days, and a replay of the recorded
 * language-model readings in fixtures/newsroom-llm.json. Nothing here calls a provider or needs a key:
 * only src/news.ts and src/newsReport.ts are imported, and neither has network code.
 */
import { readFileSync } from 'node:fs';
import { NEWS_PIT, NEWSROOM, NEWSROOM_MAKER, newsroomScalper } from '@tb/content';
import { nodeCount, validate } from '@tb/playbook';
import { describe, expect, it } from 'vitest';
import {
  buildDay,
  CALL_SCORES,
  fixtureDays,
  fixtureJson,
  fixtureReadings,
  HOUSE_READERS,
  headlineAccuracy,
  headlineKind,
  LEAD_NOTE,
  type LlmRun,
  ladderRungs,
  llmAsks,
  llmBefore,
  llmWireDesk,
  makeFixture,
  NEWS_SEED0,
  type NewsFixture,
  type NewsResult,
  pairedDiff,
  playRung,
  practiceDays,
  rebuiltMaker,
  rebuiltScalper,
  runLlmFunds,
  runNewsLadder,
  runNewsSensitivity,
  STAND_IN,
  secondOpinionScalper,
  summarizeNews,
  tuneCalls,
} from '../src/news.ts';
import { newsFindings, newsMarkdown } from '../src/newsReport.ts';

const DAYS = practiceDays(12);
const ladder = runNewsLadder(DAYS);
const rung = (id: string) => ladder.rungs.find((r) => r.id === id)!;

describe('practice days', () => {
  it('takes the six companies in turn, each on a seed of its own', () => {
    expect(DAYS.map((d) => d.symbol).slice(0, 6)).toEqual(['NOVR', 'HLXB', 'KRNL', 'ORBF', 'SOLV', 'PXLS']);
    expect(new Set(DAYS.map((d) => d.key)).size).toBe(12);
    expect(new Set(practiceDays(120).map((d) => d.seed)).size).toBe(120);
    expect(practiceDays(7)).toEqual(practiceDays(120).slice(0, 7));
    expect(DAYS[0]!.seed).toBeGreaterThanOrEqual(NEWS_SEED0);
  });
});

describe('the ladder on twelve held-out days', () => {
  it('loses without a desk: the Scalper never trades and news runs the Maker over', () => {
    const none = ladder.outcomes.none!;
    expect(none.every((d) => d.pnl < 0)).toBe(true);
    expect(none.every((d) => d.bots[0] === 0)).toBe(true);
    expect(rung('none').summary.bill).toBe(0);
  });

  it('profits on every day as shipped, and wins the pit on most', () => {
    const x = rung('newsroom').summary;
    expect(x.winShare).toBe(1);
    expect(x.worst).toBeGreaterThan(5_000);
    expect(x.mean).toBeGreaterThan(30_000);
    expect(x.firstShare).toBeGreaterThanOrEqual(0.75);
    expect(x.forcedCloses).toBe(0);
    expect(x.bots.every((b) => b.wins >= 10)).toBe(true);
  });

  it('is better for the radio on most days', () => {
    const radio = ladder.extras.find((e) => e.a === 'newsroom' && e.b === 'silent')!;
    expect(radio.better).toBeGreaterThanOrEqual(0.75);
    expect(radio.mean).toBeGreaterThan(5_000);
    // Without the radio the Maker is on the wrong side of most stories.
    expect(rung('silent').summary.bots[1]!.mean).toBeLessThan(0);
    expect(rung('newsroom').summary.bots[1]!.mean).toBeGreaterThan(0);
  });

  it('earns more with each better reader', () => {
    expect(rung('lexicon').summary.mean).toBeGreaterThan(rung('none').summary.mean);
    expect(rung('bayes').summary.mean).toBeGreaterThan(rung('lexicon').summary.mean);
    expect(rung('wire').summary.mean).toBeGreaterThan(rung('bayes').summary.mean);
    expect(rung('newsroom').summary.mean).toBeGreaterThan(rung('filings').summary.mean);
    // Filters are what stop the classifier calling repeats and loud headlines about nothing.
    expect(rung('bayes').summary.falseAlarms).toBeGreaterThan(0);
    expect(rung('wire').summary.falseAlarms).toBe(0);
  });

  it('measures each step on the same days', () => {
    for (let k = 1; k < ladder.rungs.length; k++) {
      const step = ladder.rungs[k]!.vsPrev!;
      expect(step.against).toBe(ladder.rungs[k - 1]!.id);
      expect(step.mean).toBeCloseTo(ladder.rungs[k]!.summary.mean - ladder.rungs[k - 1]!.summary.mean, 6);
    }
    expect(playRung(DAYS, ladderRungs()[6]!)).toEqual(ladder.outcomes.newsroom);
  });

  it('summarises and pairs plain numbers correctly', () => {
    const day = (pnl: number, rank = 1) => ({
      ...ladder.outcomes.newsroom![0]!,
      pnl,
      score: pnl,
      bots: [pnl, 0],
      rank,
    });
    const a = [day(10), day(-2, 3), day(4), day(8)];
    const b = [day(1), day(1), day(1), day(1)];
    const x = summarizeNews(a);
    expect(x.mean).toBe(5);
    expect(x.winShare).toBe(0.75);
    expect(x.worst).toBe(-2);
    expect(x.firstShare).toBe(0.75);
    expect(x.t).toBeCloseTo(x.mean / x.se, 12);
    expect(x.bots[0]).toEqual({ mean: 5, wins: 3 });
    const d = pairedDiff(a, b);
    expect(d.mean).toBe(4);
    expect(d.better).toBe(0.75);
    expect(d.behind).toBe(0.25);
    expect(pairedDiff(a, a)).toMatchObject({ mean: 0, better: 0, behind: 0 });
  });
});

describe('what-if days', () => {
  const picked = runNewsSensitivity(DAYS, [
    { id: 'shipped', group: 'lead', label: 'as shipped' },
    {
      id: 'nolead',
      group: 'lead',
      label: 'no lead',
      wire: { lag: [0, 0], ramp: [1, 1], lead: [0, 0], reports: 0 },
    },
  ]);

  it('replays the shipped day unchanged', () => {
    expect(picked[0]!.summary).toEqual(rung('newsroom').summary);
  });

  it('shows the profit is the lead: with none, most of it is gone', () => {
    expect(picked[1]!.summary.mean).toBeLessThan(rung('newsroom').summary.mean / 2);
  });
});

describe('the lab’s playbooks', () => {
  it('rebuilds the shipped bots node for node', () => {
    expect(rebuiltScalper()).toEqual(newsroomScalper());
    expect(rebuiltMaker()).toEqual(NEWSROOM_MAKER);
  });

  it('adds one block for the second opinion, inside the News Pit budget', () => {
    const pb = secondOpinionScalper();
    expect(validate(pb, { tier: 9, budget: NEWS_PIT.budget })).toEqual([]);
    expect(nodeCount(pb)).toBe(32);
    expect(nodeCount(pb)).toBeLessThanOrEqual(NEWS_PIT.budget);
  });

  it('changes only the call score when one is given', () => {
    for (const pb of [rebuiltScalper(5), rebuiltMaker(5), secondOpinionScalper(5)]) {
      expect(validate(pb, { tier: 9, budget: NEWS_PIT.budget }), pb.name).toEqual([]);
    }
    const changed = (a: object, b: object) => {
      const x = JSON.stringify(a).split('"');
      const y = JSON.stringify(b).split('"');
      return x.filter((part, i) => part !== y[i]);
    };
    expect(changed(rebuiltScalper(5), rebuiltScalper())).toEqual(['5', '-5']);
    expect(changed(rebuiltMaker(5), rebuiltMaker())).toEqual(['5', '-5']);
    expect(changed(secondOpinionScalper(5), secondOpinionScalper())).toEqual(['5', '-5']);
  });
});

describe('headline kinds', () => {
  it('knows every wire headline, and which ones move the price', () => {
    let seen = 0;
    for (const d of DAYS) {
      for (const item of buildDay(d).news) {
        if (item.source !== 'wire' || item.symbol !== d.symbol) continue;
        const kind = headlineKind(item.headline);
        expect(kind, item.headline).not.toBeNull();
        const moves = kind === 'plain' || kind === 'tricky' || kind === 'report' || kind === 'mixed';
        expect(item.truth!.dir !== 0, item.headline).toBe(moves);
        seen += 1;
      }
    }
    expect(seen).toBeGreaterThan(100);
  });

  it('shows the classifier reading tricky wording the word counter cannot', () => {
    const rows = headlineAccuracy(DAYS, HOUSE_READERS);
    const tricky = rows.filter((r) => r.kind === 'tricky');
    expect(tricky.map((r) => r.reader)).toEqual(['Word counter', 'House classifier']);
    expect(tricky[1]!.right).toBeGreaterThan(tricky[0]!.right * 3);
    expect(tricky[0]!.wrong).toBeGreaterThan(tricky[1]!.wrong);
    for (const r of rows) expect(r.right + r.wrong + r.alarms + r.silent + r.unread).toBe(r.n);
  });
});

describe('recorded language-model readings', () => {
  const text = readFileSync(new URL('./fixtures/newsroom-llm.json', import.meta.url), 'utf8');
  const fx = JSON.parse(text) as NewsFixture;
  const days = fixtureDays(fx);
  const models = Object.keys(fx.models);
  const loaded = models.map((id) => ({ id, provider: id.split(':')[0]!, ...fixtureReadings(fx, id) }));
  const shipped = playRung(days, ladderRungs().find((r) => r.id === 'newsroom')!);
  const run = runLlmFunds(days, shipped, loaded);
  const diff = (id: string, a: string, b: string) =>
    run.funds[id]!.diffs.find((d) => d.a === `${id}/${a}` && d.b === b)!;

  it('covers the lab’s first days with readings of made-up headlines, and nothing else', () => {
    expect(days).toEqual(practiceDays(days.length, fx.seed0));
    expect(fx.seed0).toBe(NEWS_SEED0);
    expect(days.length).toBeGreaterThanOrEqual(24);
    expect(models.length).toBeGreaterThan(0);
    expect(Object.keys(fx).sort()).toEqual(['days', 'models', 'note', 'promptVersion', 'recorded', 'seed0']);
    // A reading is two whole numbers and a hash: there is nowhere for a key or a headline to hide.
    for (const byDay of Object.values(fx.models)) {
      for (const byItem of Object.values(byDay)) {
        for (const r of Object.values(byItem)) {
          expect(r).toHaveLength(3);
          expect(Number.isInteger(r[0]) && Math.abs(r[0]) <= 100).toBe(true);
          expect(Number.isInteger(r[1]) && r[1] >= 0 && r[1] <= 100).toBe(true);
          expect(r[2]).toMatch(/^[0-9a-f]{8}$/);
        }
      }
    }
  });

  it('still matches the headlines the wire writes today, with none left unread', () => {
    for (const m of loaded) {
      expect(m.stale, m.id).toEqual([]);
      for (const d of days) {
        for (const it of llmAsks(buildDay(d), STAND_IN)) {
          expect(m.readings[d.key]![it.id], `${m.id} ${d.key} ${it.id}`).toBeDefined();
        }
      }
      expect(run.funds[m.id]!.wire.summary.unread).toBe(0);
      expect(run.funds[m.id]!.second.summary.unread).toBe(0);
    }
  });

  it('is written exactly as the lab writes it', () => {
    const again = makeFixture(days, Object.fromEntries(loaded.map((m) => [m.id, m.readings])), {
      promptVersion: fx.promptVersion,
      recorded: fx.recorded,
      seed0: fx.seed0,
    });
    expect(fixtureJson(again)).toBe(text);
  });

  it('prices the seat before any model sits in it', () => {
    // The classifier's own readings, two ticks later and at $10 a headline, earn less...
    expect(run.echo.diffs[0]!.b).toBe('newsroom');
    expect(run.echo.diffs[0]!.mean).toBeLessThan(-3_000);
    // ...and a second opinion that only agrees earns more, by trading a confirmed story for longer.
    expect(run.echo.diffs[1]!.mean).toBeGreaterThan(2_000);
  });

  it('replays both funds for every recorded model', () => {
    for (const id of models) {
      const f = run.funds[id]!;
      // A fund on a real model's readings is in profit on every one of these days...
      expect(f.wire.summary.winShare, id).toBe(1);
      expect(f.second.summary.winShare, id).toBe(1);
      // ...and earns what the stand-in earns, to within $1,000 a day: on these days the models call
      // the stories the classifier calls. In the classifier's seat that is still less than the
      // classifier makes, because the reading lands two ticks later and costs more. Beside the
      // classifier, as a second opinion, it is more.
      expect(Math.abs(diff(id, 'wire', 'echo/wire').mean), id).toBeLessThan(1_000);
      expect(Math.abs(diff(id, 'second', 'echo/second').mean), id).toBeLessThan(1_000);
      expect(diff(id, 'wire', 'newsroom').mean, id).toBeLessThan(-3_000);
      expect(diff(id, 'second', 'newsroom').mean, id).toBeGreaterThan(2_000);
    }
  });

  it('shows the models calling the stories at the shipped call score, and nothing else', () => {
    const row = (reader: string, kind: string) =>
      run.accuracy.find((r) => r.reader === reader && r.kind === kind)!;
    for (const id of models) {
      // Every plain story the classifier calls is called, and none the wrong way...
      expect(row(id, 'plain').silent, id).toBe(0);
      expect(row(id, 'plain').wrong, id).toBe(0);
      // ...tricky wording fools the classifier and not the models...
      expect(row(id, 'tricky').wrong, id).toBe(0);
      expect(row(id, 'tricky').right, id).toBeGreaterThanOrEqual(row('House classifier', 'tricky').right);
      // ...and what moves nothing is left alone: loud and quiet headlines, and repeats, which a model
      // knows by their label and the classifier calls again.
      expect(row(id, 'loud').alarms, id).toBe(0);
      expect(row(id, 'quiet').alarms, id).toBe(0);
      expect(row(id, 'repeat').alarms, id).toBe(0);
    }
    expect(row('House classifier', 'plain').silent).toBe(0);
    expect(row('House classifier', 'tricky').wrong).toBeGreaterThan(0);
    expect(row('House classifier', 'loud').alarms).toBeGreaterThan(0);
    expect(row('House classifier', 'repeat').alarms).toBeGreaterThan(0);
  });

  it('holds scores that use the scale: nothing, or news of 30 or more either way', () => {
    // The reader's prompt leaves no small news, so any call score up to 30 makes the same calls. This
    // is what lets a language model sit behind the same minimum score as the in-house readers.
    let news = 0;
    for (const byDay of Object.values(fx.models)) {
      for (const byItem of Object.values(byDay)) {
        for (const [score] of Object.values(byItem)) {
          expect(score === 0 || Math.abs(score) >= 30, String(score)).toBe(true);
          if (score !== 0) news += 1;
        }
      }
    }
    expect(news).toBeGreaterThan(100);
  });

  it('tries call scores and keeps the one that made most', () => {
    const m = loaded[0]!;
    const some = days.slice(0, 6);
    const t = tuneCalls(some, m.id, { provider: m.provider, key: 'house' }, m.readings);
    expect(t.days).toBe(6);
    expect(t.tried.map((x) => x.call)).toEqual(CALL_SCORES);
    expect(t.tried.find((x) => x.call === t.wire)!.wire).toBe(Math.max(...t.tried.map((x) => x.wire)));
    expect(t.tried.find((x) => x.call === t.second)!.second).toBe(Math.max(...t.tried.map((x) => x.second)));
    // At the shipped call score the tried funds are the funds of the replay above.
    const at20 = t.tried.find((x) => x.call === 20)!;
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const wire = playRung(some, {
      id: 'check',
      label: 'check',
      fund: (d) => ({ ...NEWSROOM, desk: llmWireDesk(STAND_IN), readings: { wire: m.readings[d.key]! } }),
    });
    expect(at20.wire).toBeCloseTo(mean(wire.map((x) => x.pnl)), 6);
  });

  describe('beside an earlier run of the same models', () => {
    const m = loaded[0]!;
    const some = days.slice(0, 6);
    // An earlier prompt, made up: the same readings with every score a quarter the size, so most
    // true stories fall under the call score.
    const quieter = Object.fromEntries(
      some.map((d) => [
        d.key,
        Object.fromEntries(
          Object.entries(m.readings[d.key]!).map(([id, r]) => [id, { ...r, score: Math.trunc(r.score / 4) }]),
        ),
      ]),
    );
    const result = (llm: LlmRun, promptVersion: number, created: string): NewsResult => ({
      kind: 'news',
      created,
      seed0: fx.seed0,
      days: some,
      note: LEAD_NOTE,
      ladder: {
        rungs: [
          {
            id: 'newsroom',
            label: 'The Newsroom',
            summary: summarizeNews(shipped.slice(0, 6)),
            vsPrev: null,
          },
        ],
        extras: [],
        outcomes: {},
      },
      sensitivity: null,
      llm: { ...llm, models: [], latencyTicks: 4, costPerHeadline: 10, promptVersion },
      real: null,
      elapsedMs: 0,
    });
    const earlier = result(
      runLlmFunds(some, shipped.slice(0, 6), [{ id: m.id, provider: m.provider, readings: quieter }]),
      3,
      '2026-11-10T14:00:00.000Z',
    );
    const now = result(
      runLlmFunds(some, shipped.slice(0, 6), [{ id: m.id, provider: m.provider, readings: m.readings }]),
      4,
      '2026-11-10T16:00:00.000Z',
    );
    const before = llmBefore(earlier, some, [m.id, 'lab:another'])!;

    it('keeps the earlier numbers of the models both runs asked', () => {
      expect(before.promptVersion).toBe(3);
      expect(before.created).toBe(earlier.created);
      expect(before.shipped).toBe(now.ladder.rungs[0]!.summary.mean);
      expect(Object.keys(before.funds)).toEqual([m.id]);
      expect(new Set(before.accuracy.map((r) => r.reader))).toEqual(new Set([m.id]));
      expect(before.funds[m.id]).toEqual(earlier.llm!.funds[m.id]);
    });

    it('has nothing to show when the two runs cannot be compared', () => {
      // No model in common, other days, or an earlier run that asked no model.
      expect(llmBefore(earlier, some, ['lab:another'])).toBeNull();
      expect(llmBefore(earlier, some.slice(1), [m.id])).toBeNull();
      expect(llmBefore(earlier, practiceDays(6, fx.seed0 + 1), [m.id])).toBeNull();
      expect(llmBefore({ ...earlier, llm: null }, some, [m.id])).toBeNull();
    });

    it('shows both prompts side by side in the report, and only when asked', () => {
      const row = (r: NewsResult, kind: string) =>
        r.llm!.accuracy.find((x) => x.reader === m.id && x.kind === kind)!;
      // The made-up earlier prompt was the quieter one.
      expect(row(now, 'plain').right).toBeGreaterThan(row(earlier, 'plain').right);
      const withBefore: NewsResult = { ...now, llm: { ...now.llm!, before } };
      const md = newsMarkdown(withBefore);
      expect(md).toContain('## The reader’s prompt, before and after: headlines');
      expect(md).toContain('## The reader’s prompt, before and after: the two funds');
      const cell = (r: NewsResult) => {
        const x = row(r, 'plain');
        return `${x.right} / ${x.wrong} / ${x.silent} of ${x.n}`;
      };
      expect(md).toContain(`| ${m.id} | version 3 | ${cell(earlier)} |`);
      expect(md).toContain(`| ${m.id} | version 4 | ${cell(now)} |`);
      expect(md).toContain('| House classifier | none |');
      expect(md).toContain(`| ${m.id}, in place of the classifier | version 3 |`);
      expect(md).toContain(`| ${m.id}, as a second opinion | version 4 |`);
      const said = newsFindings(withBefore).find((line) => line.includes('in brackets'))!;
      expect(said).toContain(`${m.id} under prompt version 4, with version 3 in brackets`);
      expect(said).toContain(
        `right on ${row(now, 'plain').right} (${row(earlier, 'plain').right}) of ${row(now, 'plain').n} plain stories`,
      );
      expect(newsMarkdown(now)).not.toContain('before and after');
      expect(newsFindings(now).some((line) => line.includes('in brackets'))).toBe(false);
    });
  });
});
