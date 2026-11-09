/**
 * Typed configuration from the environment. `.env` at the repo root is loaded
 * with Node's `process.loadEnvFile()` when it exists (variables already set in
 * the process environment win). Secrets are never printed: use `describeEnv()`.
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_ORIGIN, STREAM_ORIGIN, TRADING_ORIGIN } from './alpaca/allowlist.ts';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

export interface MarketDataEnv {
  keyId: string;
  secretKey: string;
  dataUrl: string;
  tradingUrl: string;
  streamUrl: string;
  testStreamUrl: string;
  /** Root of the local archive (default <repo>/data, override with TB_DATA_DIR). */
  dataDir: string;
  /** The .env file that was loaded, if any. */
  envFile: string | null;
}

export interface LoadEnvOptions {
  /** Path of the .env file (default <repo>/.env). */
  envFile?: string;
  /** Skip reading the .env file. */
  noFile?: boolean;
  /** Variables to read instead of process.env (tests). */
  vars?: Record<string, string | undefined>;
}

export function loadEnv(opts: LoadEnvOptions = {}): MarketDataEnv {
  const file = opts.envFile ?? join(REPO_ROOT, '.env');
  let envFile: string | null = null;
  if (!opts.noFile && !opts.vars && existsSync(file)) {
    process.loadEnvFile(file);
    envFile = file;
  }
  const v = opts.vars ?? process.env;
  const get = (name: string, fallback: string) => (v[name] ?? '').trim() || fallback;
  return {
    keyId: get('ALPACA_KEY_ID', ''),
    secretKey: get('ALPACA_SECRET_KEY', ''),
    dataUrl: get('ALPACA_DATA_URL', DATA_ORIGIN),
    tradingUrl: get('ALPACA_TRADING_URL', TRADING_ORIGIN),
    streamUrl: get('ALPACA_STREAM_URL', `${STREAM_ORIGIN}/v2/iex`),
    testStreamUrl: get('ALPACA_TEST_STREAM_URL', `${STREAM_ORIGIN}/v2/test`),
    dataDir: resolve(get('TB_DATA_DIR', join(REPO_ROOT, 'data'))),
    envFile,
  };
}

export function hasKeys(env: MarketDataEnv): boolean {
  return env.keyId !== '' && env.secretKey !== '';
}

export class MissingKeysError extends Error {
  override name = 'MissingKeysError';
}

export function requireKeys(env: MarketDataEnv): { keyId: string; secretKey: string } {
  if (!hasKeys(env)) {
    const where = env.envFile ? env.envFile : `${join(REPO_ROOT, '.env')} (not found; copy .env.example)`;
    throw new MissingKeysError(`ALPACA_KEY_ID and ALPACA_SECRET_KEY must be set in ${where}`);
  }
  return { keyId: env.keyId, secretKey: env.secretKey };
}

/** Printable summary with secrets reduced to set/missing. */
export function describeEnv(env: MarketDataEnv): Record<string, string> {
  return {
    ALPACA_KEY_ID: env.keyId ? 'set' : 'missing',
    ALPACA_SECRET_KEY: env.secretKey ? 'set' : 'missing',
    ALPACA_DATA_URL: env.dataUrl,
    ALPACA_TRADING_URL: env.tradingUrl,
    ALPACA_STREAM_URL: env.streamUrl,
    ALPACA_TEST_STREAM_URL: env.testStreamUrl,
    dataDir: env.dataDir,
    envFile: env.envFile ?? '(none)',
  };
}
