/**
 * The client side of the AI routes, against a stand-in for `fetch`: what is sent, the one place a key
 * may travel, and what a failure turns into. No server and no provider is called.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AiError,
  deleteKey,
  listProviders,
  type ProvidersResponse,
  readItems,
  saveKey,
  testModel,
} from '../src/ai/api.ts';

/** An obviously made-up key. */
const FAKE_KEY = 'test-key-not-real-0000';
const OFFLINE = /The game server is not running/;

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

const list = (used: number): ProvidersResponse => ({
  providers: [
    {
      id: 'openai',
      name: 'OpenAI',
      models: ['gpt-6-luna'],
      houseModels: ['gpt-6-luna'],
      defaultModel: 'gpt-6-luna',
      house: true,
      own: { set: false },
    },
  ],
  house: { cap: 5000, used },
});

beforeEach(() => {
  calls = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the AI routes, from the page', () => {
  it('lists the providers with a plain GET', async () => {
    answer(json(list(120)));
    expect(await listProviders()).toEqual(list(120));
    expect(calls).toEqual([{ url: '/api/ai/providers', init: undefined }]);
  });

  it('sends a key once, trimmed, in the body of a JSON POST and nowhere else', async () => {
    answer(json({ ok: true, provider: 'openai', last4: '0000' }));
    expect(await saveKey('openai', `  ${FAKE_KEY}\n`)).toBe('0000');
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0]!;
    expect(url).toBe('/api/ai/keys');
    expect(init!.method).toBe('POST');
    expect(init!.headers).toEqual({ 'content-type': 'application/json' });
    expect(sent()).toEqual({ provider: 'openai', key: FAKE_KEY });
  });

  it('keeps the key out of the error when the server refuses it', async () => {
    answer(json({ error: 'A key has no spaces, line breaks or accents in it.' }, 400));
    const failed = await saveKey('openai', 'test key not real').catch((err: unknown) => err);
    expect(failed).toBeInstanceOf(AiError);
    expect((failed as AiError).message).toBe('A key has no spaces, line breaks or accents in it.');
    expect((failed as AiError).message).not.toContain('test key');
  });

  it('forgets a key with a DELETE that names only the provider', async () => {
    answer(json({ ok: true }), json({ ok: true }));
    await deleteKey('openai');
    await deleteKey('odd/name here');
    expect(calls.map((c) => [c.url, c.init?.method])).toEqual([
      ['/api/ai/keys/openai', 'DELETE'],
      ['/api/ai/keys/odd%2Fname%20here', 'DELETE'],
    ]);
    expect(calls[0]!.init!.body).toBeUndefined();
  });

  it('reports a test in the server’s words, whichever way it failed', async () => {
    answer(
      json({ ok: true, ms: 412, model: 'gpt-6-luna' }),
      json({ ok: false, error: 'Add your OpenAI key first.' }),
      json({ ok: false, error: 'That is not a model name.' }, 400),
      new TypeError('fetch failed'),
    );
    expect(await testModel('openai', 'house')).toEqual({ ok: true, ms: 412, model: 'gpt-6-luna' });
    expect(await testModel('openai', 'own')).toEqual({ ok: false, error: 'Add your OpenAI key first.' });
    expect(await testModel('openai', 'own', 'not a model')).toEqual({
      ok: false,
      error: 'That is not a model name.',
    });
    const down = await testModel('openai', 'own');
    expect(down.ok).toBe(false);
    expect(down.ok === false && down.error).toMatch(OFFLINE);
    // The model is only named when the caller picked one.
    expect(sent(0)).toEqual({ provider: 'openai', source: 'house' });
    expect(sent(2)).toEqual({ provider: 'openai', source: 'own', model: 'not a model' });
  });

  it('asks for readings with the reader’s provider, key source, model and instructions', async () => {
    const items = [{ id: 'n001', text: 'Nova Robotics wins a large order.' }];
    const reply = { results: [{ id: 'n001', score: 60, conf: 80, cached: false }], errors: [] };
    answer(json(reply), json(reply));
    expect(
      await readItems(
        { provider: 'anthropic', key: 'own', model: 'claude-haiku-5-5', instructions: 'Be careful.' },
        items,
      ),
    ).toEqual(reply);
    await readItems({ provider: 'openai', key: 'house', model: '', instructions: '' }, items);
    expect(calls[0]!.url).toBe('/api/desk/read');
    expect(sent(0)).toEqual({
      provider: 'anthropic',
      source: 'own',
      model: 'claude-haiku-5-5',
      instructions: 'Be careful.',
      items,
    });
    // An empty model or instructions is left out, so the server uses its defaults.
    expect(sent(1)).toEqual({ provider: 'openai', source: 'house', items });
  });

  it('turns every kind of failure into a sentence that is safe to show', async () => {
    answer(
      new TypeError('fetch failed'),
      // What the dev server's proxy sends when nothing is listening behind it.
      new Response('', { status: 500 }),
      new Response('<html>hello</html>', { status: 200 }),
      json({ error: 'Pick a provider from the list.' }, 400),
      json({ nothing: 'useful' }, 500),
    );
    const failures: string[] = [];
    for (let k = 0; k < 5; k++) {
      const err = await listProviders().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AiError);
      failures.push((err as AiError).message);
    }
    expect(failures[0]).toMatch(OFFLINE);
    expect(failures[1]).toMatch(OFFLINE);
    expect(failures[2]).toBe('The server sent an answer this page cannot read.');
    expect(failures[3]).toBe('Pick a provider from the list.');
    expect(failures[4]).toBe('The server refused that request.');
  });
});

describe('the shared list of providers', () => {
  // The list lives in the module, so each test starts from a fresh copy of it.
  const fresh = async () => {
    vi.resetModules();
    return await import('../src/ai/useProviders.ts');
  };

  it('is empty until asked for, and holds no key afterwards', async () => {
    const { providersSnapshot, refreshProviders } = await fresh();
    expect(providersSnapshot()).toMatchObject({ data: null, error: null, loading: false });
    expect(calls).toEqual([]);
    answer(json(list(120)));
    const wait = refreshProviders();
    expect(providersSnapshot().loading).toBe(true);
    await wait;
    expect(providersSnapshot()).toMatchObject({ data: list(120), error: null, loading: false });
  });

  it('keeps the last list when a refresh fails, and says why', async () => {
    const { providersSnapshot, refreshProviders } = await fresh();
    answer(json(list(120)), new TypeError('fetch failed'), json(list(121)));
    await refreshProviders();
    await refreshProviders();
    const failed = providersSnapshot();
    expect(failed.data).toEqual(list(120));
    expect(failed.error).toMatch(OFFLINE);
    expect(failed.loading).toBe(false);
    await refreshProviders();
    expect(providersSnapshot()).toMatchObject({ data: list(121), error: null });
  });

  it('never lets an answer that was overtaken replace a newer one', async () => {
    const { providersSnapshot, refreshProviders } = await fresh();
    const gates: ((r: Response) => void)[] = [];
    vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => gates.push(resolve)));
    let firstDone = false;
    const first = refreshProviders().then(() => {
      firstDone = true;
    });
    const second = refreshProviders();
    // The newer request is answered first; the older answer arrives late and is dropped.
    gates[1]!(json(list(121)));
    await second;
    expect(providersSnapshot()).toMatchObject({ data: list(121), loading: false });
    expect(firstDone).toBe(false);
    gates[0]!(json(list(120)));
    await first;
    expect(providersSnapshot().data).toEqual(list(121));
  });

  it('makes a caller that was overtaken wait for the newest answer', async () => {
    const { providersSnapshot, refreshProviders } = await fresh();
    const gates: ((r: Response) => void)[] = [];
    vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => gates.push(resolve)));
    let firstDone = false;
    const first = refreshProviders().then(() => {
      firstDone = true;
    });
    const second = refreshProviders();
    gates[0]!(json(list(120)));
    // Give the older answer every chance to settle its caller early.
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(firstDone).toBe(false);
    expect(providersSnapshot()).toMatchObject({ data: null, loading: true });
    gates[1]!(json(list(121)));
    await Promise.all([first, second]);
    expect(providersSnapshot()).toMatchObject({ data: list(121), loading: false });
  });
});
