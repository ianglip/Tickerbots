/**
 * Language-model readings for the news lab.
 *
 * The lab asks through the server's own gateway, run in this process: the same provider table, request
 * allowlist, prompt and cache as the game, on the house keys from `.env`. A key goes from the
 * environment into the gateway and nowhere else: nothing here reads one, prints one or writes one.
 * Answers are cached under data/lab/ai/, so a second run of the same days costs nothing.
 */
import type { Reading } from '@tb/desk';
import { loadEnv } from '@tb/marketdata';
import { type AiGateway, AiInputError, createAiGateway, MAX_ITEMS, providerById } from '@tb/server';
import { labPath } from './io.ts';
import { median } from './stats.ts';

export { PROMPT_VERSION } from '@tb/server';

export interface ModelRef {
  /** `provider:model`. */
  id: string;
  provider: string;
  model: string;
}

/** `openai:gpt-6-luna,anthropic` → two models; a provider alone means its default model. */
export function parseModels(list: string): ModelRef[] {
  const out: ModelRef[] = [];
  for (const raw of list.split(',')) {
    const spec = raw.trim();
    if (!spec) continue;
    const cut = spec.indexOf(':');
    const providerId = cut < 0 ? spec : spec.slice(0, cut);
    const provider = providerById(providerId);
    if (!provider) throw new Error(`--llm: "${providerId}" is not a provider the news desk knows`);
    const model = cut < 0 ? provider.defaultModel : spec.slice(cut + 1);
    if (!model) throw new Error(`--llm: "${spec}" names no model`);
    if (!out.some((m) => m.provider === provider.id && m.model === model))
      out.push({ id: `${provider.id}:${model}`, provider: provider.id, model });
  }
  if (out.length === 0)
    throw new Error('--llm wants a list such as openai:gpt-6-luna,anthropic:claude-haiku-5-5');
  return out;
}

/** The server's gateway with its cache, allowance count and (unused) vault under data/lab/ai/. */
export function labGateway(dailyCap: number): AiGateway {
  // The server's loader: reads `.env` into the environment, where the gateway finds the house keys.
  loadEnv();
  return createAiGateway({ env: { dataDir: labPath('ai') }, houseDailyCap: dailyCap });
}

export interface Ask {
  /** Unique in the run, at most 200 characters. */
  id: string;
  text: string;
}

export interface Fetched {
  /** By ask id. */
  readings: Record<string, Reading>;
  asked: number;
  answered: number;
  /** Answers that came from the cache without a call. */
  cached: number;
  /** What went wrong, by message. */
  errors: Record<string, number>;
}

/** Batches in flight at once for one model. The gateway itself reads six items of a batch at a time. */
const BATCHES_AT_ONCE = 3;

/**
 * Read every ask with one model, a few batches at a time. An item that cannot be read is counted
 * under its error and left without a reading; nothing is made up in its place.
 */
export async function fetchReadings(
  gateway: AiGateway,
  model: ModelRef,
  asks: readonly Ask[],
  onBatch?: (done: number, of: number) => void,
): Promise<Fetched> {
  const out: Fetched = { readings: {}, asked: asks.length, answered: 0, cached: 0, errors: {} };
  const fail = (message: string, n: number): void => {
    out.errors[message] = (out.errors[message] ?? 0) + n;
  };
  let next = 0;
  let done = 0;
  const worker = async (): Promise<void> => {
    while (next < asks.length) {
      const items = asks.slice(next, next + MAX_ITEMS);
      next += MAX_ITEMS;
      try {
        const res = await gateway.read({
          provider: model.provider,
          source: 'house',
          model: model.model,
          items,
        });
        for (const r of res.results) {
          out.readings[r.id] = { score: r.score, conf: r.conf };
          out.answered += 1;
          if (r.cached) out.cached += 1;
        }
        for (const e of res.errors) fail(e.error, 1);
      } catch (err) {
        // A request the gateway refuses outright (a model the house key may not run) fails every item.
        if (!(err instanceof AiInputError)) throw err;
        fail(err.message, items.length);
      }
      done += items.length;
      onBatch?.(done, asks.length);
    }
  };
  await Promise.all(Array.from({ length: BATCHES_AT_ONCE }, worker));
  return out;
}

export interface ModelProbe {
  /** Median milliseconds of a few single readings, or null when none came back. */
  ms: number | null;
  error: string | null;
}

/** Time a few single, uncached readings: how long a real answer takes, beside the game's fixed delay. */
export async function probeModel(gateway: AiGateway, model: ModelRef, tries = 3): Promise<ModelProbe> {
  const times: number[] = [];
  let error: string | null = null;
  for (let k = 0; k < tries; k++) {
    try {
      const res = await gateway.test({ provider: model.provider, source: 'house', model: model.model });
      if (res.ok) times.push(res.ms);
      else error = res.error;
    } catch (err) {
      if (!(err instanceof AiInputError)) throw err;
      error = err.message;
    }
    if (error && times.length === 0) break;
  }
  return { ms: times.length ? Math.round(median(times)) : null, error: times.length ? null : error };
}
