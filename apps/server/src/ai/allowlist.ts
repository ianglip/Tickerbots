/**
 * SAFETY: the only inference requests this server may make. Every request must
 * pass `assertAllowedAiRequest` before any network I/O:
 *
 *   POST  exactly a provider's chat path   (one reading)
 *   GET   exactly a provider's models path (list the models a key can use)
 *
 * on exactly that provider's origin, from the constant table in providers.ts.
 * Keys travel in headers, so a URL with credentials or a query string is
 * refused. Nothing under, beside or above those paths is reachable, and the
 * callers fetch with `redirect: 'error'`, so a host cannot send a key on to
 * another one.
 */
import { PROVIDERS } from './providers.ts';

export class ForbiddenAiRequestError extends Error {
  override name = 'ForbiddenAiRequestError';
}

/** Encoded separators/dots or doubled slashes could smuggle a different path past a proxy. */
const SUSPICIOUS_PATH = /%2f|%5c|%2e|\\|\/\/|\/\.\.?(?:\/|$)/i;

function parse(input: string | URL): URL {
  try {
    return new URL(String(input));
  } catch {
    throw new ForbiddenAiRequestError('refused: not an absolute URL');
  }
}

/**
 * Throws ForbiddenAiRequestError unless `method` and `input` are on the
 * inference allowlist. Returns the URL to fetch, built from the table's own
 * strings; callers must fetch `url.href`.
 */
export function assertAllowedAiRequest(method: string, input: string | URL): URL {
  if (method !== 'POST' && method !== 'GET')
    throw new ForbiddenAiRequestError(`refused: method ${method} (inference is POST chat, GET models)`);
  const url = parse(input);
  if (url.username !== '' || url.password !== '')
    throw new ForbiddenAiRequestError('refused: credentials in URL');
  const path = url.pathname;
  if (url.search !== '' || url.hash !== '' || url.href !== `${url.origin}${path}`)
    throw new ForbiddenAiRequestError('refused: query string or fragment (keys travel in headers only)');
  if (SUSPICIOUS_PATH.test(path)) throw new ForbiddenAiRequestError(`refused: suspicious path ${path}`);
  for (const p of PROVIDERS) {
    if (url.origin !== p.origin) continue;
    if (method === 'POST' && path === p.chatPath) return new URL(`${p.origin}${p.chatPath}`);
    if (method === 'GET' && path === p.modelsPath) return new URL(`${p.origin}${p.modelsPath}`);
  }
  throw new ForbiddenAiRequestError(
    `refused: ${method} ${url.origin}${path} is not on the inference allowlist`,
  );
}
