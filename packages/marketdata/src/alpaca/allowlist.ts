/**
 * SAFETY: the only places this codebase may talk to. Keys come from a paper
 * account and are used for market data only, so the HTTP client is GET-only and
 * every URL must pass `assertAllowedRequest` before any network I/O:
 *
 *   https://data.alpaca.markets      paths under /v2/stocks/   (market data)
 *   https://data.alpaca.markets      exactly /v1beta1/news     (news articles)
 *   https://paper-api.alpaca.markets exactly /v2/clock and /v2/calendar
 *
 * The news path is matched whole: nothing under it and no other /v1beta* path.
 * Nothing else -- in particular no brokerage endpoint -- is reachable. The
 * allowlist is a constant: environment variables can point the client at a
 * different base URL, but such requests are refused here.
 */

export const DATA_ORIGIN = 'https://data.alpaca.markets';
export const TRADING_ORIGIN = 'https://paper-api.alpaca.markets';
export const STREAM_ORIGIN = 'wss://stream.data.alpaca.markets';
export const DATA_PATH_PREFIX = '/v2/stocks/';
/** Data-host paths allowed only as written, with nothing after them. */
export const DATA_EXACT_PATHS: ReadonlySet<string> = new Set(['/v1beta1/news']);
export const TRADING_PATHS: ReadonlySet<string> = new Set(['/v2/clock', '/v2/calendar']);
export const STREAM_PATHS: ReadonlySet<string> = new Set([
  '/v2/iex',
  '/v2/test',
  '/v2/sip',
  '/v2/delayed_sip',
]);

export class ForbiddenRequestError extends Error {
  override name = 'ForbiddenRequestError';
}

/** Encoded separators/dots or doubled slashes could smuggle a different path past a proxy. */
const SUSPICIOUS_PATH = /%2f|%5c|%2e|\\|\/\/|\/\.\.?(?:\/|$)/i;

function parse(input: string | URL): URL {
  try {
    return new URL(String(input));
  } catch {
    throw new ForbiddenRequestError('refused: not an absolute URL');
  }
}

/**
 * Throws ForbiddenRequestError unless `method` is GET and `input` is on the REST
 * allowlist. Returns the parsed (normalized) URL; callers must fetch `url.href`.
 */
export function assertAllowedRequest(method: string, input: string | URL): URL {
  if (method !== 'GET')
    throw new ForbiddenRequestError(`refused: method ${method} (market data is GET-only)`);
  const url = parse(input);
  if (url.username !== '' || url.password !== '')
    throw new ForbiddenRequestError('refused: credentials in URL');
  const path = url.pathname;
  if (SUSPICIOUS_PATH.test(path)) throw new ForbiddenRequestError(`refused: suspicious path ${path}`);
  if (
    url.origin === DATA_ORIGIN &&
    path.startsWith(DATA_PATH_PREFIX) &&
    path.length > DATA_PATH_PREFIX.length
  ) {
    return url;
  }
  if (url.origin === DATA_ORIGIN && DATA_EXACT_PATHS.has(path)) return url;
  if (url.origin === TRADING_ORIGIN && TRADING_PATHS.has(path)) return url;
  throw new ForbiddenRequestError(`refused: ${url.origin}${path} is not on the market-data allowlist`);
}

/** Throws unless `input` is an Alpaca market-data stream URL. */
export function assertAllowedStreamUrl(input: string | URL): URL {
  const url = parse(input);
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    throw new ForbiddenRequestError('refused: stream URL must be a bare origin + path');
  }
  if (url.origin === STREAM_ORIGIN && STREAM_PATHS.has(url.pathname)) return url;
  throw new ForbiddenRequestError(`refused: ${url.origin}${url.pathname} is not an allowed stream`);
}
