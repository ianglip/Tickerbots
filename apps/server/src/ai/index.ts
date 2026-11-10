/**
 * The news desk's language-model readers: the provider table, the gateway that
 * reads items with them, and the routes that expose it. The key vault is not
 * exported: nothing outside this folder handles a stored key.
 */
export type { FetchLike, RequestInitLike, ResponseLike } from './adapters.ts';
export { assertAllowedAiRequest, ForbiddenAiRequestError } from './allowlist.ts';
export type { Reading } from './cache.ts';
export {
  type AiDeps,
  AiGateway,
  AiInputError,
  createAiGateway,
  DEFAULT_HOUSE_CAP,
  type KeySource,
  MAX_ID,
  MAX_INSTRUCTIONS,
  MAX_ITEMS,
  MAX_KEY,
  MAX_TEXT,
  type ProviderInfo,
  type ProvidersResponse,
  type ReadError,
  type ReadResponse,
  type ReadResult,
  type TestResponse,
} from './gateway.ts';
export { parseReading } from './parse.ts';
export { PROMPT_VERSION, systemPrompt, userMessage } from './prompt.ts';
export {
  PROVIDER_IDS,
  PROVIDERS,
  type Provider,
  type ProviderId,
  type ProviderKind,
  providerById,
} from './providers.ts';
export { mountAi } from './routes.ts';
