/**
 * The client side of the news desk's language-model readers. Everything here talks to the game's own
 * server on this machine (apps/server/src/ai/routes.ts); the server holds the keys and calls the
 * providers. A key leaves this page once, in `saveKey`, and never comes back: the server answers with
 * its last four characters.
 */
import type { LlmChoice, Reading } from '@tb/desk';
import { HOSTED, NO_MODELS } from '../hosted.ts';

export interface ProviderInfo {
  id: string;
  name: string;
  /** The short list to offer. A player's own key may name any other model the provider has. */
  models: string[];
  /** The models the house key runs. */
  houseModels: string[];
  defaultModel: string;
  /** Whether the server has a house key for the provider. */
  house: boolean;
  own: { set: boolean; last4?: string };
}

export interface ProvidersResponse {
  providers: ProviderInfo[];
  /** House readings allowed per day, and how many are spent. */
  house: { cap: number; used: number };
}

export type TestResponse = { ok: true; ms: number; model: string } | { ok: false; error: string };

export interface ReadResult extends Reading {
  id: string;
  /** True when the server had the reading on disk and called no provider. */
  cached: boolean;
}

export interface ReadResponse {
  results: ReadResult[];
  errors: { id: string; error: string }[];
}

/** The most items one `readItems` call may carry (the server's MAX_ITEMS). */
export const MAX_ITEMS = 64;

/** A failed call, with a sentence that is safe to show the player. */
export class AiError extends Error {
  override name = 'AiError';
}

const OFFLINE =
  'The game server is not running, so language models are out of reach. Start it with "npm run server".';
/** A server started before language models were added answers their routes with "not found". */
const OUTDATED =
  'The game server is running an older version that has no language models. Restart it to use them.';

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  // The hosted build has no game server to ask.
  if (HOSTED) throw new AiError(NO_MODELS);
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new AiError(OFFLINE);
  }
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    // Vite answers for a server that is down with an empty 500 or its own HTML.
    if (res.status === 404) throw new AiError(OUTDATED);
    throw new AiError(res.ok ? 'The server sent an answer this page cannot read.' : OFFLINE);
  }
  if (!res.ok) {
    if (res.status === 404) throw new AiError(OUTDATED);
    const said = (data as { error?: unknown } | null)?.error;
    throw new AiError(typeof said === 'string' && said !== '' ? said : 'The server refused that request.');
  }
  return data as T;
}

function post(body: unknown): RequestInit {
  return { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

/** Every provider, the models to offer for it, and which keys the server holds. Never a key. */
export function listProviders(): Promise<ProvidersResponse> {
  return call<ProvidersResponse>('/api/ai/providers');
}

/** Hand the server the player's own key for a provider. Resolves to its last four characters. */
export async function saveKey(provider: string, key: string): Promise<string> {
  const out = await call<{ last4: string }>('/api/ai/keys', post({ provider, key: key.trim() }));
  return out.last4;
}

export async function deleteKey(provider: string): Promise<void> {
  await call<{ ok: true }>(`/api/ai/keys/${encodeURIComponent(provider)}`, { method: 'DELETE' });
}

/** One tiny reading, to show that a provider, a key and a model work together. */
export async function testModel(
  provider: string,
  source: 'house' | 'own',
  model?: string,
): Promise<TestResponse> {
  try {
    return await call<TestResponse>('/api/ai/test', post({ provider, source, model }));
  } catch (err) {
    return { ok: false, error: err instanceof AiError ? err.message : 'The test did not finish.' };
  }
}

/** Have a language model read up to MAX_ITEMS items: a score and a confidence for each it could read. */
export function readItems(
  llm: LlmChoice,
  items: readonly { id: string; text: string }[],
): Promise<ReadResponse> {
  return call<ReadResponse>(
    '/api/desk/read',
    post({
      provider: llm.provider,
      source: llm.key,
      model: llm.model || undefined,
      instructions: llm.instructions || undefined,
      items,
    }),
  );
}
