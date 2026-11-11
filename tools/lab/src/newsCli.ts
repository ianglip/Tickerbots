/**
 * npm run lab -- news [options]
 *
 *   --days 120          practice days in the ladder (the six made-up companies in turn)
 *   --seed 700000       first seed of those days
 *   --sensitivity       also play the Newsroom on days drawn with a changed wire
 *   --llm a:m,b:m       also ask language models for readings (provider:model; a provider alone
 *                       means its default model), on the house keys from .env
 *   --llm-cap 8000      most readings the house keys may make for the lab today
 *   --before FILE       with --llm: a result an earlier run saved (a copy of news.json). Its numbers
 *                       for the same models on the same days are shown beside this run's, which is
 *                       how a change to the reader's prompt is judged
 *   --fixture 24        with --llm: record the first N days' readings in
 *                       tools/lab/test/fixtures/newsroom-llm.json, so they replay offline
 *   --real              also measure the recorded real days (data/news, data/frames/sip)
 *   --real-llm-days N   with --real and --llm: send the language models the most recent N real days
 *                       only (default: all of them, newest first, for as long as the allowance lasts)
 *   --workers 8         threads that play the real days (0 or 1: play them here, one after another)
 *   --out, --md         where to write (default data/lab/news.json and data/lab/news.md)
 *   --quiet
 *
 * Everything is written under the git-ignored data/lab/, except the fixture, which holds readings of
 * made-up headlines only.
 */
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { type LlmChoice, MODELS, type Reading } from '@tb/desk';
import { UNITS_PER_DOLLAR } from '@tb/engine';
import { labPath, ROOT, readJson, userPath, writeJson, writeText } from './io.ts';
import {
  buildDay,
  type DayReadings,
  fixtureJson,
  LEAD_NOTE,
  LLM_LATENCY_TICKS,
  type LlmModelInfo,
  llmAsks,
  llmBefore,
  makeFixture,
  NEWS_SEED0,
  type NewsResult,
  practiceDays,
  runLlmFunds,
  runNewsLadder,
  runNewsSensitivity,
  SHIPPED_CALL,
  STAND_IN,
  TUNING_OFFSET,
  tuneCalls,
} from './news.ts';
import {
  fetchReadings,
  labGateway,
  type ModelProbe,
  type ModelRef,
  PROMPT_VERSION,
  parseModels,
  probeModel,
} from './newsLlm.ts';
import { loadRealDays, type RealReader, realAsks, runRealDays } from './newsReal.ts';
import { type RealPool, realPool } from './newsRealPool.ts';
import { newsMarkdown, newsText } from './newsReport.ts';
import { DEFAULT_WORKERS } from './pool.ts';
import { dataRoot } from './series.ts';

const OPTIONS = {
  days: { type: 'string', default: '120' },
  seed: { type: 'string', default: String(NEWS_SEED0) },
  sensitivity: { type: 'boolean', default: false },
  llm: { type: 'string' },
  'llm-cap': { type: 'string', default: '8000' },
  before: { type: 'string' },
  fixture: { type: 'string' },
  real: { type: 'boolean', default: false },
  'real-llm-days': { type: 'string' },
  workers: { type: 'string', default: String(DEFAULT_WORKERS) },
  out: { type: 'string' },
  md: { type: 'string' },
  quiet: { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
} as const;

export const FIXTURE_PATH = resolve(ROOT, 'tools/lab/test/fixtures/newsroom-llm.json');

/** Practice days a language model's call scores are tried on. */
const TUNING_DAYS = 24;

function int(v: string | undefined, name: string, min: number): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min) throw new Error(`--${name} wants a whole number of at least ${min}`);
  return n;
}

export async function newsMain(argv: string[]): Promise<number> {
  const { values: v, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  if (v.help || positionals.length) {
    console.log(
      'usage: npm run lab -- news [--days 120] [--seed 700000] [--sensitivity] [--llm openai:gpt-6-luna,anthropic:claude-haiku-5-5] [--fixture 24] [--real] [--real-llm-days 60] [--workers 8]',
    );
    return v.help ? 0 : 1;
  }
  const started = performance.now();
  const say = (line: string): void => {
    if (!v.quiet) console.log(line);
  };
  const seed0 = int(v.seed, 'seed', 0);
  const days = practiceDays(int(v.days, 'days', 2), seed0);
  say(`lab news: ${days.length} practice days from seed ${seed0}`);
  say(LEAD_NOTE);

  const ladder = runNewsLadder(days, undefined, (rung) => say(`  ladder: ${rung.label}`));
  const sensitivity = v.sensitivity
    ? runNewsSensitivity(days, undefined, (c) => say(`  what if: ${c.label}`))
    : null;

  let llm: NewsResult['llm'] = null;
  let real: NewsResult['real'] = null;
  const realReaders: RealReader[] = [];
  const realModels: LlmModelInfo[] = [];

  const realDays = v.real ? loadRealDays() : [];
  // Newest first: what a language model is asked first is what it has read when its allowance ends.
  const realDates = [...new Set(realDays.map((d) => d.date))].sort().reverse();
  if (v.real) {
    say(`  real days: ${realDates.length} days, ${realDays.length} day-and-stock pairs`);
    realReaders.push(
      { id: MODELS.lexicon.name, model: 'lexicon' },
      { id: MODELS.bayes.name, model: 'bayes' },
    );
  }

  if (v.llm) {
    const models = parseModels(v.llm);
    const gateway = labGateway(int(v['llm-cap'], 'llm-cap', 0));
    // Call scores are tried on days of their own, so the ladder's days stay held out.
    const tuningDays = practiceDays(TUNING_DAYS, seed0 + TUNING_OFFSET);
    const asks = [...days, ...tuningDays].flatMap((d) =>
      llmAsks(buildDay(d), STAND_IN).map((it) => ({ id: `${d.key}|${it.id}`, text: it.text })),
    );
    say(`  language models: ${asks.length} wire headlines for each of ${models.map((m) => m.id).join(', ')}`);
    const got = await Promise.all(
      models.map(async (m) => {
        const probe = await probeModel(gateway, m);
        const practice = await fetchReadings(gateway, m, asks, (done, of) =>
          say(`    ${m.id}: ${done} of ${of} practice headlines`),
        );
        return { m, probe, practice };
      }),
    );
    const info = (
      m: ModelRef,
      probe: ModelProbe,
      f: Awaited<ReturnType<typeof fetchReadings>>,
    ): LlmModelInfo => ({
      id: m.id,
      provider: m.provider,
      model: m.model,
      asked: f.asked,
      answered: f.answered,
      cached: f.cached,
      errors: f.errors,
      probeMs: probe.ms,
      probeError: probe.error,
    });
    const byDay = (flat: Readonly<Record<string, Reading>>): DayReadings => {
      const out: Record<string, Record<string, Reading>> = {};
      for (const [id, reading] of Object.entries(flat)) {
        const cut = id.indexOf('|');
        const day = id.slice(0, cut);
        out[day] ??= {};
        out[day][id.slice(cut + 1)] = reading;
      }
      return out;
    };
    say('  language models: trying call scores, then playing the funds');
    const answered = got
      .filter((g) => g.practice.answered > 0)
      .map((g) => {
        const readings = byDay(g.practice.readings);
        const choice: LlmChoice = { provider: g.m.provider, model: g.m.model, key: 'house' };
        return {
          id: g.m.id,
          provider: g.m.provider,
          readings,
          tuning: tuneCalls(tuningDays, g.m.id, choice, readings),
        };
      });
    llm = {
      ...runLlmFunds(days, ladder.outcomes.newsroom!, answered),
      models: got.map((g) => info(g.m, g.probe, g.practice)),
      latencyTicks: LLM_LATENCY_TICKS,
      costPerHeadline: MODELS.llm.cost / UNITS_PER_DOLLAR,
      promptVersion: PROMPT_VERSION,
    };

    if (v.before !== undefined) {
      const earlier = readJson<Partial<NewsResult>>(userPath(v.before));
      if (earlier.kind !== 'news' || !earlier.days || !earlier.ladder)
        throw new Error(`--before: ${v.before} is not a result saved by "npm run lab -- news"`);
      const before = llmBefore(
        earlier as NewsResult,
        days,
        answered.map((a) => a.id),
      );
      if (before) llm.before = before;
      say(
        before
          ? `  before: prompt version ${before.promptVersion}, measured ${before.created.slice(0, 10)}`
          : `  before: ${v.before} has no readings from these models on these days, so it is not shown`,
      );
    }

    if (v.fixture !== undefined) {
      const n = Math.min(days.length, int(v.fixture, 'fixture', 1));
      const fx = makeFixture(days.slice(0, n), Object.fromEntries(answered.map((a) => [a.id, a.readings])), {
        promptVersion: PROMPT_VERSION,
        recorded: new Date().toISOString().slice(0, 10),
        seed0,
      });
      writeText(FIXTURE_PATH, fixtureJson(fx));
      say(`  wrote ${FIXTURE_PATH} (${n} days, ${answered.length} model${answered.length === 1 ? '' : 's'})`);
    }

    if (v.real) {
      const limit =
        v['real-llm-days'] === undefined ? realDates.length : int(v['real-llm-days'], 'real-llm-days', 0);
      const sent = realDates.slice(0, limit);
      say(`  language models: ${sent.length} of ${realDates.length} real days, newest first`);
      const fetched = got.map(({ m }) => ({
        m,
        choice: { provider: m.provider, model: m.model, key: 'house' } satisfies LlmChoice,
        f: { readings: {}, asked: 0, answered: 0, cached: 0, errors: {} } as Awaited<
          ReturnType<typeof fetchReadings>
        >,
      }));
      // One day at a time, every model at once: if the allowance runs out, they have read the same days.
      for (const [k, date] of sent.entries()) {
        const days = realDays.filter((d) => d.date === date);
        await Promise.all(
          fetched.map(async (x) => {
            const part = await fetchReadings(gateway, x.m, realAsks(days, x.choice));
            Object.assign(x.f.readings, part.readings);
            x.f.asked += part.asked;
            x.f.answered += part.answered;
            x.f.cached += part.cached;
            for (const [e, n] of Object.entries(part.errors)) x.f.errors[e] = (x.f.errors[e] ?? 0) + n;
          }),
        );
        if ((k + 1) % 10 === 0 || k + 1 === sent.length)
          say(
            `    ${k + 1} of ${sent.length} days: ${fetched.map((x) => `${x.m.id} ${x.f.answered} of ${x.f.asked} headlines`).join(', ')}`,
          );
      }
      for (const { m, choice, f } of fetched) {
        realModels.push(info(m, got.find((g) => g.m === m)!.probe, f));
        if (f.answered === 0) continue;
        // A second row at the call score that did best on practice days, when it calls other headlines
        // than 20 does: a model that scores nothing between the two is one reader, not two.
        const call = answered.find((a) => a.id === m.id)?.tuning.wire ?? SHIPPED_CALL;
        const [low, high] = [Math.min(call, SHIPPED_CALL), Math.max(call, SHIPPED_CALL)];
        const differs = Object.values(f.readings).some(
          (r) => Math.abs(r.score) >= low && Math.abs(r.score) < high,
        );
        realReaders.push({
          id: m.id,
          model: 'llm',
          llm: choice,
          readings: f.readings,
          calls: differs ? [SHIPPED_CALL, call] : [SHIPPED_CALL],
        });
      }
    }
  }

  if (v.real) {
    const workers = int(v.workers, 'workers', 0);
    const pool: RealPool | null = workers > 1 ? realPool(workers, dataRoot(), say) : null;
    try {
      real = {
        ...(await runRealDays(realDays, realReaders, { exec: pool?.exec, say: (line) => say(`  ${line}`) })),
        models: realModels,
      };
    } finally {
      await pool?.close();
    }
  }

  const result: NewsResult = {
    kind: 'news',
    created: new Date().toISOString(),
    seed0,
    days,
    note: LEAD_NOTE,
    ladder,
    sensitivity,
    llm,
    real,
    elapsedMs: Math.round(performance.now() - started),
  };
  const out = v.out ? userPath(v.out) : labPath('news.json');
  const md = v.md ? userPath(v.md) : labPath('news.md');
  writeJson(out, result);
  writeText(md, newsMarkdown(result));
  console.log(newsText(result));
  console.log(`\nsaved ${out} and ${md} (${(result.elapsedMs / 1000).toFixed(1)} s)`);
  return 0;
}
