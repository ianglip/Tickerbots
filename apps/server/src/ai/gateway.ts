/**
 * The news desk's readers. A reader is a language model at one of the providers
 * in providers.ts: it is given one news item and says how the stock is likely
 * to move. It runs on a house key (ours, from `.env`, with a daily allowance
 * and a short list of cheap models) or on the player's own key from the vault.
 *
 * SAFETY: a key goes from `.env` or the vault into a request header and nowhere
 * else. Nothing here returns one, logs one or puts one in an error.
 */
import type { FetchLike } from './adapters.ts';
import { HouseBudget, type Reading, ReadingCache, readingKey } from './cache.ts';
import { ChatClient } from './chat.ts';
import { parseReading } from './parse.ts';
import { systemPrompt, userMessage } from './prompt.ts';
import { PROVIDERS, type Provider, type ProviderId, providerById } from './providers.ts';
import { KeyVault, VaultError } from './vault.ts';

export const MAX_ITEMS = 64;
export const MAX_TEXT = 4_000;
export const MAX_INSTRUCTIONS = 2_000;
export const MAX_ID = 200;
export const MAX_KEY = 400;
export const DEFAULT_HOUSE_CAP = 5_000;
const CONCURRENCY = 6;
const DEFAULT_TIMEOUT_MS = 20_000;
/** A key is printable ASCII with no spaces: it travels in an HTTP header. */
const KEY_CHARS = /^[\x21-\x7E]+$/;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}$/;
/** What the test button reads: plainly good news, so any working model answers with a score. */
const TEST_ITEM = 'Acme Corp raises its full-year profit forecast after a record quarter.';

export type KeySource = 'house' | 'own';

export interface AiDeps {
  /** Where the vault and the cache live: `loadEnv()` in the server, a temporary folder in tests. */
  env: { dataDir: string };
  fetch?: FetchLike;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Finds a house key by the name of its environment variable. Defaults to the process environment. */
  houseKey?: (envName: string) => string | undefined;
  /** Readings the house keys may make per UTC day. Defaults to TB_AI_HOUSE_DAILY_CAP, then 5000. */
  houseDailyCap?: number;
  timeoutMs?: number;
}

export interface ReadResult extends Reading {
  id: string;
  /** True when the reading came from disk and no provider was called. */
  cached: boolean;
}

export interface ReadError {
  id: string;
  error: string;
}

export interface ReadResponse {
  results: ReadResult[];
  errors: ReadError[];
}

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  /** The short list to offer. A player's own key may name any other model the provider has. */
  models: string[];
  /** The models the house key runs. */
  houseModels: string[];
  defaultModel: string;
  /** Whether this server has a house key for the provider. */
  house: boolean;
  own: { set: boolean; last4?: string };
}

export interface ProvidersResponse {
  providers: ProviderInfo[];
  house: { cap: number; used: number };
}

export type TestResponse = { ok: true; ms: number; model: string } | { ok: false; error: string };

/** A request the caller got wrong. The message is a plain sentence that is safe to show. */
export class AiInputError extends Error {
  override name = 'AiInputError';
}

type ItemOutcome = { ok: true; reading: Reading; cached: boolean } | { ok: false; error: string };

interface Target {
  provider: Provider;
  source: KeySource;
  model: string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function usableKey(key: string | null | undefined): string | null {
  const k = key?.trim() ?? '';
  return k !== '' && k.length <= MAX_KEY && KEY_CHARS.test(k) ? k : null;
}

function houseCap(deps: AiDeps): number {
  if (deps.houseDailyCap !== undefined) return Math.max(0, Math.floor(deps.houseDailyCap));
  const raw = process.env.TB_AI_HOUSE_DAILY_CAP?.trim() ?? '';
  return /^\d{1,9}$/.test(raw) ? Number(raw) : DEFAULT_HOUSE_CAP;
}

function noKey(provider: Provider, source: KeySource): string {
  return source === 'house'
    ? `There is no house key for ${provider.name} on this server.`
    : `Add your ${provider.name} key first.`;
}

/** Runs `work` over `items`, at most `limit` at a time. `work` must not throw. */
async function pool<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) await work(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

const realFetch: FetchLike = (url, init) => fetch(url, init);
const realSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class AiGateway {
  private readonly vault: KeyVault;
  private readonly cache: ReadingCache;
  private readonly budget: HouseBudget;
  private readonly client: ChatClient;
  private readonly now: () => number;
  private readonly lookup: (envName: string) => string | undefined;
  /** Readings on their way, so the same item asked twice at once is one call. */
  private readonly inflight = new Map<string, Promise<ItemOutcome>>();

  constructor(deps: AiDeps) {
    const dataDir = deps.env.dataDir;
    this.now = deps.now ?? Date.now;
    this.vault = new KeyVault(dataDir);
    this.cache = new ReadingCache(dataDir);
    this.budget = new HouseBudget(dataDir, houseCap(deps), this.now);
    this.client = new ChatClient({
      fetch: deps.fetch ?? realFetch,
      sleep: deps.sleep ?? realSleep,
      timeoutMs: deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });
    this.lookup = deps.houseKey ?? ((envName) => process.env[envName]);
  }

  /** Every provider, the models to offer for it, and which keys this server holds for it. Never a key. */
  providers(): ProvidersResponse {
    let own = new Map<string, string>();
    try {
      own = this.vault.endings();
    } catch (err) {
      // A vault that cannot be opened must not hide the house readers; adding a key will say what is wrong.
      if (!(err instanceof VaultError)) throw err;
    }
    return {
      providers: PROVIDERS.map((p) => {
        const ending = own.get(p.id);
        return {
          id: p.id,
          name: p.name,
          models: [...p.models],
          houseModels: [...p.houseModels],
          defaultModel: p.defaultModel,
          house: usableKey(this.lookup(p.envKey)) !== null,
          own:
            ending === undefined
              ? { set: false }
              : ending === ''
                ? { set: true }
                : { set: true, last4: ending },
        };
      }),
      house: { cap: this.budget.cap, used: this.budget.usedToday() },
    };
  }

  /** Stores the player's own key for a provider. Answers with its last four characters, never the key. */
  setKey(input: unknown): { ok: true; provider: ProviderId; last4: string } {
    if (!isRecord(input)) throw new AiInputError('Send a provider and a key.');
    const provider = providerById(input.provider);
    if (!provider) throw new AiInputError('Pick a provider from the list.');
    const key = input.key;
    if (typeof key !== 'string' || key === '') throw new AiInputError('Paste a key.');
    if (key.length > MAX_KEY) throw new AiInputError(`A key is at most ${MAX_KEY} characters long.`);
    if (!KEY_CHARS.test(key)) throw new AiInputError('A key has no spaces, line breaks or accents in it.');
    this.vault.setKey(provider.id, key);
    return { ok: true, provider: provider.id, last4: this.vault.last4(provider.id) };
  }

  deleteKey(providerId: unknown): { ok: true } {
    const provider = providerById(providerId);
    if (!provider) throw new AiInputError('Pick a provider from the list.');
    this.vault.deleteKey(provider.id);
    return { ok: true };
  }

  /**
   * Reads each item: one provider call per item that is not in the cache, a few
   * at a time. An item that cannot be read gets an entry in `errors`; the rest
   * are still read. Throws AiInputError when the request itself is wrong.
   */
  async read(input: unknown): Promise<ReadResponse> {
    if (!isRecord(input)) throw new AiInputError('Send a provider, a key source and the items to read.');
    const target = this.target(input);
    const { provider, source, model } = target;
    const instructions = this.instructions(input.instructions);
    const items = this.items(input.items);

    const outcomes: ItemOutcome[] = new Array(items.length);
    const misses: number[] = [];
    items.forEach((item, i) => {
      if (item.text === '') {
        outcomes[i] = { ok: false, error: 'This item has no text.' };
        return;
      }
      const hit = this.cache.get(readingKey(provider.id, model, instructions, item.text));
      if (hit) outcomes[i] = { ok: true, reading: hit, cached: true };
      else misses.push(i);
    });

    if (misses.length > 0) {
      const key = this.keyFor(provider, source);
      if (key === null) {
        for (const i of misses) outcomes[i] = { ok: false, error: noKey(provider, source) };
      } else {
        const system = systemPrompt(instructions);
        await pool(misses, CONCURRENCY, async (i) => {
          outcomes[i] = await this.readOne(target, key, system, instructions, items[i].text);
        });
      }
    }

    const results: ReadResult[] = [];
    const errors: ReadError[] = [];
    items.forEach((item, i) => {
      const out = outcomes[i];
      if (out.ok)
        results.push({ id: item.id, score: out.reading.score, conf: out.reading.conf, cached: out.cached });
      else errors.push({ id: item.id, error: out.error });
    });
    return { results, errors };
  }

  /** One small reading that is never cached, to show that a provider, a key and a model work together. */
  async test(input: unknown): Promise<TestResponse> {
    if (!isRecord(input)) throw new AiInputError('Send a provider and a key source.');
    const { provider, source, model } = this.target(input);
    const key = this.keyFor(provider, source);
    if (key === null) return { ok: false, error: noKey(provider, source) };
    if (source === 'house' && !this.budget.take()) return { ok: false, error: this.capSpent() };
    const started = performance.now();
    const reply = await this.client.chat(provider, model, key, systemPrompt(), userMessage(TEST_ITEM));
    const ms = Math.round(performance.now() - started);
    if (!reply.ok) return { ok: false, error: reply.error };
    if (parseReading(reply.text) === null)
      return { ok: false, error: `${model} answered, but not with a score. Try another model.` };
    return { ok: true, ms, model };
  }

  private target(input: Record<string, unknown>): Target {
    const provider = providerById(input.provider);
    if (!provider) throw new AiInputError('Pick a provider from the list.');
    const source = input.source;
    if (source !== 'house' && source !== 'own')
      throw new AiInputError("Say whose key to use: 'house' or 'own'.");
    let model = provider.defaultModel;
    if (input.model !== undefined && input.model !== null && input.model !== '') {
      if (typeof input.model !== 'string' || !MODEL_ID.test(input.model))
        throw new AiInputError('That is not a model name.');
      model = input.model;
    }
    if (source === 'house' && !provider.houseModels.includes(model))
      throw new AiInputError(
        `The house key for ${provider.name} runs ${provider.houseModels.join(', ')}. Use your own key for other models.`,
      );
    return { provider, source, model };
  }

  private instructions(raw: unknown): string {
    if (raw === undefined || raw === null) return '';
    if (typeof raw !== 'string') throw new AiInputError('Instructions are text.');
    if (raw.length > MAX_INSTRUCTIONS)
      throw new AiInputError(
        `Instructions are at most ${MAX_INSTRUCTIONS.toLocaleString('en-US')} characters long.`,
      );
    return raw.trim();
  }

  private items(raw: unknown): Array<{ id: string; text: string }> {
    if (!Array.isArray(raw)) throw new AiInputError('Send the items to read as a list.');
    if (raw.length > MAX_ITEMS) throw new AiInputError(`Send at most ${MAX_ITEMS} items at a time.`);
    return raw.map((item: unknown) => {
      if (!isRecord(item) || typeof item.id !== 'string' || typeof item.text !== 'string')
        throw new AiInputError('Every item needs an id and a text.');
      if (item.id === '' || item.id.length > MAX_ID)
        throw new AiInputError(`An item id is 1 to ${MAX_ID} characters long.`);
      if (item.text.length > MAX_TEXT)
        throw new AiInputError(`An item is at most ${MAX_TEXT.toLocaleString('en-US')} characters long.`);
      return { id: item.id, text: item.text.trim() };
    });
  }

  private keyFor(provider: Provider, source: KeySource): string | null {
    return usableKey(source === 'house' ? this.lookup(provider.envKey) : this.vault.getKey(provider.id));
  }

  private capSpent(): string {
    const cap = this.budget.cap;
    if (cap === 0) return 'The house keys are switched off on this server. Use your own key.';
    const reads = `${cap.toLocaleString('en-US')} ${cap === 1 ? 'read' : 'reads'}`;
    return `The house key has used its ${reads} for today. Use your own key, or wait until midnight UTC.`;
  }

  private readOne(
    target: Target,
    key: string,
    system: string,
    instructions: string,
    text: string,
  ): Promise<ItemOutcome> {
    const cacheKey = readingKey(target.provider.id, target.model, instructions, text);
    const flight = `${target.source}:${cacheKey}`;
    const running = this.inflight.get(flight);
    if (running) return running;
    const call = this.call(target, key, system, cacheKey, text).finally(() => this.inflight.delete(flight));
    this.inflight.set(flight, call);
    return call;
  }

  /** One item that was not in the cache when the request came in. Never throws. */
  private async call(
    target: Target,
    key: string,
    system: string,
    cacheKey: string,
    text: string,
  ): Promise<ItemOutcome> {
    const { provider, source, model } = target;
    try {
      // Another request may have read the same item while this one waited its turn.
      const hit = this.cache.get(cacheKey);
      if (hit) return { ok: true, reading: hit, cached: true };
      // The allowance counts items sent to a provider: a retry is not a second read, a failed call is still one.
      if (source === 'house' && !this.budget.take()) return { ok: false, error: this.capSpent() };
      const reply = await this.client.chat(provider, model, key, system, userMessage(text));
      if (!reply.ok) return reply;
      const reading = parseReading(reply.text);
      if (!reading) return { ok: false, error: 'The model did not reply with a score.' };
      this.cache.put(cacheKey, reading, { provider: provider.id, model, at: this.now() });
      return { ok: true, reading, cached: false };
    } catch {
      return { ok: false, error: 'Something went wrong reading this item.' };
    }
  }
}

export function createAiGateway(deps: AiDeps): AiGateway {
  return new AiGateway(deps);
}
