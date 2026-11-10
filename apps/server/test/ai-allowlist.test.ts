import { describe, expect, it } from 'vitest';
import { assertAllowedAiRequest, ForbiddenAiRequestError } from '../src/ai/allowlist.ts';
import { PROVIDER_IDS, PROVIDERS, providerById } from '../src/ai/providers.ts';

const CHAT = 'https://api.openai.com/v1/chat/completions';
const MODELS = 'https://api.openai.com/v1/models';

// Every one of these must be refused before any network I/O, whatever the method.
const REFUSED = [
  // Not the host, or not quite the host.
  'http://api.openai.com/v1/chat/completions',
  'https://evil.example/v1/chat/completions',
  'https://api.openai.com.evil.example/v1/chat/completions',
  'https://evil-api.openai.com/v1/chat/completions',
  'https://openai.com/v1/chat/completions',
  'https://api.openai.com./v1/chat/completions',
  'https://api.openai.com:8443/v1/chat/completions',
  'https://api.openai.com:80/v1/chat/completions',
  // A Cyrillic i in place of the Latin one.
  'https://api.opena\u0456.com/v1/chat/completions',
  'https://127.0.0.1/v1/chat/completions',
  'https://localhost/v1/chat/completions',
  // A key or a name in the URL.
  'https://user:pw@api.openai.com/v1/chat/completions',
  'https://test-key@api.openai.com/v1/chat/completions',
  'https://api.openai.com@evil.example/v1/chat/completions',
  'https://api.openai.com/v1/chat/completions?key=test-key',
  'https://api.openai.com/v1/chat/completions?',
  'https://api.openai.com/v1/chat/completions#x',
  'https://api.openai.com/v1/chat/completions#',
  'https://api.openai.com/v1/models?limit=1000',
  // The chat and models endpoints are exact paths: nothing under, beside or above them.
  'https://api.openai.com/v1/chat/completions/',
  'https://api.openai.com/v1/chat/completions/x',
  'https://api.openai.com/v1/chat/completionsx',
  'https://api.openai.com/v1/chat',
  'https://api.openai.com/v1/',
  'https://api.openai.com/',
  'https://api.openai.com',
  'https://api.openai.com/v1/Chat/Completions',
  'https://api.openai.com/V1/models',
  'https://api.openai.com/v1/models/',
  'https://api.openai.com/v1/models/gpt-6-luna',
  'https://api.openai.com/v1//chat/completions',
  'https://api.openai.com//v1/chat/completions',
  'https://api.openai.com/v1/chat/completions/../../files',
  'https://api.openai.com/v1/chat/completions%2F..%2F..%2Ffiles',
  'https://api.openai.com/v1/chat/completions%2e',
  'https://api.openai.com/v1/chat%2Fcompletions',
  'https://api.openai.com/v1/chat%5Ccompletions',
  'https://api.openai.com/v1/chat/completions;x=1',
  // Everything else those hosts offer.
  'https://api.openai.com/v1/responses',
  'https://api.openai.com/v1/files',
  'https://api.openai.com/v1/embeddings',
  'https://api.openai.com/v1/fine_tuning/jobs',
  'https://api.openai.com/v1/organization/admin_api_keys',
  'https://api.anthropic.com/v1/files',
  'https://api.anthropic.com/v1/complete',
  'https://api.anthropic.com/v1/messages/batches',
  'https://api.anthropic.com/v1/messages/count_tokens',
  'https://api.anthropic.com/v1/organizations/api_keys',
  'https://openrouter.ai/api/v1/keys',
  'https://openrouter.ai/api/v1/credits',
  'https://generativelanguage.googleapis.com/v1beta/models',
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
  'https://generativelanguage.googleapis.com/upload/v1beta/files',
  // One provider's path on another provider's host.
  'https://api.anthropic.com/v1/chat/completions',
  'https://api.openai.com/v1/messages',
  'https://api.deepseek.com/v1/chat/completions',
  'https://openrouter.ai/v1/chat/completions',
  'https://generativelanguage.googleapis.com/v1/chat/completions',
  'https://api.together.xyz/v1/chat/completions',
  // Not an absolute https URL at all.
  'api.openai.com/v1/chat/completions',
  '//api.openai.com/v1/chat/completions',
  '/v1/chat/completions',
  '',
  'wss://api.openai.com/v1/chat/completions',
  'ftp://api.openai.com/v1/chat/completions',
  'file:///v1/chat/completions',
  'javascript:alert(1)',
];

describe('inference allowlist', () => {
  it('has one row per provider id, each a bare https origin with fixed paths', () => {
    expect(PROVIDERS.map((p) => p.id)).toEqual([...PROVIDER_IDS]);
    expect(new Set(PROVIDERS.map((p) => p.origin)).size).toBe(PROVIDERS.length);
    for (const p of PROVIDERS) {
      const url = new URL(p.origin);
      expect(url.protocol).toBe('https:');
      expect(url.origin).toBe(p.origin);
      expect(url.port).toBe('');
      for (const path of [p.chatPath, p.modelsPath]) {
        expect(path).toMatch(/^\/[a-z0-9/_.-]+$/);
        expect(path.endsWith('/')).toBe(false);
      }
      expect(p.chatPath).not.toBe(p.modelsPath);
      expect(p.envKey).toMatch(/^[A-Z][A-Z0-9_]+$/);
      expect(p.models).toContain(p.defaultModel);
      expect(p.houseModels).toContain(p.defaultModel);
      for (const model of p.houseModels) expect(p.models).toContain(model);
      expect(providerById(p.id)).toBe(p);
    }
  });

  it('cannot be edited at run time', () => {
    const openai = providerById('openai')!;
    expect(Object.isFrozen(PROVIDERS)).toBe(true);
    expect(Object.isFrozen(openai)).toBe(true);
    expect(() => {
      (openai as { origin: string }).origin = 'https://evil.example';
    }).toThrow(TypeError);
    expect(() => (openai.models as string[]).push('x')).toThrow(TypeError);
    expect(openai.origin).toBe('https://api.openai.com');
  });

  it('knows no provider but its own', () => {
    for (const id of ['', 'OpenAI', 'openai ', 'mock', 'custom', '__proto__', 'constructor', 'toString']) {
      expect(providerById(id)).toBeUndefined();
    }
    for (const id of [undefined, null, 0, {}, ['openai']]) expect(providerById(id)).toBeUndefined();
  });

  it('allows POST to the chat path and GET to the models path of every provider', () => {
    for (const p of PROVIDERS) {
      const chat = assertAllowedAiRequest('POST', `${p.origin}${p.chatPath}`);
      expect(chat.href).toBe(`${p.origin}${p.chatPath}`);
      const models = assertAllowedAiRequest('GET', new URL(`${p.origin}${p.modelsPath}`));
      expect(models.href).toBe(`${p.origin}${p.modelsPath}`);
    }
  });

  it('answers with the URL as the table writes it', () => {
    expect(assertAllowedAiRequest('POST', 'HTTPS://API.OPENAI.COM:443/v1/chat/completions').href).toBe(CHAT);
    expect(assertAllowedAiRequest('GET', 'https://API.openai.com/v1/models').href).toBe(MODELS);
  });

  it.each(REFUSED)('refuses %s', (url) => {
    expect(() => assertAllowedAiRequest('POST', url)).toThrow(ForbiddenAiRequestError);
    expect(() => assertAllowedAiRequest('GET', url)).toThrow(ForbiddenAiRequestError);
  });

  it('refuses the wrong method for a path', () => {
    for (const p of PROVIDERS) {
      expect(() => assertAllowedAiRequest('GET', `${p.origin}${p.chatPath}`)).toThrow(
        ForbiddenAiRequestError,
      );
      expect(() => assertAllowedAiRequest('POST', `${p.origin}${p.modelsPath}`)).toThrow(
        ForbiddenAiRequestError,
      );
    }
  });

  it.each(['DELETE', 'PUT', 'PATCH', 'HEAD', 'OPTIONS', 'post', 'get', '', 'POST ', 'GET,POST'])(
    'refuses method %j on both paths',
    (method) => {
      expect(() => assertAllowedAiRequest(method, CHAT)).toThrow(ForbiddenAiRequestError);
      expect(() => assertAllowedAiRequest(method, MODELS)).toThrow(ForbiddenAiRequestError);
    },
  );

  it('says why without repeating a query string or credentials', () => {
    const refusal = (url: string): string => {
      try {
        assertAllowedAiRequest('POST', url);
      } catch (err) {
        return (err as Error).message;
      }
      return '';
    };
    expect(refusal('https://api.openai.com/v1/chat/completions?key=test-key-123')).not.toContain('test-key');
    expect(refusal('https://test-key-123@api.openai.com/v1/chat/completions')).not.toContain('test-key');
    expect(refusal('https://api.openai.com/v1/files')).toBe(
      'refused: POST https://api.openai.com/v1/files is not on the inference allowlist',
    );
  });
});
