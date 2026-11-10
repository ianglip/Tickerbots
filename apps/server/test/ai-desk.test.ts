/**
 * The reader routes end to end: a Hono app with `mountAi`, a temporary data
 * folder and a fake provider in place of the network. Nothing here leaves the
 * machine.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, tempDir } from '../../../packages/marketdata/test/helpers.ts';
import type { RequestInitLike, ResponseLike } from '../src/ai/adapters.ts';
import { readingKey } from '../src/ai/cache.ts';
import type { AiDeps, ProvidersResponse, ReadResponse, TestResponse } from '../src/ai/gateway.ts';
import { PROMPT_VERSION, systemPrompt } from '../src/ai/prompt.ts';
import { PROVIDER_IDS, PROVIDERS } from '../src/ai/providers.ts';
import { mountAi } from '../src/ai/routes.ts';

// Made up for these tests: no provider issued them.
const HOUSE_KEY = 'test-house-key-not-real-13579-HSKQ';
const OWN_KEY = 'test-own-key-not-real-24680-WXYZ';
const NOON = Date.UTC(2026, 10, 10, 12);
const DAY_MS = 24 * 60 * 60 * 1_000;
const CHAT_URL = 'https://api.openai.com/v1/chat/completions';
const MESSAGES_URL = 'https://api.anthropic.com/v1/messages';
const LOCAL_ONLY = 'This route only answers pages served from this machine.';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

interface Call {
  url: string;
  init: RequestInitLike;
  body: {
    model?: string;
    system?: string;
    messages: Array<{ role: string; content: string }>;
    [field: string]: unknown;
  };
}
type Respond = (call: Call, n: number) => ResponseLike | Promise<ResponseLike>;

const chatReply = (content: string): ResponseLike =>
  jsonResponse({ choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] });
const messagesReply = (text: string): ResponseLike =>
  jsonResponse({
    type: 'message',
    role: 'assistant',
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
  });
const refusal = (status: number, message: string): ResponseLike =>
  jsonResponse({ error: { message, type: 'invalid_request_error' } }, status);

const userText = (call: Call): string => call.body.messages[call.body.messages.length - 1].content;
const systemText = (call: Call): string => call.body.system ?? call.body.messages[0].content;
function keySent(call: Call): string {
  const h = call.init.headers;
  return 'x-api-key' in h ? h['x-api-key'] : (h.authorization ?? '').replace(/^Bearer /, '');
}

/** A model that scores an item by the number in square brackets in it, and has nothing useful to say otherwise. */
function reader(call: Call): ResponseLike {
  const m = /\[(-?\d+)\]/.exec(userText(call));
  const text = m ? `{"score": ${m[1]}, "confidence": 80}` : 'I cannot say.';
  return call.url === MESSAGES_URL ? messagesReply(text) : chatReply(text);
}

interface DeskOptions {
  /** A data folder an earlier desk used. */
  dir?: string;
  respond?: Respond;
  /** House keys by the name of their environment variable. Null leaves the lookup to the process environment. */
  houseKeys?: Record<string, string> | null;
  /** Null leaves the cap to the environment. */
  cap?: number | null;
  now?: () => number;
  lookup?: (envName: string) => string | undefined;
  timeoutMs?: number;
}

interface Desk {
  app: Hono;
  dir: string;
  calls: Call[];
  sleeps: number[];
}

function desk(opts: DeskOptions = {}): Desk {
  let dir = opts.dir;
  if (dir === undefined) {
    const tmp = tempDir('tb-desk-');
    cleanups.push(tmp.cleanup);
    dir = tmp.dir;
  }
  const calls: Call[] = [];
  const sleeps: number[] = [];
  const respond = opts.respond ?? reader;
  const houseKeys = opts.houseKeys === undefined ? { OPENAI_API_KEY: HOUSE_KEY } : opts.houseKeys;
  const deps: AiDeps = {
    env: { dataDir: dir },
    fetch: async (url, init) => {
      const call: Call = { url, init, body: JSON.parse(init.body ?? '{}') as Call['body'] };
      calls.push(call);
      return respond(call, calls.length);
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    now: opts.now ?? (() => NOON),
  };
  if (opts.lookup) deps.houseKey = opts.lookup;
  else if (houseKeys !== null) deps.houseKey = (envName) => houseKeys[envName];
  if (opts.cap !== null) deps.houseDailyCap = opts.cap ?? 100;
  if (opts.timeoutMs !== undefined) deps.timeoutMs = opts.timeoutMs;
  const app = new Hono();
  mountAi(app, deps);
  return { app, dir, calls, sleeps };
}

interface Reply<T> {
  status: number;
  text: string;
  body: T;
  headers: Headers;
}
interface Refused {
  error: string;
}

async function send<T = unknown>(app: Hono, path: string, init: RequestInit = {}): Promise<Reply<T>> {
  const res = await app.request(path, init);
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  return { status: res.status, text, body: body as T, headers: res.headers };
}

/** A request the way the web client sends it: a body goes as JSON. A string body is sent as it is. */
function ask<T = unknown>(
  app: Hono,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<Reply<T>> {
  if (body === undefined) return send<T>(app, path, { method, headers });
  return send<T>(app, path, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function read<T = ReadResponse>(
  d: Desk,
  items: unknown,
  more: Record<string, unknown> = {},
): Promise<Reply<T>> {
  return ask<T>(d.app, 'POST', '/api/desk/read', { provider: 'openai', source: 'house', items, ...more });
}
const listing = (d: Desk): Promise<Reply<ProvidersResponse>> =>
  ask<ProvidersResponse>(d.app, 'GET', '/api/ai/providers');
const storeKey = <T = { ok: true; provider: string; last4: string }>(
  d: Desk,
  provider: unknown,
  key: unknown,
): Promise<Reply<T>> => ask<T>(d.app, 'POST', '/api/ai/keys', { provider, key });
const forgetKey = <T = { ok: true }>(d: Desk, provider: string): Promise<Reply<T>> =>
  ask<T>(d.app, 'DELETE', `/api/ai/keys/${provider}`);
const tryOut = <T = TestResponse>(d: Desk, body: unknown): Promise<Reply<T>> =>
  ask<T>(d.app, 'POST', '/api/ai/test', body);

const GOOD = { id: 'a', text: 'ACME beats and raises [70]' };

describe('POST /api/desk/read', () => {
  it('makes one call per item and answers in item order', async () => {
    const d = desk();
    const res = await read(d, [
      GOOD,
      { id: 'b', text: 'ACME recalls its only product [-85]' },
      { id: 'c', text: 'The weather in Ohio is mild [0]' },
    ]);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      results: [
        { id: 'a', score: 70, conf: 80, cached: false },
        { id: 'b', score: -85, conf: 80, cached: false },
        { id: 'c', score: 0, conf: 80, cached: false },
      ],
      errors: [],
    });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(d.calls).toHaveLength(3);
    for (const call of d.calls) {
      expect(call.url).toBe(CHAT_URL);
      expect(call.init.method).toBe('POST');
      expect(call.init.redirect).toBe('error');
      expect(call.init.headers).toEqual({
        'content-type': 'application/json',
        authorization: `Bearer ${HOUSE_KEY}`,
      });
      expect(call.body.model).toBe('gpt-6-luna');
      expect(call.body.messages[0]).toEqual({ role: 'system', content: systemPrompt('') });
    }
    expect(d.calls.map(userText)).toEqual([
      'News item:\nACME beats and raises [70]',
      'News item:\nACME recalls its only product [-85]',
      'News item:\nThe weather in Ohio is mild [0]',
    ]);
  });

  it('answers a repeat from disk without calling the provider', async () => {
    const d = desk();
    await read(d, [GOOD]);
    const again = await read(d, [GOOD]);
    expect(again.body).toEqual({ results: [{ id: 'a', score: 70, conf: 80, cached: true }], errors: [] });
    expect(d.calls).toHaveLength(1);

    // A server started later on the same data folder still has it.
    const later = desk({ dir: d.dir });
    expect((await read(later, [GOOD])).body.results).toEqual([
      { id: 'a', score: 70, conf: 80, cached: true },
    ]);
    expect(later.calls).toHaveLength(0);
  });

  it('keeps each reading in a file named by its hash, without the text of the item', async () => {
    const d = desk();
    await read(d, [GOOD]);
    const key = readingKey('openai', 'gpt-6-luna', '', GOOD.text);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    const file = join(d.dir, 'ai-cache', key.slice(0, 2), `${key}.json`);
    const stored = readFileSync(file, 'utf8');
    expect(JSON.parse(stored)).toEqual({
      score: 70,
      conf: 80,
      prompt: PROMPT_VERSION,
      provider: 'openai',
      model: 'gpt-6-luna',
      at: NOON,
    });
    expect(stored).not.toContain('ACME');
    expect(readdirSync(join(d.dir, 'ai-cache')).sort()).toEqual([key.slice(0, 2), 'house-usage.json'].sort());
    expect(readdirSync(join(d.dir, 'ai-cache', key.slice(0, 2)))).toEqual([`${key}.json`]);
  });

  it('keys the cache by provider, model, instructions and the trimmed text', async () => {
    const d = desk({ houseKeys: { OPENAI_API_KEY: HOUSE_KEY, MISTRAL_API_KEY: HOUSE_KEY } });
    await read(d, [GOOD]);
    expect(d.calls).toHaveLength(1);

    // The same text under another id, or with space around it, is the same reading.
    const hit = await read(d, [{ id: 'other', text: `  ${GOOD.text}\n` }]);
    expect(hit.body.results).toEqual([{ id: 'other', score: 70, conf: 80, cached: true }]);
    expect(d.calls).toHaveLength(1);

    await read(d, [GOOD], { model: 'gpt-5.4-nano' });
    expect(d.calls).toHaveLength(2);
    expect(d.calls[1].body.model).toBe('gpt-5.4-nano');

    await read(d, [GOOD], { instructions: 'Treat recalls as very bad news.' });
    expect(d.calls).toHaveLength(3);
    await read(d, [GOOD], { instructions: '  Treat recalls as very bad news.\n' });
    expect(d.calls).toHaveLength(3);

    await read(d, [GOOD], { provider: 'mistral' });
    expect(d.calls).toHaveLength(4);
    expect(d.calls[3].url).toBe('https://api.mistral.ai/v1/chat/completions');
    expect(d.calls[3].body.model).toBe('mistral-small-latest');

    // Every one of those is on disk now.
    await read(d, [GOOD], { model: 'gpt-5.4-nano' });
    await read(d, [GOOD], { provider: 'mistral' });
    expect(d.calls).toHaveLength(4);
  });

  it('reads the same text once when it comes twice in one request', async () => {
    const d = desk();
    const res = await read(d, [
      { id: 'a', text: 'The same story [12]' },
      { id: 'b', text: 'The same story [12]' },
    ]);
    expect(res.body).toEqual({
      results: [
        { id: 'a', score: 12, conf: 80, cached: false },
        { id: 'b', score: 12, conf: 80, cached: false },
      ],
      errors: [],
    });
    expect(d.calls).toHaveLength(1);
    expect((await listing(d)).body.house).toEqual({ cap: 100, used: 1 });
  });

  it('reads an item once when two requests ask for it at the same moment', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const d = desk({
      respond: async (call) => {
        await gate;
        return reader(call);
      },
    });
    const both = Promise.all([read(d, [GOOD]), read(d, [GOOD])]);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(d.calls).toHaveLength(1);
    release();
    const [one, two] = await both;
    expect(one.body).toEqual({ results: [{ id: 'a', score: 70, conf: 80, cached: false }], errors: [] });
    expect(two.body).toEqual(one.body);
    expect(d.calls).toHaveLength(1);
  });

  it('reports the items it could not read and still reads the rest', async () => {
    const d = desk({
      respond: (call) =>
        userText(call).includes('outage') ? refusal(500, 'The server had an error.') : reader(call),
    });
    const items = [
      { id: 'good', text: 'ACME wins a contract [55]' },
      { id: 'vague', text: 'ACME says things' },
      { id: 'blank', text: '   ' },
      { id: 'down', text: 'An outage at the provider [10]' },
      { id: 'also-good', text: 'ACME loses a contract [-55]' },
    ];
    const res = await read(d, items);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      results: [
        { id: 'good', score: 55, conf: 80, cached: false },
        { id: 'also-good', score: -55, conf: 80, cached: false },
      ],
      errors: [
        { id: 'vague', error: 'The model did not reply with a score.' },
        { id: 'blank', error: 'This item has no text.' },
        { id: 'down', error: 'OpenAI had a problem on its side (HTTP 500): The server had an error.' },
      ],
    });
    // The blank item was never sent; the 500 was tried once more after a pause.
    expect(d.calls).toHaveLength(5);
    expect(d.sleeps).toEqual([1000]);

    // A failure is not kept: asking again calls for the two that failed, and only those.
    const again = await read(d, items);
    expect(again.body.results.map((r) => r.cached)).toEqual([true, true]);
    expect(again.body.errors).toEqual(res.body.errors);
    expect(d.calls).toHaveLength(8);
  });

  it('says so when this server has no house key for the provider, and calls nobody', async () => {
    const d = desk();
    const res = await read(d, [GOOD], { provider: 'mistral' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      results: [],
      errors: [{ id: 'a', error: 'There is no house key for Mistral on this server.' }],
    });
    expect(d.calls).toHaveLength(0);
  });

  it("asks for the player's own key when the vault has none", async () => {
    const d = desk();
    const res = await read(d, [GOOD], { source: 'own' });
    expect(res.body).toEqual({ results: [], errors: [{ id: 'a', error: 'Add your OpenAI key first.' }] });
    expect(d.calls).toHaveLength(0);
    expect(existsSync(join(d.dir, 'vault'))).toBe(false);
  });

  it('serves a reading that is already on disk to a request that has no key', async () => {
    const d = desk();
    await read(d, [GOOD]);
    const res = await read(d, [GOOD, { id: 'new', text: 'ACME opens a plant [20]' }], { source: 'own' });
    expect(res.body).toEqual({
      results: [{ id: 'a', score: 70, conf: 80, cached: true }],
      errors: [{ id: 'new', error: 'Add your OpenAI key first.' }],
    });
    expect(d.calls).toHaveLength(1);
  });

  it("reads with the player's own key, in Anthropic's own wire format", async () => {
    const d = desk();
    const stored = await storeKey(d, 'anthropic', OWN_KEY);
    expect(stored.status).toBe(200);
    expect(stored.body).toEqual({ ok: true, provider: 'anthropic', last4: 'WXYZ' });

    const res = await read(d, [GOOD], { provider: 'anthropic', source: 'own' });
    expect(res.body).toEqual({ results: [{ id: 'a', score: 70, conf: 80, cached: false }], errors: [] });
    expect(d.calls).toHaveLength(1);
    expect(d.calls[0].url).toBe(MESSAGES_URL);
    expect(d.calls[0].init.headers).toEqual({
      'content-type': 'application/json',
      'x-api-key': OWN_KEY,
      'anthropic-version': '2026-10-21',
    });
    expect(d.calls[0].body).toEqual({
      model: 'claude-haiku-5-5',
      max_tokens: 1024,
      system: systemPrompt(''),
      messages: [{ role: 'user', content: 'News item:\nACME beats and raises [70]' }],
      output_config: { effort: 'low' },
    });
  });
});

describe('whose key and which model', () => {
  it('lets an own key name any model, and keeps the house key to its short list', async () => {
    const d = desk();
    await storeKey(d, 'openai', OWN_KEY);
    const long = `m${'x'.repeat(99)}`;
    const models = ['gpt-6.1-sol', 'ft:gpt-6-luna:acme::abc123', long];
    for (const model of models) {
      const res = await read(d, [GOOD], { source: 'own', model });
      expect(res.body.results).toEqual([{ id: 'a', score: 70, conf: 80, cached: false }]);
    }
    expect(d.calls.map((c) => c.body.model)).toEqual(models);
    expect(d.calls.map(keySent)).toEqual([OWN_KEY, OWN_KEY, OWN_KEY]);

    const house = await read<Refused>(d, [GOOD], { model: 'gpt-6.1-sol' });
    expect(house.status).toBe(400);
    expect(house.body).toEqual({
      error:
        'The house key for OpenAI runs gpt-6-luna, gpt-5.6-luna, gpt-5.4-nano, gpt-5.4-mini. Use your own key for other models.',
    });
    expect(d.calls).toHaveLength(3);
  });

  it('uses the default model when the model is left out, null or empty', async () => {
    const d = desk();
    await read(d, [{ id: 'a', text: 'Left out [1]' }]);
    await read(d, [{ id: 'a', text: 'Null [2]' }], { model: null });
    await read(d, [{ id: 'a', text: 'Empty [3]' }], { model: '' });
    expect(d.calls.map((c) => c.body.model)).toEqual(['gpt-6-luna', 'gpt-6-luna', 'gpt-6-luna']);
  });

  it('replaces the stored key when a new one comes for the same provider', async () => {
    const d = desk();
    await storeKey(d, 'openai', 'test-first-key-not-real-11111-ABCD');
    expect((await storeKey(d, 'openai', OWN_KEY)).body.last4).toBe('WXYZ');
    await read(d, [GOOD], { source: 'own' });
    expect(d.calls.map(keySent)).toEqual([OWN_KEY]);
  });

  it('finds the house keys in the process environment when it is given no lookup', async () => {
    // Every name is stubbed, so a real key in the shell that runs the tests never reaches even the fake provider.
    for (const p of PROVIDERS) vi.stubEnv(p.envKey, p.id === 'openai' ? HOUSE_KEY : undefined);
    const d = desk({ houseKeys: null });
    const withHouse = (await listing(d)).body.providers.filter((p) => p.house);
    expect(withHouse.map((p) => p.id)).toEqual(['openai']);
    await read(d, [GOOD]);
    expect(d.calls.map(keySent)).toEqual([HOUSE_KEY]);
  });

  it.each<[string, string]>([
    ['blank', '   '],
    ['with a space in it', 'test-house key-not-real'],
    ['with an accent in it', 'test-house-kéy-not-real'],
    ['over 400 characters long', 'k'.repeat(401)],
  ])('treats a house key that is %s as no key', async (_what, key) => {
    const d = desk({ houseKeys: { OPENAI_API_KEY: key } });
    expect((await listing(d)).body.providers[0]).toMatchObject({ id: 'openai', house: false });
    const res = await read(d, [GOOD]);
    expect(res.body.errors).toEqual([{ id: 'a', error: 'There is no house key for OpenAI on this server.' }]);
    expect(d.calls).toHaveLength(0);
  });

  it('trims the space around a house key before it uses it', async () => {
    const d = desk({ houseKeys: { OPENAI_API_KEY: `  ${HOUSE_KEY}\n` } });
    expect((await listing(d)).body.providers[0]).toMatchObject({ id: 'openai', house: true });
    await read(d, [GOOD]);
    expect(d.calls.map(keySent)).toEqual([HOUSE_KEY]);
  });
});

describe('the daily allowance of the house keys', () => {
  const four = [
    { id: 'a', text: 'One [1]' },
    { id: 'b', text: 'Two [2]' },
    { id: 'c', text: 'Three [3]' },
    { id: 'd', text: 'Four [4]' },
  ];
  const spent = (reads: string): string =>
    `The house key has used its ${reads} for today. Use your own key, or wait until midnight UTC.`;

  it('reads up to the cap, says why it stopped, and charges nothing for the cache or an own key', async () => {
    const d = desk({ cap: 2 });
    const res = await read(d, four);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      results: [
        { id: 'a', score: 1, conf: 80, cached: false },
        { id: 'b', score: 2, conf: 80, cached: false },
      ],
      errors: [
        { id: 'c', error: spent('2 reads') },
        { id: 'd', error: spent('2 reads') },
      ],
    });
    expect(d.calls).toHaveLength(2);
    expect((await listing(d)).body.house).toEqual({ cap: 2, used: 2 });

    const again = await read(d, four);
    expect(again.body.results.map((r) => r.cached)).toEqual([true, true]);
    expect(again.body.errors).toEqual(res.body.errors);
    expect(d.calls).toHaveLength(2);

    await storeKey(d, 'openai', OWN_KEY);
    const own = await read(d, four, { source: 'own' });
    expect(own.body.errors).toEqual([]);
    expect(own.body.results.map((r) => r.cached)).toEqual([true, true, false, false]);
    expect(d.calls).toHaveLength(4);
    expect((await listing(d)).body.house).toEqual({ cap: 2, used: 2 });
  });

  it('keeps the count across a restart and starts again on the next UTC day', async () => {
    const d = desk({ cap: 2 });
    await read(d, four);
    const five = [{ id: 'e', text: 'Five [5]' }];

    const restarted = desk({ dir: d.dir, cap: 2 });
    expect((await listing(restarted)).body.house).toEqual({ cap: 2, used: 2 });
    expect((await read(restarted, five)).body.errors).toEqual([{ id: 'e', error: spent('2 reads') }]);
    expect(restarted.calls).toHaveLength(0);

    const tomorrow = desk({ dir: d.dir, cap: 2, now: () => NOON + DAY_MS });
    expect((await listing(tomorrow)).body.house).toEqual({ cap: 2, used: 0 });
    expect((await read(tomorrow, five)).body.results).toEqual([
      { id: 'e', score: 5, conf: 80, cached: false },
    ]);
    expect((await listing(tomorrow)).body.house).toEqual({ cap: 2, used: 1 });
  });

  it('counts an item once however often it is tried, and counts a failed call too', async () => {
    const d = desk({
      cap: 10,
      respond: (call, n) =>
        n === 1 ? refusal(503, 'Overloaded.') : n === 3 ? refusal(401, 'Bad key.') : reader(call),
    });
    const first = await read(d, [four[0]]);
    expect(first.body.results).toEqual([{ id: 'a', score: 1, conf: 80, cached: false }]);
    expect(d.calls).toHaveLength(2);
    expect((await listing(d)).body.house.used).toBe(1);

    const second = await read(d, [four[1]]);
    expect(second.body.errors).toEqual([{ id: 'b', error: 'OpenAI did not accept the key.' }]);
    expect(d.calls).toHaveLength(3);
    expect((await listing(d)).body.house.used).toBe(2);
  });

  it.each<[number, string]>([
    [1, spent('1 read')],
    [0, 'The house keys are switched off on this server. Use your own key.'],
  ])('with a cap of %i the last item is told: %s', async (cap, sentence) => {
    const d = desk({ cap });
    const res = await read(d, four.slice(0, 2));
    expect(res.body.errors.at(-1)).toEqual({ id: 'b', error: sentence });
    expect(d.calls).toHaveLength(cap);
  });

  it('writes a large cap the way people read numbers', async () => {
    const d = desk({ cap: 5000 });
    mkdirSync(join(d.dir, 'ai-cache'), { recursive: true });
    writeFileSync(
      join(d.dir, 'ai-cache', 'house-usage.json'),
      JSON.stringify({ day: '2026-11-10', used: 5000 }),
    );
    const res = await read(d, [GOOD]);
    expect(res.body).toEqual({ results: [], errors: [{ id: 'a', error: spent('5,000 reads') }] });
    expect(d.calls).toHaveLength(0);
  });

  it.each<[number, number]>([
    [-3, 0],
    [2.9, 2],
  ])('turns a cap of %d into %i', async (given, cap) => {
    expect((await listing(desk({ cap: given }))).body.house).toEqual({ cap, used: 0 });
  });

  it.each<[string | undefined, number]>([
    ['3', 3],
    [' 7 ', 7],
    ['0', 0],
    ['lots', 5000],
    ['-1', 5000],
    ['1.5', 5000],
    ['', 5000],
    [undefined, 5000],
  ])('reads TB_AI_HOUSE_DAILY_CAP=%j as a cap of %i', async (value, cap) => {
    vi.stubEnv('TB_AI_HOUSE_DAILY_CAP', value);
    expect((await listing(desk({ cap: null }))).body.house).toEqual({ cap, used: 0 });
  });
});

describe('what a read request may hold', () => {
  const item = (n: number): { id: string; text: string } => ({ id: `i${n}`, text: `Story ${n} [${n}]` });
  const HOUSE_OR_OWN = "Say whose key to use: 'house' or 'own'.";

  it.each<[string, Record<string, unknown>, string]>([
    [
      '65 items',
      { items: Array.from({ length: 65 }, (_, n) => item(n)) },
      'Send at most 64 items at a time.',
    ],
    [
      'a text of 4,001 characters',
      { items: [{ id: 'a', text: 'x'.repeat(4001) }] },
      'An item is at most 4,000 characters long.',
    ],
    [
      'a text of 4,001 spaces',
      { items: [{ id: 'a', text: ' '.repeat(4001) }] },
      'An item is at most 4,000 characters long.',
    ],
    [
      'instructions of 2,001 characters',
      { instructions: 'x'.repeat(2001) },
      'Instructions are at most 2,000 characters long.',
    ],
    ['instructions that are a number', { instructions: 7 }, 'Instructions are text.'],
    ['instructions that are a list', { instructions: ['Be bold.'] }, 'Instructions are text.'],
    ['an empty id', { items: [{ id: '', text: 'x' }] }, 'An item id is 1 to 200 characters long.'],
    [
      'an id of 201 characters',
      { items: [{ id: 'i'.repeat(201), text: 'x' }] },
      'An item id is 1 to 200 characters long.',
    ],
    ['no items', { items: undefined }, 'Send the items to read as a list.'],
    ['items that are not a list', { items: { id: 'a', text: 'x' } }, 'Send the items to read as a list.'],
    ['an item without a text', { items: [{ id: 'a' }] }, 'Every item needs an id and a text.'],
    ['an item whose id is a number', { items: [{ id: 1, text: 'x' }] }, 'Every item needs an id and a text.'],
    ['an item that is null', { items: [null] }, 'Every item needs an id and a text.'],
    ['an item that is a bare string', { items: ['x'] }, 'Every item needs an id and a text.'],
    ['a provider that is not in the table', { provider: 'mock' }, 'Pick a provider from the list.'],
    ['a provider called custom', { provider: 'custom' }, 'Pick a provider from the list.'],
    ['a provider called __proto__', { provider: '__proto__' }, 'Pick a provider from the list.'],
    ['a provider called constructor', { provider: 'constructor' }, 'Pick a provider from the list.'],
    ['a provider called toString', { provider: 'toString' }, 'Pick a provider from the list.'],
    ['a provider in the wrong case', { provider: 'OpenAI' }, 'Pick a provider from the list.'],
    ['a provider that is a number', { provider: 7 }, 'Pick a provider from the list.'],
    ['no provider', { provider: undefined }, 'Pick a provider from the list.'],
    ['no key source', { source: undefined }, HOUSE_OR_OWN],
    ['a key source that is neither', { source: 'mine' }, HOUSE_OR_OWN],
    ['a model with a space in it', { model: 'gpt 6' }, 'That is not a model name.'],
    ['a model of 101 characters', { model: 'm'.repeat(101) }, 'That is not a model name.'],
    ['a model that is a number', { model: 6 }, 'That is not a model name.'],
    ['a model that is a path', { model: '../x' }, 'That is not a model name.'],
    ['a model with a line break after it', { model: 'gpt-6-luna\n' }, 'That is not a model name.'],
  ])('refuses %s', async (_what, change, error) => {
    const d = desk();
    const res = await read<Refused>(d, [GOOD], change);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(d.calls).toHaveLength(0);
  });

  it.each<[string, string]>([
    ['a list', '[]'],
    ['a string', '"text"'],
    ['null', 'null'],
    ['a number', '7'],
    ['broken JSON', '{"provider": "openai",'],
    ['empty', ''],
  ])('refuses a body that is %s', async (_what, raw) => {
    const d = desk();
    const res = await ask<Refused>(d.app, 'POST', '/api/desk/read', raw);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Send a provider, a key source and the items to read.' });
    expect(d.calls).toHaveLength(0);
  });

  it('takes a request that sits exactly on every limit', async () => {
    const d = desk();
    const items = Array.from({ length: 64 }, (_, n) => item(n));
    items[0] = { id: 'i'.repeat(200), text: `${'x'.repeat(3996)}[40]` };
    const res = await read(d, items, { instructions: 'y'.repeat(2000) });
    expect(res.status).toBe(200);
    expect(res.body.errors).toEqual([]);
    expect(res.body.results.map((r) => r.id)).toEqual(items.map((i) => i.id));
    expect(res.body.results[0]).toEqual({ id: 'i'.repeat(200), score: 40, conf: 80, cached: false });
    expect(res.body.results[63]).toEqual({ id: 'i63', score: 63, conf: 80, cached: false });
    expect(d.calls).toHaveLength(64);
    expect(new Set(d.calls.map(userText)).size).toBe(64);
  });

  it('keeps at most six calls in flight, and still answers in item order', async () => {
    let flying = 0;
    let peak = 0;
    const d = desk({
      respond: async (call) => {
        flying += 1;
        peak = Math.max(peak, flying);
        await new Promise((resolve) => setTimeout(resolve, 5));
        flying -= 1;
        return reader(call);
      },
    });
    const items = Array.from({ length: 20 }, (_, n) => item(n));
    const res = await read(d, items);
    expect(peak).toBe(6);
    expect(res.body.results.map((r) => r.id)).toEqual(items.map((i) => i.id));
    expect(res.body.results.map((r) => r.score)).toEqual(items.map((_, n) => n));
  });

  it.each(['baseUrl', 'base_url', 'url', 'origin', 'host', 'endpoint'])(
    'ignores a %s in the request: the provider table is the only list of hosts',
    async (field) => {
      const d = desk();
      const res = await read(d, [GOOD], { [field]: 'https://evil.example/v1/chat/completions' });
      expect(res.status).toBe(200);
      expect(res.body.results).toHaveLength(1);
      expect(d.calls.map((c) => c.url)).toEqual([CHAT_URL]);
    },
  );

  it("puts the player's instructions in the system prompt, in either wire format", async () => {
    const d = desk();
    await storeKey(d, 'anthropic', OWN_KEY);
    const instructions = 'Treat recalls as very bad news.';
    await read(d, [GOOD], { instructions });
    await read(d, [GOOD], { instructions, provider: 'anthropic', source: 'own' });
    expect(d.calls).toHaveLength(2);
    expect(d.calls.map(systemText)).toEqual([systemPrompt(instructions), systemPrompt(instructions)]);
    expect(d.calls[0].body.messages[0].role).toBe('system');
    expect(d.calls[1].body.system).toBe(systemPrompt(instructions));
    expect(systemPrompt(instructions)).toContain(
      '## Instructions from the player\n\nTreat recalls as very bad news.',
    );
  });

  it('gives up on a provider that does not answer in time, without a second try', async () => {
    const d = desk({
      timeoutMs: 30,
      respond: (call) =>
        new Promise<ResponseLike>((_resolve, reject) => {
          call.init.signal.addEventListener('abort', () => reject(call.init.signal.reason));
        }),
    });
    const res = await read(d, [GOOD]);
    expect(res.body.results).toEqual([]);
    expect(res.body.errors).toHaveLength(1);
    expect(res.body.errors[0].id).toBe('a');
    expect(res.body.errors[0].error).toMatch(/^OpenAI took longer than \d+ seconds\.$/);
    expect(d.calls).toHaveLength(1);
    expect(d.sleeps).toEqual([]);
  });

  it('answers for the item when something breaks inside its reading', async () => {
    const d = desk({
      now: () => {
        throw new RangeError('no clock');
      },
    });
    const res = await read(d, [GOOD]);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      results: [],
      errors: [{ id: 'a', error: 'Something went wrong reading this item.' }],
    });
    expect(d.calls).toHaveLength(0);
  });
});

describe('GET /api/ai/providers', () => {
  it('lists every provider in the table, its models and which keys this server holds', async () => {
    const d = desk();
    const res = await listing(d);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.body.house).toEqual({ cap: 100, used: 0 });
    expect(res.body.providers.map((p) => p.id)).toEqual([...PROVIDER_IDS]);
    expect(res.body.providers).toEqual(
      PROVIDERS.map((p) => ({
        id: p.id,
        name: p.name,
        models: [...p.models],
        houseModels: [...p.houseModels],
        defaultModel: p.defaultModel,
        house: p.id === 'openai',
        own: { set: false },
      })),
    );
    expect(res.body.providers[0]).toEqual({
      id: 'openai',
      name: 'OpenAI',
      models: ['gpt-6-luna', 'gpt-5.6-luna', 'gpt-5.4-nano', 'gpt-5.4-mini', 'gpt-6.1-terra', 'gpt-6.1-sol'],
      houseModels: ['gpt-6-luna', 'gpt-5.6-luna', 'gpt-5.4-nano', 'gpt-5.4-mini'],
      defaultModel: 'gpt-6-luna',
      house: true,
      own: { set: false },
    });
    // Looking is not writing.
    expect(readdirSync(d.dir)).toEqual([]);
  });

  it('shows the last four characters of an own key, for its provider only', async () => {
    const d = desk();
    await storeKey(d, 'xai', OWN_KEY);
    const none = Object.fromEntries(PROVIDER_IDS.map((id) => [id, { set: false }]));
    const own = async (): Promise<Record<string, unknown>> =>
      Object.fromEntries((await listing(d)).body.providers.map((p) => [p.id, p.own]));
    expect(await own()).toEqual({ ...none, xai: { set: true, last4: 'WXYZ' } });
    await forgetKey(d, 'xai');
    expect(await own()).toEqual(none);
  });

  it('shows no ending for a key too short to show a part of', async () => {
    const d = desk();
    const stored = await storeKey(d, 'openai', 'short-key-1');
    expect(stored.body).toEqual({ ok: true, provider: 'openai', last4: '' });
    expect((await listing(d)).body.providers[0].own).toStrictEqual({ set: true });
  });
});

describe('POST /api/ai/keys', () => {
  const NO_SPACES = 'A key has no spaces, line breaks or accents in it.';

  it.each<[string, unknown, string]>([
    ['an empty key', '', 'Paste a key.'],
    ['no key', undefined, 'Paste a key.'],
    ['a key that is a number', 12345678, 'Paste a key.'],
    ['a key of 401 characters', 'k'.repeat(401), 'A key is at most 400 characters long.'],
    ['a key with a space in it', 'test-key not-real-0000', NO_SPACES],
    ['a key with a line break after it', 'test-key-not-real-0000\n', NO_SPACES],
    ['a key with a tab in it', 'test-key\tnot-real-0000', NO_SPACES],
    ['a key with an accent in it', 'test-kéy-not-real-0000', NO_SPACES],
  ])('refuses %s, stores nothing and repeats nothing', async (_what, key, error) => {
    const d = desk();
    const res = await storeKey<Refused>(d, 'openai', key);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(existsSync(join(d.dir, 'vault'))).toBe(false);
  });

  it.each<[unknown]>([['mock'], ['__proto__'], ['OpenAI'], [7], [undefined]])(
    'refuses a key for the provider %j',
    async (provider) => {
      const d = desk();
      const res = await storeKey<Refused>(d, provider, OWN_KEY);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'Pick a provider from the list.' });
      expect(existsSync(join(d.dir, 'vault'))).toBe(false);
    },
  );

  it.each<[string, string]>([
    ['a list', '[]'],
    ['a string', `"${OWN_KEY}"`],
    ['null', 'null'],
    ['broken JSON', '{"provider": "openai", "key": '],
  ])('refuses a body that is %s', async (_what, raw) => {
    const d = desk();
    const res = await ask<Refused>(d.app, 'POST', '/api/ai/keys', raw);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Send a provider and a key.' });
    expect(existsSync(join(d.dir, 'vault'))).toBe(false);
  });

  it('takes a key of exactly 400 characters and reads with it', async () => {
    const d = desk();
    const key = `${'k'.repeat(396)}WXYZ`;
    expect((await storeKey(d, 'openai', key)).body).toEqual({ ok: true, provider: 'openai', last4: 'WXYZ' });
    await read(d, [GOOD], { source: 'own' });
    expect(d.calls.map(keySent)).toEqual([key]);
  });
});

describe('DELETE /api/ai/keys/:provider', () => {
  it('forgets the key, and does not mind being asked twice', async () => {
    const d = desk();
    await storeKey(d, 'openai', OWN_KEY);
    for (let n = 0; n < 2; n++) {
      const res = await forgetKey(d, 'openai');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ok: true });
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
    expect((await listing(d)).body.providers[0].own).toEqual({ set: false });
    const res = await read(d, [GOOD], { source: 'own' });
    expect(res.body.errors).toEqual([{ id: 'a', error: 'Add your OpenAI key first.' }]);
    expect(d.calls).toHaveLength(0);
  });

  it('refuses a provider that is not in the table', async () => {
    const d = desk();
    const res = await forgetKey<Refused>(d, 'mock');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Pick a provider from the list.' });
  });
});

describe('POST /api/ai/test', () => {
  const SCORE = '{"score": 60, "confidence": 70}';
  const scorer: Respond = (call) => (call.url === MESSAGES_URL ? messagesReply(SCORE) : chatReply(SCORE));
  const HOUSE = { provider: 'openai', source: 'house' };
  const HOUSE_MODELS =
    'The house key for OpenAI runs gpt-6-luna, gpt-5.6-luna, gpt-5.4-nano, gpt-5.4-mini. Use your own key for other models.';

  it('makes one small reading and says how long it took', async () => {
    const d = desk({ respond: scorer });
    const res = await tryOut(d, HOUSE);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = res.body;
    if (!body.ok) throw new Error('The test reading did not work.');
    expect(Object.keys(body).sort()).toEqual(['model', 'ms', 'ok']);
    expect(body.model).toBe('gpt-6-luna');
    expect(Number.isInteger(body.ms)).toBe(true);
    expect(body.ms).toBeGreaterThanOrEqual(0);
    expect(d.calls).toHaveLength(1);
    expect(d.calls[0].url).toBe(CHAT_URL);
    expect(keySent(d.calls[0])).toBe(HOUSE_KEY);
    expect(systemText(d.calls[0])).toBe(systemPrompt());
    expect(userText(d.calls[0])).toBe(
      'News item:\nAcme Corp raises its full-year profit forecast after a record quarter.',
    );
  });

  it('is never cached: every test is a call, and no reading is written for it', async () => {
    const d = desk({ respond: scorer });
    await tryOut(d, HOUSE);
    await tryOut(d, HOUSE);
    expect(d.calls).toHaveLength(2);
    expect(readdirSync(join(d.dir, 'ai-cache'))).toEqual(['house-usage.json']);
  });

  it('runs the model it is given and names it in the answer', async () => {
    const d = desk({ respond: scorer });
    const res = await tryOut(d, { ...HOUSE, model: 'gpt-5.4-mini' });
    expect(res.body).toMatchObject({ ok: true, model: 'gpt-5.4-mini' });
    expect(d.calls[0].body.model).toBe('gpt-5.4-mini');
  });

  it('says so when the model answers, but not with a score', async () => {
    const d = desk();
    const res = await tryOut(d, HOUSE);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ok: false,
      error: 'gpt-6-luna answered, but not with a score. Try another model.',
    });
  });

  it('says so when the provider turns the key down', async () => {
    const d = desk({ respond: () => refusal(401, 'Incorrect API key provided.') });
    const res = await tryOut(d, HOUSE);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: false, error: 'OpenAI did not accept the key.' });
    expect(d.calls).toHaveLength(1);
  });

  it('says which key is missing, and calls nobody', async () => {
    const d = desk({ respond: scorer });
    expect((await tryOut(d, { provider: 'openai', source: 'own' })).body).toEqual({
      ok: false,
      error: 'Add your OpenAI key first.',
    });
    expect((await tryOut(d, { provider: 'mistral', source: 'house' })).body).toEqual({
      ok: false,
      error: 'There is no house key for Mistral on this server.',
    });
    expect(d.calls).toHaveLength(0);
  });

  it.each<[string, unknown, string]>([
    [
      'a provider that is not in the table',
      { provider: 'mock', source: 'house' },
      'Pick a provider from the list.',
    ],
    ['no key source', { provider: 'openai' }, "Say whose key to use: 'house' or 'own'."],
    ['a house model outside the short list', { ...HOUSE, model: 'gpt-6.1-sol' }, HOUSE_MODELS],
    ['a model that is not a name', { ...HOUSE, model: 'gpt 6' }, 'That is not a model name.'],
    ['a body that is a list', '[]', 'Send a provider and a key source.'],
    ['a body that is broken JSON', '{"provider": ', 'Send a provider and a key source.'],
  ])('refuses %s', async (_what, body, error) => {
    const d = desk({ respond: scorer });
    const res = await tryOut(d, body);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ ok: false, error });
    expect(d.calls).toHaveLength(0);
  });

  it('counts against the house allowance, and an own key does not', async () => {
    const d = desk({ cap: 1, respond: scorer });
    expect((await tryOut(d, HOUSE)).body).toMatchObject({ ok: true });
    expect((await tryOut(d, HOUSE)).body).toEqual({
      ok: false,
      error: 'The house key has used its 1 read for today. Use your own key, or wait until midnight UTC.',
    });
    expect(d.calls).toHaveLength(1);

    await storeKey(d, 'anthropic', OWN_KEY);
    const own = await tryOut(d, { provider: 'anthropic', source: 'own' });
    expect(own.body).toMatchObject({ ok: true, model: 'claude-haiku-5-5' });
    expect(d.calls).toHaveLength(2);
    expect(d.calls[1].url).toBe(MESSAGES_URL);
    expect(keySent(d.calls[1])).toBe(OWN_KEY);
    expect(d.calls[1].body.system).toBe(systemPrompt());
    expect((await listing(d)).body.house).toEqual({ cap: 1, used: 1 });
  });
});

describe('who the routes answer', () => {
  const KEY_BODY = { provider: 'openai', key: OWN_KEY };
  const TEST_BODY = { provider: 'openai', source: 'house' };
  const READ_BODY = { provider: 'openai', source: 'house', items: [GOOD] };

  /** One request to each route, with these headers, to this host. */
  const everyRoute = <T>(d: Desk, headers: Record<string, string>, base: string): Promise<Array<Reply<T>>> =>
    Promise.all([
      ask<T>(d.app, 'GET', `${base}/api/ai/providers`, undefined, headers),
      ask<T>(d.app, 'POST', `${base}/api/ai/keys`, KEY_BODY, headers),
      ask<T>(d.app, 'DELETE', `${base}/api/ai/keys/anthropic`, undefined, headers),
      ask<T>(d.app, 'POST', `${base}/api/ai/test`, TEST_BODY, headers),
      ask<T>(d.app, 'POST', `${base}/api/desk/read`, READ_BODY, headers),
    ]);

  it.each<[string, Record<string, string>, string]>([
    ['from a page on another site', { origin: 'https://evil.example' }, ''],
    ['from a page with no origin of its own', { origin: 'null' }, ''],
    ['from a site named like this machine', { origin: 'http://localhost.evil.example' }, ''],
    ['from a site whose name starts like this machine', { origin: 'http://127.0.0.1.evil.example:5318' }, ''],
    ['from a site that has this machine in its path', { origin: 'http://evil.example/localhost' }, ''],
    ['that the browser marks as coming from another site', { 'sec-fetch-site': 'cross-site' }, ''],
    ['that came in under another host name', {}, 'http://evil.example'],
    ['that came in under a name that starts like this machine', {}, 'http://localhost.evil.example:5318'],
    ['that came in under an address on the network', {}, 'http://192.168.1.20:5318'],
  ])('refuses a request %s, on every route', async (_what, headers, base) => {
    const d = desk();
    await storeKey(d, 'anthropic', OWN_KEY);
    for (const res of await everyRoute<Refused>(d, headers, base)) {
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: LOCAL_ONLY });
    }
    // Nothing was called, spent, stored or forgotten.
    expect(d.calls).toHaveLength(0);
    const after = (await listing(d)).body;
    expect(after.house.used).toBe(0);
    expect(after.providers.map((p) => p.own.set)).toEqual(PROVIDER_IDS.map((id) => id === 'anthropic'));
  });

  it.each<[string, Record<string, string>, string]>([
    [
      'from the page this server serves',
      { origin: 'http://127.0.0.1:5318', 'sec-fetch-site': 'same-origin' },
      'http://127.0.0.1:5318',
    ],
    [
      'from the dev page, passed on by its proxy',
      { origin: 'http://localhost:5317', 'sec-fetch-site': 'same-origin' },
      'http://localhost:5317',
    ],
    [
      'from a page on another port of this machine',
      { origin: 'http://localhost:5317', 'sec-fetch-site': 'same-site' },
      'http://localhost:5318',
    ],
    ['over the IPv6 loopback address', { origin: 'http://[::1]:5318' }, 'http://[::1]:5318'],
    ['typed into the address bar', { 'sec-fetch-site': 'none' }, ''],
    ['from a script on this machine, with no browser headers', {}, ''],
  ])('answers a request %s', async (_what, headers, base) => {
    const d = desk();
    const answers = await everyRoute(d, headers, base);
    expect(answers.map((res) => res.status)).toEqual([200, 200, 200, 200, 200]);
    expect(d.calls).toHaveLength(2);
  });

  it.each<[string]>([
    ['text/plain'],
    ['text/plain;charset=UTF-8'],
    ['application/x-www-form-urlencoded'],
    ['multipart/form-data; boundary=x'],
    ['application/jsonx'],
    ['text/json'],
    [''],
  ])('refuses a POST sent as "%s"', async (type) => {
    const d = desk();
    const headers = { 'content-type': type };
    const posts = await Promise.all([
      ask<Refused>(d.app, 'POST', '/api/ai/keys', KEY_BODY, headers),
      ask<Refused>(d.app, 'POST', '/api/ai/test', TEST_BODY, headers),
      ask<Refused>(d.app, 'POST', '/api/desk/read', READ_BODY, headers),
    ]);
    for (const res of posts) {
      expect(res.status).toBe(415);
      expect(res.body).toEqual({ error: 'Send JSON.' });
    }
    expect(d.calls).toHaveLength(0);
    expect(readdirSync(d.dir)).toEqual([]);
  });

  it('refuses a POST with no content type at all', async () => {
    const d = desk();
    const bytes = new TextEncoder().encode(JSON.stringify(KEY_BODY));
    const withBody = await send<Refused>(d.app, '/api/ai/keys', { method: 'POST', body: bytes });
    const without = await send<Refused>(d.app, '/api/ai/test', { method: 'POST' });
    for (const res of [withBody, without]) {
      expect(res.status).toBe(415);
      expect(res.body).toEqual({ error: 'Send JSON.' });
    }
    expect(readdirSync(d.dir)).toEqual([]);
  });

  it.each<[string]>([['application/json'], ['application/json; charset=utf-8'], ['APPLICATION/JSON']])(
    'takes a POST sent as "%s"',
    async (type) => {
      const d = desk();
      const res = await ask(d.app, 'POST', '/api/ai/keys', KEY_BODY, { 'content-type': type });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ok: true, provider: 'openai', last4: 'WXYZ' });
    },
  );

  it('refuses a key request that is too large, counted or claimed', async () => {
    const d = desk();
    const TOO_LARGE = { error: 'That request is too large.' };
    const counted = await storeKey<Refused>(d, 'openai', 'k'.repeat(16 * 1024));
    expect(counted.status).toBe(413);
    expect(counted.body).toEqual(TOO_LARGE);
    const claimed = await ask<Refused>(d.app, 'POST', '/api/ai/keys', KEY_BODY, {
      'content-length': '999999',
    });
    expect(claimed.status).toBe(413);
    expect(claimed.body).toEqual(TOO_LARGE);
    const test = await tryOut<Refused>(d, { ...TEST_BODY, pad: 'x'.repeat(16 * 1024) });
    expect(test.status).toBe(413);
    expect(test.body).toEqual(TOO_LARGE);
    expect(d.calls).toHaveLength(0);
    expect(readdirSync(d.dir)).toEqual([]);

    // Under the limit it is the key that is too long, not the request.
    const long = await storeKey<Refused>(d, 'openai', 'k'.repeat(15 * 1024));
    expect(long.status).toBe(400);
    expect(long.body).toEqual({ error: 'A key is at most 400 characters long.' });
  });

  it('lets a read request be 2 MB and not a byte more', async () => {
    const d = desk();
    const LIMIT = 2 * 1024 * 1024;
    const body = (pad: number): string => JSON.stringify({ ...READ_BODY, pad: 'x'.repeat(pad) });
    const room = LIMIT - body(0).length;

    const over = await ask<Refused>(d.app, 'POST', '/api/desk/read', body(room + 1));
    expect(over.status).toBe(413);
    expect(over.body).toEqual({ error: 'That request is too large.' });
    expect(d.calls).toHaveLength(0);

    const fits = await ask<ReadResponse>(d.app, 'POST', '/api/desk/read', body(room));
    expect(fits.status).toBe(200);
    expect(fits.body.results).toEqual([{ id: 'a', score: 70, conf: 80, cached: false }]);
  });

  it('never tells a browser that another site may read an answer', async () => {
    const d = desk();
    const preflight = {
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'content-type',
    };
    const foreign = await ask(d.app, 'OPTIONS', '/api/ai/keys', undefined, {
      origin: 'https://evil.example',
      ...preflight,
    });
    expect(foreign.status).toBe(403);
    const local = await ask(d.app, 'OPTIONS', '/api/ai/keys', undefined, {
      origin: 'http://localhost:5317',
      ...preflight,
    });
    expect(local.status).toBe(404);
    for (const res of [foreign, local, await listing(d), await read(d, [GOOD])]) {
      expect([...res.headers.keys()].filter((name) => name.startsWith('access-control-'))).toEqual([]);
    }
  });

  it('leaves the other routes of the server as they were', async () => {
    const tmp = tempDir('tb-desk-');
    cleanups.push(tmp.cleanup);
    const app = new Hono();
    app.get('/api/health', (c) => c.json({ ok: true }));
    app.post('/api/feed/stop', (c) => c.json({ ok: true }));
    mountAi(app, { env: { dataDir: tmp.dir } });
    const health = await send(app, 'http://192.168.1.20:5318/api/health', {
      headers: { origin: 'https://evil.example' },
    });
    expect(health.status).toBe(200);
    expect(health.headers.get('cache-control')).toBeNull();
    expect((await send(app, '/api/feed/stop', { method: 'POST' })).status).toBe(200);
    expect((await send(app, '/api/ai', { method: 'GET' })).status).toBe(404);
    expect((await send(app, '/api/desk', { method: 'GET' })).status).toBe(404);
  });
});

describe('where a key can be seen', () => {
  /** The ways a provider can hand back the key it was sent. */
  const ECHOES: Record<string, (key: string, anthropic: boolean) => ResponseLike> = {
    'whole, in a refusal': (key) => refusal(403, `Key ${key} may not use this model.`),
    'starred, in a refusal': (key) =>
      refusal(403, `Incorrect API key provided: ${key.slice(0, 7)}${'*'.repeat(20)}${key.slice(-4)}.`),
    'dotted, when it is turned away': (key) =>
      refusal(429, `Rate limit reached for ${key.slice(0, 3)}...${key.slice(-4)} on requests per minute.`),
    'whole, when the key is turned down': (key) => refusal(401, `Incorrect API key provided: ${key}`),
    'at the end of a long refusal': (key) => refusal(400, `${'x'.repeat(285)} ${key}`),
    'in an error that comes with a 200': (key, anthropic) =>
      jsonResponse(
        anthropic
          ? { type: 'error', error: { type: 'authentication_error', message: `invalid x-api-key: ${key}` } }
          : { error: { message: `Invalid key ${key}`, code: 'invalid_api_key' } },
      ),
    'in plain text from a gateway': (key) => ({
      ok: false,
      status: 502,
      headers: { get: () => null },
      text: async () => `upstream said: authorization: Bearer ${key}`,
    }),
    'in the reply, with a score': (key, anthropic) =>
      (anthropic ? messagesReply : chatReply)(`{"score": 40, "confidence": 60} sent with ${key}`),
    'in the reply, with no score': (key, anthropic) =>
      (anthropic ? messagesReply : chatReply)(`I was sent ${key} and have no view.`),
    'in a dropped connection': (key) => {
      throw new TypeError(`fetch failed: ${key}`);
    },
    'in the cause of a dropped connection': (key) => {
      throw new TypeError('fetch failed', { cause: { message: `could not send ${key}` } });
    },
  };
  const SECRETS = [HOUSE_KEY, OWN_KEY, 'test-hou', 'test-own', '579-HSKQ', '680-WXYZ', 'HSKQ'];

  function filesUnder(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? filesUnder(path) : [path];
    });
  }

  it('is in no answer, no log line and no file, however the provider hands it back', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    );
    let echo = '';
    const d = desk({
      houseKeys: { OPENAI_API_KEY: HOUSE_KEY, ANTHROPIC_API_KEY: HOUSE_KEY },
      respond: (call) => ECHOES[echo](keySent(call), call.url === MESSAGES_URL),
    });
    const texts: string[] = [];
    const keep = async <T>(asked: Promise<Reply<T>>): Promise<Reply<T>> => {
      const res = await asked;
      texts.push(res.text);
      return res;
    };

    for (const provider of ['openai', 'anthropic']) await keep(storeKey(d, provider, OWN_KEY));
    await keep(listing(d));
    let sent = 0;
    for (echo of Object.keys(ECHOES)) {
      for (const provider of ['openai', 'anthropic']) {
        for (const source of ['house', 'own']) {
          const item = { id: 'a', text: `ACME, ${echo}, read on the ${source} key` };
          const res = await keep(read(d, [item], { provider, source }));
          expect(res.status).toBe(200);
          expect((await keep(tryOut(d, { provider, source }))).status).toBe(200);
          // Every one of these reached the provider, carrying the key it should.
          expect(d.calls.length).toBeGreaterThanOrEqual(sent + 2);
          for (const call of d.calls.slice(sent))
            expect(keySent(call)).toBe(source === 'house' ? HOUSE_KEY : OWN_KEY);
          sent = d.calls.length;
        }
      }
    }
    // What a player may not send is not repeated to them either.
    await keep(storeKey(d, 'openai', `${OWN_KEY} `));
    await keep(storeKey(d, 'mock', OWN_KEY));
    await keep(
      ask(
        d.app,
        'POST',
        '/api/ai/keys',
        { provider: 'openai', key: OWN_KEY },
        { 'content-type': 'text/plain' },
      ),
    );
    await keep(ask(d.app, 'POST', '/api/ai/keys', `{"provider": "openai", "key": "${OWN_KEY}`));
    await keep(listing(d));
    for (const provider of ['openai', 'anthropic']) await keep(forgetKey(d, provider));

    const all = texts.join('\n');
    // The provider's words did come through, with the key taken out of them.
    expect(all).toContain('OpenAI refused the request (HTTP 403): Key [key] may not use this model.');
    expect(all).toContain('Anthropic refused the request (HTTP 403): Incorrect API key provided: [key]');
    expect(all).toContain('Rate limit reached for [key] on requests per minute.');
    expect(all).toContain(`(HTTP 400): ${'x'.repeat(285)} [key]`);
    expect(all).toContain('OpenAI answered with an error: Invalid key [key]');
    expect(all).toContain('Anthropic answered with an error: invalid x-api-key: [key]');
    expect(all).toContain('(HTTP 502): upstream said: authorization: Bearer [key]');
    expect(all).toContain('Could not reach OpenAI (fetch failed: [key]).');
    expect(all).toContain('Could not reach Anthropic (could not send [key]).');
    expect(all).toContain('"score":40,"conf":60');
    for (const secret of SECRETS) expect(all).not.toContain(secret);
    // The four characters shown for a player's own key are the only part of one in any answer.
    expect(all).toContain('"last4":"WXYZ"');
    expect(all.replaceAll('"last4":"WXYZ"', '')).not.toContain('WXYZ');

    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it('is in no file under the data folder in plain text', async () => {
    const d = desk({ houseKeys: { OPENAI_API_KEY: HOUSE_KEY, ANTHROPIC_API_KEY: HOUSE_KEY } });
    for (const provider of PROVIDER_IDS) await storeKey(d, provider, OWN_KEY);
    await read(d, [GOOD, { id: 'b', text: 'ACME says nothing [0]' }]);
    await read(d, [GOOD], { provider: 'anthropic', source: 'own' });
    await tryOut(d, { provider: 'openai', source: 'own' });
    await forgetKey(d, 'xai');

    const files = filesUnder(d.dir);
    expect(
      files.map((path) => path.slice(d.dir.length + 1)).filter((path) => !path.startsWith('ai-cache/')),
    ).toEqual(['vault/keys.json', 'vault/master.key']);
    expect(files.length).toBeGreaterThanOrEqual(6);
    for (const path of files) {
      const text = readFileSync(path, 'latin1');
      // Whole keys and their ends. Four characters could turn up in sealed bytes by chance.
      for (const secret of SECRETS.filter((s) => s.length >= 8)) expect(text, path).not.toContain(secret);
    }
  });
});

describe('when something is wrong on the server', () => {
  const UNREADABLE = 'The key vault cannot be read. Delete the vault folder and add your keys again.';
  const WRONG = 'Something went wrong on the server.';

  it.each<[string, (vault: string) => void, string]>([
    [
      'its keys file is not one of ours',
      (vault) => writeFileSync(join(vault, 'keys.json'), 'not json'),
      UNREADABLE,
    ],
    [
      'its master key is another one',
      (vault) => writeFileSync(join(vault, 'master.key'), Buffer.alloc(32, 7)),
      UNREADABLE,
    ],
    [
      'its master key is gone',
      (vault) => rmSync(join(vault, 'master.key')),
      'The key vault cannot be opened: its master key is missing.',
    ],
    [
      'its master key is cut short',
      (vault) => writeFileSync(join(vault, 'master.key'), 'short'),
      'The key vault cannot be opened: its master key is damaged.',
    ],
  ])('says so when the key vault cannot be opened because %s', async (_what, damage, sentence) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const d = desk();
    await storeKey(d, 'openai', OWN_KEY);
    const vault = join(d.dir, 'vault');
    damage(vault);
    const files = (): Array<[string, string]> =>
      readdirSync(vault)
        .sort()
        .map((name) => [name, readFileSync(join(vault, name), 'base64')]);
    const damaged = files();

    // The house readers are still on offer; the player's own keys show as not set.
    const list = await listing(d);
    expect(list.status).toBe(200);
    expect(list.body.providers.map((p) => p.own)).toEqual(PROVIDER_IDS.map(() => ({ set: false })));
    expect(list.body.providers[0].house).toBe(true);

    const refused = [
      await storeKey<Refused>(d, 'openai', OWN_KEY),
      await storeKey<Refused>(d, 'mistral', OWN_KEY),
      await forgetKey<Refused>(d, 'openai'),
      await read<Refused>(d, [GOOD], { source: 'own' }),
    ];
    for (const res of refused) {
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ error: sentence });
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
    const test = await tryOut(d, { provider: 'openai', source: 'own' });
    expect(test.status).toBe(500);
    expect(test.body).toEqual({ ok: false, error: sentence });
    expect(d.calls).toHaveLength(0);
    // The vault is left as it was found: nothing here writes over a file it cannot read.
    expect(files()).toEqual(damaged);
    // The sentence tells the player what to do, so there is nothing to log.
    expect(error).not.toHaveBeenCalled();

    const house = await read(d, [GOOD]);
    expect(house.body).toEqual({ results: [{ id: 'a', score: 70, conf: 80, cached: false }], errors: [] });
    // A reading that is on disk needs no key, so it needs no vault.
    const cached = await read(d, [GOOD], { source: 'own' });
    expect(cached.body).toEqual({ results: [{ id: 'a', score: 70, conf: 80, cached: true }], errors: [] });
  });

  it.each<[string, unknown, string]>([
    ['an error', new RangeError(`could not look up ${HOUSE_KEY}`), '[ai] RangeError'],
    ['something that is not an error', `could not look up ${HOUSE_KEY}`, '[ai] error'],
  ])(
    'answers with one plain sentence when %s is thrown, and logs its kind only',
    async (_what, thrown, line) => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const d = desk({
        lookup: () => {
          throw thrown;
        },
      });
      const answers = [await ask<Refused>(d.app, 'GET', '/api/ai/providers'), await read<Refused>(d, [GOOD])];
      for (const res of answers) {
        expect(res.status).toBe(500);
        expect(res.body).toEqual({ error: WRONG });
        expect(res.headers.get('cache-control')).toBe('no-store');
      }
      const test = await tryOut(d, { provider: 'openai', source: 'house' });
      expect(test.status).toBe(500);
      expect(test.body).toEqual({ ok: false, error: WRONG });
      expect(error.mock.calls).toEqual([[line], [line], [line]]);
      expect(d.calls).toHaveLength(0);
    },
  );

  it('does the same when the key vault cannot be written, without naming the folder', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const d = desk();
    writeFileSync(join(d.dir, 'vault'), 'a file where the vault folder goes');
    const res = await storeKey<Refused>(d, 'openai', OWN_KEY);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: WRONG });
    expect(error.mock.calls).toEqual([['[ai] Error']]);
    expect((await listing(d)).body.providers[0].own).toEqual({ set: false });
  });

  it('still reads when the cache folder cannot be written, and still counts the house reads', async () => {
    const d = desk({ cap: 2 });
    writeFileSync(join(d.dir, 'ai-cache'), 'a file where the cache folder goes');
    const res = await read(d, [GOOD, { id: 'b', text: 'ACME [10]' }, { id: 'c', text: 'ACME [20]' }]);
    expect(res.status).toBe(200);
    expect(res.body.results).toEqual([
      { id: 'a', score: 70, conf: 80, cached: false },
      { id: 'b', score: 10, conf: 80, cached: false },
    ]);
    const spent =
      'The house key has used its 2 reads for today. Use your own key, or wait until midnight UTC.';
    expect(res.body.errors).toEqual([{ id: 'c', error: spent }]);
    // Nothing could be kept, so the same item would be a new call: and there are none left today.
    expect((await read(d, [GOOD])).body.errors).toEqual([{ id: 'a', error: spent }]);
    expect((await listing(d)).body.house).toEqual({ cap: 2, used: 2 });
    expect(d.calls).toHaveLength(2);
  });
});
