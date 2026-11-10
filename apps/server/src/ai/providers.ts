/**
 * SAFETY: the inference hosts the news desk may send a reading to, and nothing
 * else. Each row is one fixed origin with one chat path and one models path.
 * There is no custom base URL anywhere: not in a request body, not in the
 * environment. `assertAllowedAiRequest` (allowlist.ts) checks every request
 * against this table before any network I/O, so reaching a new host means
 * adding a row here.
 *
 * Model ids were checked in November 2026 against each provider's own model
 * list or documentation. `models` is the short list the client offers, cheap
 * and fast first. The house key (ours, from `.env`) only runs `houseModels`;
 * a player's own key may name any model the provider has.
 */

export type ProviderKind = 'openai' | 'anthropic';

/** The lowest reasoning efforts providers offer, cheapest first. */
export type Effort = 'none' | 'minimal' | 'low';

/**
 * The optional fields of a chat request. Providers and models differ on which
 * they take, so each provider starts from its own shape and the client backs
 * off a field when a model refuses it (chat.ts).
 */
export interface ChatShape {
  /** Reasoning effort to ask for; null sends none. */
  effort: Effort | null;
  /** Send `temperature: 0`. */
  temperature: boolean;
  /** What the host calls the cap on reply length (OpenAI-compatible hosts only). */
  tokensField: 'max_tokens' | 'max_completion_tokens';
}

export const PROVIDER_IDS = [
  'openai',
  'anthropic',
  'google',
  'xai',
  'mistral',
  'together',
  'deepseek',
  'openrouter',
] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export interface Provider {
  id: ProviderId;
  name: string;
  /** The wire format the host speaks: OpenAI-compatible chat completions, or Anthropic Messages. */
  kind: ProviderKind;
  origin: string;
  chatPath: string;
  modelsPath: string;
  /** The environment variable that holds the house key. */
  envKey: string;
  defaultModel: string;
  models: readonly string[];
  houseModels: readonly string[];
  shape: ChatShape;
}

function row(p: Provider): Provider {
  Object.freeze(p.models);
  Object.freeze(p.houseModels);
  Object.freeze(p.shape);
  return Object.freeze(p);
}

export const PROVIDERS: readonly Provider[] = Object.freeze([
  row({
    id: 'openai',
    name: 'OpenAI',
    kind: 'openai',
    origin: 'https://api.openai.com',
    chatPath: '/v1/chat/completions',
    modelsPath: '/v1/models',
    envKey: 'OPENAI_API_KEY',
    defaultModel: 'gpt-6-luna',
    models: ['gpt-6-luna', 'gpt-5.6-luna', 'gpt-5.4-nano', 'gpt-5.4-mini', 'gpt-6.1-terra', 'gpt-6.1-sol'],
    houseModels: ['gpt-6-luna', 'gpt-5.6-luna', 'gpt-5.4-nano', 'gpt-5.4-mini'],
    shape: { effort: 'none', temperature: true, tokensField: 'max_completion_tokens' },
  }),
  row({
    id: 'anthropic',
    name: 'Anthropic',
    kind: 'anthropic',
    origin: 'https://api.anthropic.com',
    chatPath: '/v1/messages',
    modelsPath: '/v1/models',
    envKey: 'ANTHROPIC_API_KEY',
    defaultModel: 'claude-haiku-5-5',
    models: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'],
    houseModels: ['claude-haiku-5-5'],
    // The current Messages API refuses any temperature, so none is sent.
    shape: { effort: 'low', temperature: false, tokensField: 'max_tokens' },
  }),
  row({
    id: 'google',
    name: 'Google',
    kind: 'openai',
    origin: 'https://generativelanguage.googleapis.com',
    chatPath: '/v1beta/openai/chat/completions',
    modelsPath: '/v1beta/openai/models',
    envKey: 'GOOGLE_AI_API_KEY',
    defaultModel: 'gemini-3.5-flash-lite',
    models: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.6-flash', 'gemini-4-argon'],
    houseModels: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
    // Google asks callers to leave the temperature of these models alone.
    shape: { effort: 'minimal', temperature: false, tokensField: 'max_tokens' },
  }),
  row({
    id: 'xai',
    name: 'xAI',
    kind: 'openai',
    origin: 'https://api.x.ai',
    chatPath: '/v1/chat/completions',
    modelsPath: '/v1/models',
    envKey: 'XAI_API_KEY',
    defaultModel: 'grok-4.20-0309-non-reasoning',
    models: ['grok-4.20-0309-non-reasoning', 'grok-4.3', 'grok-4.7'],
    houseModels: ['grok-4.20-0309-non-reasoning'],
    shape: { effort: null, temperature: true, tokensField: 'max_completion_tokens' },
  }),
  row({
    id: 'mistral',
    name: 'Mistral',
    kind: 'openai',
    origin: 'https://api.mistral.ai',
    chatPath: '/v1/chat/completions',
    modelsPath: '/v1/models',
    envKey: 'MISTRAL_API_KEY',
    defaultModel: 'mistral-small-latest',
    models: ['mistral-small-latest', 'ministral-8b-latest', 'mistral-medium-latest', 'mistral-large-latest'],
    houseModels: ['mistral-small-latest', 'ministral-8b-latest'],
    shape: { effort: null, temperature: true, tokensField: 'max_tokens' },
  }),
  row({
    id: 'together',
    name: 'Together AI',
    kind: 'openai',
    origin: 'https://api.together.ai',
    chatPath: '/v1/chat/completions',
    modelsPath: '/v1/models',
    envKey: 'TOGETHER_API_KEY',
    defaultModel: 'Qwen/Qwen3.8-Flash',
    models: [
      'Qwen/Qwen3.8-Flash',
      'openai/gpt-oss-120b',
      'zai-org/GLM-5.3-Flash',
      'deepseek-ai/DeepSeek-V4.1-Flash',
      'Qwen/Qwen3.7-Plus',
    ],
    houseModels: ['Qwen/Qwen3.8-Flash', 'openai/gpt-oss-120b', 'zai-org/GLM-5.3-Flash'],
    shape: { effort: 'low', temperature: true, tokensField: 'max_tokens' },
  }),
  row({
    id: 'deepseek',
    name: 'DeepSeek',
    kind: 'openai',
    origin: 'https://api.deepseek.com',
    chatPath: '/chat/completions',
    modelsPath: '/models',
    envKey: 'DEEPSEEK_API_KEY',
    defaultModel: 'deepseek-flash',
    models: ['deepseek-flash', 'deepseek-v4-pro'],
    houseModels: ['deepseek-flash'],
    shape: { effort: 'none', temperature: true, tokensField: 'max_tokens' },
  }),
  row({
    id: 'openrouter',
    name: 'OpenRouter',
    kind: 'openai',
    origin: 'https://openrouter.ai',
    chatPath: '/api/v1/chat/completions',
    modelsPath: '/api/v1/models',
    envKey: 'OPENROUTER_KEY',
    defaultModel: 'openai/gpt-6-luna',
    models: [
      'openai/gpt-6-luna',
      'anthropic/claude-haiku-5.5',
      'deepseek/deepseek-v4.1-flash',
      'qwen/qwen3.8-flash',
      'meta-llama/llama-4-scout',
      'anthropic/claude-sonnet-5.5',
      'openai/gpt-6.1-sol',
      'google/gemini-4-argon',
    ],
    houseModels: [
      'openai/gpt-6-luna',
      'anthropic/claude-haiku-5.5',
      'deepseek/deepseek-v4.1-flash',
      'qwen/qwen3.8-flash',
      'meta-llama/llama-4-scout',
    ],
    shape: { effort: 'none', temperature: true, tokensField: 'max_tokens' },
  }),
]);

const BY_ID: ReadonlyMap<string, Provider> = new Map(PROVIDERS.map((p) => [p.id, p]));

/** The table row for `id`, or undefined when it is not one of ours. */
export function providerById(id: unknown): Provider | undefined {
  return typeof id === 'string' ? BY_ID.get(id) : undefined;
}
