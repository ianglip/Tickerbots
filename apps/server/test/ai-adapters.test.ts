import { describe, expect, it } from 'vitest';
import { jsonResponse } from '../../../packages/marketdata/test/helpers.ts';
import {
  buildChatRequest,
  errorDetail,
  type FetchLike,
  type RequestInitLike,
  type ResponseLike,
  readChatReply,
  scrubKey,
} from '../src/ai/adapters.ts';
import { adjustShape, ChatClient } from '../src/ai/chat.ts';
import { type ChatShape, type Provider, type ProviderId, providerById } from '../src/ai/providers.ts';

// Made up for these tests: no provider issued it.
const KEY = 'test-key-not-real-0123456789-WXYZ';
const SYSTEM = 'You are an analyst on a markets desk.';
const USER = 'News item:\nAcme beats estimates.';
const ANSWER = '{"score": 40, "confidence": 70}';
const MESSAGES = [
  { role: 'system', content: SYSTEM },
  { role: 'user', content: USER },
];

const provider = (id: ProviderId): Provider => providerById(id)!;
const OPENAI = provider('openai');
const ANTHROPIC = provider('anthropic');
const OPENROUTER = provider('openrouter');

interface Call {
  url: string;
  init: RequestInitLike;
  body: Record<string, unknown>;
}

type Respond = (call: Call, n: number) => ResponseLike | Promise<ResponseLike>;

/** A fetch that records what it was asked and answers from `respond`. Nothing here touches the network. */
function recorder(respond: Respond): { calls: Call[]; fetch: FetchLike } {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const call: Call = { url, init, body: JSON.parse(init.body ?? '{}') as Record<string, unknown> };
    calls.push(call);
    return respond(call, calls.length);
  };
  return { calls, fetch };
}

/** Answers with each reply in turn; the last one repeats. */
function inTurn(...replies: ResponseLike[]): Respond {
  return (_call, n) => replies[Math.min(n, replies.length) - 1];
}

function client(fetch: FetchLike, timeoutMs = 20_000): { chat: ChatClient; sleeps: number[] } {
  const sleeps: number[] = [];
  const chat = new ChatClient({
    fetch,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    timeoutMs,
  });
  return { chat, sleeps };
}

const chatReply = (content: string): ResponseLike =>
  jsonResponse({ choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] });

const messagesReply = (text: string): ResponseLike =>
  jsonResponse({
    type: 'message',
    role: 'assistant',
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
  });

const refusal = (status: number, message: string, headers: Record<string, string> = {}): ResponseLike =>
  jsonResponse({ error: { message, type: 'invalid_request_error' } }, status, headers);

describe('OpenAI-compatible chat', () => {
  it('sends one POST to the exact chat URL, with the key in the authorization header and nowhere else', async () => {
    const r = recorder(() => chatReply(ANSWER));
    const reply = await client(r.fetch).chat.chat(OPENAI, 'gpt-6-luna', KEY, SYSTEM, USER);
    expect(reply).toEqual({ ok: true, text: ANSWER });
    expect(r.calls).toHaveLength(1);
    const { url, init, body } = r.calls[0];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.signal.aborted).toBe(false);
    expect(init.headers).toEqual({ 'content-type': 'application/json', authorization: `Bearer ${KEY}` });
    expect(body).toEqual({
      model: 'gpt-6-luna',
      messages: MESSAGES,
      temperature: 0,
      reasoning_effort: 'none',
      max_completion_tokens: 1024,
    });
    expect(url).not.toContain(KEY);
    expect(init.body).not.toContain(KEY);
  });

  it.each([
    [
      'google',
      'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      { reasoning_effort: 'minimal', max_tokens: 1024 },
    ],
    ['xai', 'https://api.x.ai/v1/chat/completions', { temperature: 0, max_completion_tokens: 1024 }],
    ['mistral', 'https://api.mistral.ai/v1/chat/completions', { temperature: 0, max_tokens: 1024 }],
    [
      'together',
      'https://api.together.ai/v1/chat/completions',
      { temperature: 0, reasoning_effort: 'low', max_tokens: 1024 },
    ],
    [
      'deepseek',
      'https://api.deepseek.com/chat/completions',
      { temperature: 0, reasoning_effort: 'none', max_tokens: 1024 },
    ],
    [
      'openrouter',
      'https://openrouter.ai/api/v1/chat/completions',
      { temperature: 0, reasoning_effort: 'none', max_tokens: 1024 },
    ],
  ] as const)('speaks to %s at its own URL, with the fields its models take', async (id, url, fields) => {
    const p = provider(id);
    const r = recorder(() => chatReply(ANSWER));
    const reply = await client(r.fetch).chat.chat(p, p.defaultModel, KEY, SYSTEM, USER);
    expect(reply).toEqual({ ok: true, text: ANSWER });
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0].url).toBe(url);
    expect(r.calls[0].init.headers).toEqual({
      'content-type': 'application/json',
      authorization: `Bearer ${KEY}`,
    });
    expect(r.calls[0].body).toEqual({ model: p.defaultModel, messages: MESSAGES, ...fields });
  });

  it('sends only what the shape asks for', () => {
    const bare: ChatShape = { effort: null, temperature: false, tokensField: 'max_tokens' };
    expect(buildChatRequest(OPENAI, 'some-model', KEY, SYSTEM, USER, bare)).toEqual({
      headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
      body: { model: 'some-model', messages: MESSAGES, max_tokens: 1024 },
    });
  });

  it('reads the text of a reply', () => {
    const read = (message: unknown, finish = 'stop'): unknown =>
      readChatReply(OPENAI, { choices: [{ index: 0, message, finish_reason: finish }] });
    expect(read({ role: 'assistant', content: `  ${ANSWER}\n` })).toEqual({ ok: true, text: ANSWER });
    expect(
      read({
        content: [
          { type: 'reasoning', text: 'The outlook was cut.' },
          { type: 'text', text: '{"score": 40,' },
          { text: ' "confidence": 70}' },
        ],
      }),
    ).toEqual({ ok: true, text: ANSWER });
    // Thinking that a provider puts beside the content is not the answer.
    expect(read({ content: ANSWER, reasoning_content: '{"score": -90, "confidence": 5}' })).toEqual({
      ok: true,
      text: ANSWER,
    });
  });

  it('says why a reply has no text', () => {
    const read = (choice: unknown): unknown => readChatReply(OPENAI, { choices: [choice] });
    expect(read({ message: { content: null, refusal: 'I cannot help with that.' } })).toEqual({
      ok: false,
      error: 'The model declined to read this item.',
    });
    expect(read({ message: { content: '' }, finish_reason: 'length' })).toEqual({
      ok: false,
      error: 'The model ran out of room before it answered.',
    });
    expect(read({ message: { content: '' }, finish_reason: 'content_filter' })).toEqual({
      ok: false,
      error: 'OpenAI would not pass this item through its filter.',
    });
    expect(read({ message: { content: '   ' }, finish_reason: 'stop' })).toEqual({
      ok: false,
      error: 'OpenAI sent an empty reply.',
    });
    expect(read({ finish_reason: 'stop' })).toEqual({ ok: false, error: 'OpenAI sent an empty reply.' });
    expect(read(null)).toEqual({ ok: false, error: 'OpenAI sent an empty reply.' });
    expect(readChatReply(OPENAI, { choices: [] })).toEqual({
      ok: false,
      error: 'OpenAI sent an empty reply.',
    });
    expect(readChatReply(OPENAI, {})).toEqual({ ok: false, error: 'OpenAI sent an empty reply.' });
    for (const reply of [null, 'text', 7, [ANSWER]]) {
      expect(readChatReply(OPENAI, reply)).toEqual({
        ok: false,
        error: 'OpenAI sent a reply that could not be read.',
      });
    }
  });

  it('passes on an error that came with a 200', () => {
    expect(readChatReply(OPENROUTER, { error: { message: 'Provider returned error', code: 502 } })).toEqual({
      ok: false,
      error: 'OpenRouter answered with an error: Provider returned error',
    });
    expect(readChatReply(OPENROUTER, { error: { message: `No credit on ${KEY}` } }, KEY)).toEqual({
      ok: false,
      error: 'OpenRouter answered with an error: No credit on [key]',
    });
  });
});

describe('Anthropic Messages', () => {
  it('sends one POST to the exact messages URL, with the key in x-api-key and nowhere else', async () => {
    const r = recorder(() => messagesReply(ANSWER));
    const reply = await client(r.fetch).chat.chat(ANTHROPIC, 'claude-haiku-5-5', KEY, SYSTEM, USER);
    expect(reply).toEqual({ ok: true, text: ANSWER });
    expect(r.calls).toHaveLength(1);
    const { url, init, body } = r.calls[0];
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.headers).toEqual({
      'content-type': 'application/json',
      'x-api-key': KEY,
      'anthropic-version': '2026-10-21',
    });
    expect(body).toEqual({
      model: 'claude-haiku-5-5',
      max_tokens: 1024,
      system: SYSTEM,
      messages: [{ role: 'user', content: USER }],
      output_config: { effort: 'low' },
    });
    // This API version refuses sampling settings, and how much to think is left to the effort.
    for (const field of ['temperature', 'top_p', 'top_k', 'thinking']) expect(body).not.toHaveProperty(field);
    expect(url).not.toContain(KEY);
    expect(init.body).not.toContain(KEY);
  });

  it('sends only what the shape asks for', () => {
    const bare: ChatShape = { effort: null, temperature: true, tokensField: 'max_completion_tokens' };
    expect(buildChatRequest(ANTHROPIC, 'some-model', KEY, SYSTEM, USER, bare)).toEqual({
      headers: { 'content-type': 'application/json', 'x-api-key': KEY, 'anthropic-version': '2026-10-21' },
      body: {
        model: 'some-model',
        max_tokens: 1024,
        system: SYSTEM,
        messages: [{ role: 'user', content: USER }],
      },
    });
  });

  it('reads the text blocks of a reply and leaves the thinking out', () => {
    expect(
      readChatReply(ANTHROPIC, {
        type: 'message',
        content: [
          { type: 'thinking', thinking: 'My first guess is {"score": 90, "confidence": 90}.' },
          { type: 'text', text: '{"score": 40,' },
          { type: 'text', text: ' "confidence": 70}\n' },
        ],
        stop_reason: 'end_turn',
      }),
    ).toEqual({ ok: true, text: ANSWER });
  });

  it('says why a reply has no text', () => {
    expect(
      readChatReply(ANTHROPIC, {
        type: 'message',
        content: [{ type: 'text', text: 'I will not' }],
        stop_reason: 'refusal',
      }),
    ).toEqual({ ok: false, error: 'The model declined to read this item.' });
    expect(
      readChatReply(ANTHROPIC, {
        type: 'message',
        content: [{ type: 'thinking', thinking: 'Still weighing it' }],
        stop_reason: 'max_tokens',
      }),
    ).toEqual({ ok: false, error: 'The model ran out of room before it answered.' });
    expect(readChatReply(ANTHROPIC, { type: 'message', content: [], stop_reason: 'end_turn' })).toEqual({
      ok: false,
      error: 'Anthropic sent an empty reply.',
    });
    expect(readChatReply(ANTHROPIC, { type: 'message' })).toEqual({
      ok: false,
      error: 'Anthropic sent an empty reply.',
    });
    expect(
      readChatReply(ANTHROPIC, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }),
    ).toEqual({ ok: false, error: 'Anthropic answered with an error: Overloaded' });
    expect(readChatReply(ANTHROPIC, [])).toEqual({
      ok: false,
      error: 'Anthropic sent a reply that could not be read.',
    });
  });
});

describe('what a provider said was wrong', () => {
  it.each([
    [
      'an error object',
      '{"error":{"message":"The model does not exist.","type":"invalid_request_error"}}',
      'The model does not exist.',
    ],
    [
      "Anthropic's error",
      '{"type":"error","error":{"type":"not_found_error","message":"model: nope"}}',
      'model: nope',
    ],
    ['an error string', '{"error":"Rate limit reached"}', 'Rate limit reached'],
    ['a list of errors', '[{"error":{"code":400,"message":"API key not valid."}}]', 'API key not valid.'],
    ['a message', '{"message":"Not found"}', 'Not found'],
    ['a detail', '{"detail":"Invalid model"}', 'Invalid model'],
    [
      'a structured detail',
      '{"detail":[{"loc":["body","model"],"msg":"field required"}]}',
      '[{"loc":["body","model"],"msg":"field required"}]',
    ],
    ['a structured message', '{"error":{"message":{"reason":"quota"}}}', '{"reason":"quota"}'],
    ['plain text', '  upstream connect\n error  ', 'upstream connect error'],
    ['a page of HTML', '<html><body><h1>502 Bad Gateway</h1></body></html>', ''],
    ['an error message that is HTML', '{"error":{"message":"<html>Bad Gateway</html>"}}', ''],
    ['nothing', '', ''],
  ])('finds it in %s', (_what, raw, detail) => {
    expect(errorDetail(raw)).toBe(detail);
  });

  it('cuts a long answer short', () => {
    expect(errorDetail('x'.repeat(300))).toBe('x'.repeat(300));
    const cut = errorDetail(JSON.stringify({ error: { message: 'x'.repeat(5_000) } }));
    expect(cut).toBe(`${'x'.repeat(299)}…`);
    expect(cut).toHaveLength(300);
  });

  it('takes the key out before the cut, so no part of it is left at the end', () => {
    const detail = errorDetail(JSON.stringify({ error: { message: `${'x'.repeat(293)} ${KEY}` } }), KEY);
    expect(detail).toBe(`${'x'.repeat(293)} [key]`);
    expect(detail).not.toContain('test-');
  });
});

describe('taking a key out of text', () => {
  it('removes the key wherever it is', () => {
    expect(scrubKey(`Bad key ${KEY} given`, KEY)).toBe('Bad key [key] given');
    expect(scrubKey(`Bearer:${KEY},${KEY}`, KEY)).toBe('Bearer:[key],[key]');
    expect(scrubKey(KEY, KEY)).toBe('[key]');
  });

  it('removes anything that holds one of its ends', () => {
    expect(scrubKey('ends with 789-WXYZ.', KEY)).toBe('ends with [key]');
    expect(scrubKey('starts with test-key-not', KEY)).toBe('starts with [key]');
    expect(scrubKey('(test-key-n) and "789-WXYZ"', KEY)).toBe('[key] and [key]');
  });

  it('removes a key the provider masked', () => {
    expect(scrubKey('Incorrect API key provided: te**************YZ. Try again.', KEY)).toBe(
      'Incorrect API key provided: [key] Try again.',
    );
    expect(scrubKey('Key ****WXYZ was refused', '')).toBe('Key [key] was refused');
    expect(scrubKey('Key test...WXYZ was refused', KEY)).toBe('Key [key] was refused');
    expect(scrubKey('Key …WXYZ was refused', KEY)).toBe('Key [key] was refused');
  });

  it('leaves ordinary text alone', () => {
    const text = 'Please wait... the model is loading (2 * 3 = 6). Try again in 20s.';
    expect(scrubKey(text, KEY)).toBe(text);
    expect(scrubKey(text, '')).toBe(text);
    expect(scrubKey('nothing to hide', KEY)).toBe('nothing to hide');
  });

  it('takes a short key out whole, and does not guess at its ends', () => {
    expect(scrubKey('abc shortkey12 hort key1', 'shortkey12')).toBe('abc [key] hort key1');
  });

  it('reads a key as plain characters, whatever they are', () => {
    const odd = 'a.b*c+d?e(f)g[h]i{j}k|l^m$n\\o-0123';
    expect(scrubKey(`x ${odd} y`, odd)).toBe('x [key] y');
    expect(scrubKey('see a.b*c+d?zz', odd)).toBe('see [key]');
    expect(scrubKey('see aXb*c+d?zz', odd)).toBe('see aXb*c+d?zz');
  });
});

describe('changing shape after a refusal', () => {
  const openai: ChatShape = { effort: 'none', temperature: true, tokensField: 'max_completion_tokens' };
  const claude: ChatShape = { effort: 'low', temperature: false, tokensField: 'max_tokens' };

  it('drops the temperature', () => {
    expect(adjustShape('openai', openai, "Unsupported value: 'temperature' does not support 0.")).toEqual({
      ...openai,
      temperature: false,
    });
  });

  it('swaps the name of the length cap, but only when the one that was sent is named', () => {
    const says = (field: string, other: string): string =>
      `Unsupported parameter: '${field}' is not supported with this model. Use '${other}' instead.`;
    expect(adjustShape('openai', openai, says('max_completion_tokens', 'max_tokens'))).toEqual({
      ...openai,
      tokensField: 'max_tokens',
    });
    const older: ChatShape = { ...openai, tokensField: 'max_tokens' };
    expect(adjustShape('openai', older, says('max_tokens', 'max_completion_tokens'))).toEqual(openai);
    expect(adjustShape('openai', openai, 'max_tokens is too large: 1024')).toBeNull();
  });

  it('steps the reasoning effort up to the lowest level the model names, or leaves it out', () => {
    const levels = "'reasoning_effort' does not support 'none' with this model. Supported values are: ";
    expect(adjustShape('openai', openai, `${levels}'minimal', 'low', 'medium', and 'high'.`)).toEqual({
      ...openai,
      effort: 'minimal',
    });
    expect(adjustShape('openai', openai, `${levels}'low', 'medium', and 'high'.`)).toEqual({
      ...openai,
      effort: 'low',
    });
    expect(adjustShape('openai', { ...openai, effort: 'low' }, `${levels}'medium' and 'high'.`)).toEqual({
      ...openai,
      effort: null,
    });
    expect(adjustShape('openai', openai, 'Unrecognized request argument supplied: reasoning_effort')).toEqual(
      { ...openai, effort: null },
    );
    expect(adjustShape('openai', openai, 'Thinking cannot be turned off for this model.')).toEqual({
      ...openai,
      effort: null,
    });
  });

  it('has nothing to try when the complaint is about something else', () => {
    expect(adjustShape('openai', openai, 'The model `nope` does not exist.')).toBeNull();
    expect(adjustShape('openai', openai, '')).toBeNull();
    const bare: ChatShape = { effort: null, temperature: false, tokensField: 'max_tokens' };
    expect(adjustShape('openai', bare, 'temperature and reasoning_effort are not supported')).toBeNull();
  });

  it('only ever changes the effort of a Claude request', () => {
    expect(adjustShape('anthropic', claude, 'output_config.effort: Extra inputs are not permitted')).toEqual({
      ...claude,
      effort: null,
    });
    expect(adjustShape('anthropic', claude, 'This model does not support the effort parameter.')).toEqual({
      ...claude,
      effort: null,
    });
    expect(adjustShape('anthropic', claude, 'max_tokens: 1024 > 512, the most this model allows')).toBeNull();
    expect(adjustShape('anthropic', claude, 'temperature: Extra inputs are not permitted')).toBeNull();
    expect(adjustShape('anthropic', { ...claude, effort: null }, 'output_config: unknown field')).toBeNull();
  });
});

describe('finding the fields a model takes', () => {
  it('sends the request again with the other name for the length cap, and remembers it', async () => {
    const r = recorder(
      inTurn(
        refusal(
          400,
          "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
        ),
        chatReply(ANSWER),
      ),
    );
    const { chat, sleeps } = client(r.fetch);
    const reply = await chat.chat(OPENROUTER, 'openai/gpt-6.1-sol', KEY, SYSTEM, USER);
    expect(reply).toEqual({ ok: true, text: ANSWER });
    expect(r.calls).toHaveLength(2);
    expect(r.calls[0].body).toHaveProperty('max_tokens', 1024);
    expect(r.calls[1].body).toHaveProperty('max_completion_tokens', 1024);
    expect(r.calls[1].body).not.toHaveProperty('max_tokens');
    // A change of shape is not a retry: nothing waits.
    expect(sleeps).toEqual([]);

    // The next reading of that model starts with what worked. Another model starts from the table.
    await chat.chat(OPENROUTER, 'openai/gpt-6.1-sol', KEY, SYSTEM, USER);
    expect(r.calls).toHaveLength(3);
    expect(r.calls[2].body).toHaveProperty('max_completion_tokens', 1024);
    await chat.chat(OPENROUTER, 'openai/gpt-6-luna', KEY, SYSTEM, USER);
    expect(r.calls).toHaveLength(4);
    expect(r.calls[3].body).toHaveProperty('max_tokens', 1024);
  });

  it('steps the reasoning effort up for a model that cannot switch it off', async () => {
    const r = recorder(
      inTurn(
        refusal(
          400,
          "'reasoning_effort' does not support 'none' with this model. Supported values are: 'minimal', 'low', 'medium', and 'high'.",
        ),
        chatReply(ANSWER),
      ),
    );
    const reply = await client(r.fetch).chat.chat(OPENAI, 'gpt-5-nano', KEY, SYSTEM, USER);
    expect(reply).toEqual({ ok: true, text: ANSWER });
    expect(r.calls.map((c) => c.body.reasoning_effort)).toEqual(['none', 'minimal']);
  });

  it('works through more than one refusal', async () => {
    const r = recorder(
      inTurn(
        refusal(400, "Unsupported value: 'temperature' does not support 0 with this model."),
        refusal(400, 'Unrecognized request argument supplied: reasoning_effort'),
        chatReply(ANSWER),
      ),
    );
    const reply = await client(r.fetch).chat.chat(OPENAI, 'gpt-4o-mini', KEY, SYSTEM, USER);
    expect(reply).toEqual({ ok: true, text: ANSWER });
    expect(r.calls).toHaveLength(3);
    expect(r.calls[2].body).toEqual({
      model: 'gpt-4o-mini',
      messages: MESSAGES,
      max_completion_tokens: 1024,
    });
  });

  it('reads a 422 the same way', async () => {
    const r = recorder(
      inTurn(
        jsonResponse(
          {
            detail: [
              {
                type: 'extra_forbidden',
                loc: ['body', 'temperature'],
                msg: 'Extra inputs are not permitted',
              },
            ],
          },
          422,
        ),
        chatReply(ANSWER),
      ),
    );
    const mistral = provider('mistral');
    const reply = await client(r.fetch).chat.chat(mistral, 'magistral-small-latest', KEY, SYSTEM, USER);
    expect(reply).toEqual({ ok: true, text: ANSWER });
    expect(r.calls).toHaveLength(2);
    expect(r.calls[1].body).toEqual({
      model: 'magistral-small-latest',
      messages: MESSAGES,
      max_tokens: 1024,
    });
  });

  it('leaves the effort out for a Claude model that does not take one', async () => {
    const r = recorder(
      inTurn(
        jsonResponse(
          {
            type: 'error',
            error: {
              type: 'invalid_request_error',
              message: 'output_config.effort: Extra inputs are not permitted',
            },
          },
          400,
        ),
        messagesReply(ANSWER),
      ),
    );
    const reply = await client(r.fetch).chat.chat(ANTHROPIC, 'claude-haiku-4-5', KEY, SYSTEM, USER);
    expect(reply).toEqual({ ok: true, text: ANSWER });
    expect(r.calls).toHaveLength(2);
    expect(r.calls[0].body).toHaveProperty('output_config', { effort: 'low' });
    expect(r.calls[1].body).not.toHaveProperty('output_config');
  });

  it('does not take a word in the name of the model for a complaint about a field', async () => {
    const model = 'qwen/qwen3-thinking-preview';
    const r = recorder(() => refusal(400, `You do not have access to the model ${model}.`));
    const reply = await client(r.fetch).chat.chat(OPENROUTER, model, KEY, SYSTEM, USER);
    expect(r.calls).toHaveLength(1);
    expect(reply).toEqual({
      ok: false,
      error: `OpenRouter refused the request (HTTP 400): You do not have access to the model ${model}.`,
    });
  });

  it('stops after a few tries when nothing satisfies the model, and never sends a shape twice', async () => {
    const r = recorder(() =>
      refusal(400, 'temperature, reasoning_effort, max_tokens and max_completion_tokens are not supported.'),
    );
    const { chat, sleeps } = client(r.fetch);
    const reply = await chat.chat(OPENAI, 'gpt-6-luna', KEY, SYSTEM, USER);
    expect(reply.ok).toBe(false);
    expect(r.calls.length).toBeGreaterThan(1);
    expect(r.calls.length).toBeLessThanOrEqual(5);
    expect(new Set(r.calls.map((c) => c.init.body)).size).toBe(r.calls.length);
    expect(sleeps).toEqual([]);
  });
});

describe('a provider that turns a reading away', () => {
  it('waits as long as a 429 asks, then tries once more', async () => {
    const r = recorder(inTurn(refusal(429, 'Slow down.', { 'retry-after': '2' }), chatReply(ANSWER)));
    const { chat, sleeps } = client(r.fetch);
    expect(await chat.chat(OPENAI, 'gpt-6-luna', KEY, SYSTEM, USER)).toEqual({ ok: true, text: ANSWER });
    expect(r.calls).toHaveLength(2);
    expect(r.calls[1].init.body).toBe(r.calls[0].init.body);
    expect(sleeps).toEqual([2_000]);
  });

  it.each([
    ['a long wait', '120', 5_000],
    ['a date', 'Wed, 11 Nov 2026 07:28:00 GMT', 1_000],
    ['a negative wait', '-3', 1_000],
    ['an empty header', '', 1_000],
    ['no wait at all', '0', 0],
  ])('waits no longer than five seconds, and a second when it cannot tell: %s', async (_what, header, ms) => {
    const r = recorder(inTurn(refusal(429, 'Slow down.', { 'retry-after': header }), chatReply(ANSWER)));
    const { chat, sleeps } = client(r.fetch);
    await chat.chat(OPENAI, 'gpt-6-luna', KEY, SYSTEM, USER);
    expect(sleeps).toEqual([ms]);
  });

  it('gives up after the second 429', async () => {
    const r = recorder(() => refusal(429, 'Rate limit reached for requests.'));
    const { chat, sleeps } = client(r.fetch);
    expect(await chat.chat(OPENAI, 'gpt-6-luna', KEY, SYSTEM, USER)).toEqual({
      ok: false,
      error: 'OpenAI is turning requests away for now (HTTP 429): Rate limit reached for requests.',
    });
    expect(r.calls).toHaveLength(2);
    expect(sleeps).toEqual([1_000]);
  });

  it('tries once more after a 5xx', async () => {
    const r = recorder(inTurn(refusal(500, 'The server had an error.'), chatReply(ANSWER)));
    const { chat, sleeps } = client(r.fetch);
    expect(await chat.chat(OPENAI, 'gpt-6-luna', KEY, SYSTEM, USER)).toEqual({ ok: true, text: ANSWER });
    expect(r.calls).toHaveLength(2);
    expect(sleeps).toEqual([1_000]);
  });

  it('gives up after the second 5xx, and keeps a page of HTML to itself', async () => {
    const r = recorder(() => jsonResponse('<html><body><h1>503 Service Unavailable</h1></body></html>', 503));
    const { chat } = client(r.fetch);
    expect(await chat.chat(OPENAI, 'gpt-6-luna', KEY, SYSTEM, USER)).toEqual({
      ok: false,
      error: 'OpenAI had a problem on its side (HTTP 503).',
    });
    expect(r.calls).toHaveLength(2);
  });

  it.each([
    [400, 'The model `nope` does not exist.'],
    [403, 'This key may not use that model.'],
    [404, 'Not found.'],
  ])('does not try again after a %i', async (status, message) => {
    const r = recorder(() => refusal(status, message));
    const { chat, sleeps } = client(r.fetch);
    expect(await chat.chat(OPENAI, 'nope', KEY, SYSTEM, USER)).toEqual({
      ok: false,
      error: `OpenAI refused the request (HTTP ${status}): ${message}`,
    });
    expect(r.calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it('says only that the key was not accepted after a 401', async () => {
    const r = recorder(() =>
      refusal(401, `Incorrect API key provided: ${KEY.slice(0, 8)}****${KEY.slice(-4)}. Find yours online.`),
    );
    const { chat } = client(r.fetch);
    expect(await chat.chat(OPENAI, 'gpt-6-luna', KEY, SYSTEM, USER)).toEqual({
      ok: false,
      error: 'OpenAI did not accept the key.',
    });
    expect(r.calls).toHaveLength(1);
  });

  it.each([
    ['google', 'API key not valid. Please pass a valid API key.'],
    ['google', 'API key expired. Please renew the API key.'],
    [
      'xai',
      `Incorrect API key provided: ${KEY.slice(0, 2)}***${KEY.slice(-2)}. Get an API key from the console.`,
    ],
    ['xai', `Invalid api_key ending ${KEY.slice(-4)}`],
  ] as const)('says the same after a 400 from %s that is about the API key', async (id, message) => {
    const r = recorder(() => refusal(400, message));
    const { chat, sleeps } = client(r.fetch);
    const p = provider(id);
    expect(await chat.chat(p, p.defaultModel, KEY, SYSTEM, USER)).toEqual({
      ok: false,
      error: `${p.name} did not accept the key.`,
    });
    // One call: no second shape is tried with a key the provider has already turned down.
    expect(r.calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it('still tries another shape after a 422, even one that mentions the key', async () => {
    // Only a 401, or a 400 that names the API key, is read as a bad key. A 422 is about the request.
    const r = recorder(
      inTurn(refusal(422, 'Your API key cannot set temperature on this model.'), chatReply('{"score": 1}')),
    );
    const reply = await client(r.fetch).chat.chat(OPENAI, 'gpt-6-luna', KEY, SYSTEM, USER);
    expect(reply).toEqual({ ok: true, text: '{"score": 1}' });
    expect(r.calls).toHaveLength(2);
    expect(r.calls[1].body.temperature).toBeUndefined();
  });

  it('takes the key out of an error that repeats it, whole or masked', async () => {
    const masked = `${KEY.slice(0, 8)}****${KEY.slice(-4)}`;
    const r = recorder(() => refusal(403, `Key ${KEY} (${masked}) may not use this model.`));
    const reply = await client(r.fetch).chat.chat(OPENAI, 'gpt-6-luna', KEY, SYSTEM, USER);
    expect(reply).toEqual({
      ok: false,
      error: 'OpenAI refused the request (HTTP 403): Key [key] [key] may not use this model.',
    });
  });

  it('takes the key out of an error that came with a 200', async () => {
    const r = recorder(() =>
      jsonResponse({ type: 'error', error: { type: 'api_error', message: `No such key: ${KEY}` } }),
    );
    const reply = await client(r.fetch).chat.chat(ANTHROPIC, 'claude-haiku-5-5', KEY, SYSTEM, USER);
    expect(reply).toEqual({ ok: false, error: 'Anthropic answered with an error: No such key: [key]' });
    expect(r.calls).toHaveLength(1);
  });

  it('does not try again after a 200 it cannot read', async () => {
    const r = recorder(() => jsonResponse('<html>Welcome to the gateway</html>'));
    const { chat, sleeps } = client(r.fetch);
    expect(await chat.chat(OPENAI, 'gpt-6-luna', KEY, SYSTEM, USER)).toEqual({
      ok: false,
      error: 'OpenAI sent a reply that could not be read.',
    });
    expect(r.calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });
});

describe('a provider that cannot be reached', () => {
  const dropped = (): never => {
    throw new TypeError('fetch failed', {
      cause: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }),
    });
  };

  it('tries once more after a dropped connection', async () => {
    const r = recorder((_call, n) => (n === 1 ? dropped() : chatReply(ANSWER)));
    const { chat, sleeps } = client(r.fetch);
    expect(await chat.chat(OPENAI, 'gpt-6-luna', KEY, SYSTEM, USER)).toEqual({ ok: true, text: ANSWER });
    expect(r.calls).toHaveLength(2);
    expect(sleeps).toEqual([1_000]);
  });

  it('gives up after the second, and says what the connection said', async () => {
    const r = recorder(dropped);
    const { chat } = client(r.fetch);
    expect(await chat.chat(OPENAI, 'gpt-6-luna', KEY, SYSTEM, USER)).toEqual({
      ok: false,
      error: 'Could not reach OpenAI (ECONNRESET).',
    });
    expect(r.calls).toHaveLength(2);
  });

  it.each([
    [
      new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND api.openai.com') }),
      'getaddrinfo ENOTFOUND api.openai.com',
    ],
    [new TypeError('fetch failed'), 'fetch failed'],
    [new TypeError(`cannot send ${KEY}`), 'cannot send [key]'],
    ['a string, not an error', 'no connection'],
  ])('describes %s', async (thrown, detail) => {
    const r = recorder(() => {
      throw thrown;
    });
    const reply = await client(r.fetch).chat.chat(OPENAI, 'gpt-6-luna', KEY, SYSTEM, USER);
    expect(reply).toEqual({ ok: false, error: `Could not reach OpenAI (${detail}).` });
  });

  it('does not wait twice for a provider that took too long', async () => {
    const r = recorder(() => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    });
    const { chat, sleeps } = client(r.fetch);
    expect(await chat.chat(OPENAI, 'gpt-6-luna', KEY, SYSTEM, USER)).toEqual({
      ok: false,
      error: 'OpenAI took longer than 20 seconds.',
    });
    expect(r.calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it('counts the body in the time allowed', async () => {
    const r = recorder(() => ({
      ...chatReply(ANSWER),
      text: async () => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      },
    }));
    const reply = await client(r.fetch).chat.chat(OPENAI, 'gpt-6-luna', KEY, SYSTEM, USER);
    expect(reply).toEqual({ ok: false, error: 'OpenAI took longer than 20 seconds.' });
    expect(r.calls).toHaveLength(1);
  });

  it('hangs up on a provider that never answers', async () => {
    let asked = 0;
    const never: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        asked += 1;
        init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
      });
    const reply = await client(never, 30).chat.chat(OPENAI, 'gpt-6-luna', KEY, SYSTEM, USER);
    expect(reply.ok).toBe(false);
    expect(reply.ok ? '' : reply.error).toMatch(/^OpenAI took longer than \d+ seconds\.$/);
    expect(asked).toBe(1);
  });
});

describe('a provider that is not on the list', () => {
  it.each([
    ['another host', { origin: 'https://evil.example' }],
    ['a host that only starts the same', { origin: 'https://api.openai.com.evil.example' }],
    ['plain http', { origin: 'http://api.openai.com' }],
    ['another path on the same host', { chatPath: '/v1/files' }],
    ['a path with a query', { chatPath: '/v1/chat/completions?key=1' }],
  ])('is never called: %s', async (_what, change) => {
    const r = recorder(() => chatReply(ANSWER));
    const { chat, sleeps } = client(r.fetch);
    const reply = await chat.chat({ ...OPENAI, ...change }, 'gpt-6-luna', KEY, SYSTEM, USER);
    expect(reply).toEqual({ ok: false, error: 'OpenAI is not a host this server may call.' });
    expect(r.calls).toHaveLength(0);
    expect(sleeps).toEqual([]);
  });
});
