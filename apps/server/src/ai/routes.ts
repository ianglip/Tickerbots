/**
 * The HTTP face of the news desk's readers.
 *
 *   GET    /api/ai/providers       providers, models, which keys this server holds
 *   POST   /api/ai/keys            store the player's own key for a provider
 *   DELETE /api/ai/keys/:provider  forget it
 *   POST   /api/ai/test            one tiny reading, to show a key and a model work
 *   POST   /api/desk/read          read news items: a score and a confidence each
 *
 * SAFETY: these routes spend money and hold keys, so they only answer a page
 * served from this machine. The server listens on 127.0.0.1, but any website
 * open in the player's browser can still send a request there, so a request
 * from another site, or one that reached us under another host name, is
 * refused. No route returns a key.
 */
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { type AiDeps, type AiGateway, AiInputError, createAiGateway } from './gateway.ts';
import { VaultError } from './vault.ts';

const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);
/** 64 items of 4,000 characters, with room for JSON escapes. */
const DESK_BODY_BYTES = 2 * 1024 * 1024;
const SMALL_BODY_BYTES = 16 * 1024;

function isLocal(url: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

export const localOnly: MiddlewareHandler = async (c, next) => {
  const origin = c.req.header('origin');
  if (
    !isLocal(c.req.url) ||
    c.req.header('sec-fetch-site') === 'cross-site' ||
    (origin !== undefined && !isLocal(origin))
  )
    return c.json({ error: 'This route only answers pages served from this machine.' }, 403);
  // A JSON body cannot be sent from another site without the browser asking first.
  if (c.req.method === 'POST' && !/^application\/json\b/i.test(c.req.header('content-type') ?? ''))
    return c.json({ error: 'Send JSON.' }, 415);
  await next();
  c.header('cache-control', 'no-store');
};

function limit(maxSize: number): MiddlewareHandler {
  return bodyLimit({ maxSize, onError: (c) => c.json({ error: 'That request is too large.' }, 413) });
}

/** The body as JSON, or undefined when it is not JSON (the gateway then says what to send). */
function body(c: Context): Promise<unknown> {
  return c.req.json().catch(() => undefined);
}

function failure(err: unknown): { error: string; status: 400 | 500 } {
  if (err instanceof AiInputError) return { error: err.message, status: 400 };
  if (err instanceof VaultError) return { error: err.message, status: 500 };
  // The class of the error and nothing more: its message could carry part of a request.
  console.error(`[ai] ${err instanceof Error ? err.name : 'error'}`);
  return { error: 'Something went wrong on the server.', status: 500 };
}

/** Adds the reader routes to `app` and returns the gateway behind them. */
export function mountAi(app: Hono, deps: AiDeps): AiGateway {
  const ai = createAiGateway(deps);
  const small = limit(SMALL_BODY_BYTES);

  app.use('/api/ai/*', localOnly);
  app.use('/api/desk/read', localOnly);

  app.get('/api/ai/providers', (c) => {
    try {
      return c.json(ai.providers());
    } catch (err) {
      const f = failure(err);
      return c.json({ error: f.error }, f.status);
    }
  });

  app.post('/api/ai/keys', small, async (c) => {
    try {
      return c.json(ai.setKey(await body(c)));
    } catch (err) {
      const f = failure(err);
      return c.json({ error: f.error }, f.status);
    }
  });

  app.delete('/api/ai/keys/:provider', (c) => {
    try {
      return c.json(ai.deleteKey(c.req.param('provider')));
    } catch (err) {
      const f = failure(err);
      return c.json({ error: f.error }, f.status);
    }
  });

  app.post('/api/ai/test', small, async (c) => {
    try {
      return c.json(await ai.test(await body(c)));
    } catch (err) {
      const f = failure(err);
      return c.json({ ok: false, error: f.error }, f.status);
    }
  });

  app.post('/api/desk/read', limit(DESK_BODY_BYTES), async (c) => {
    try {
      return c.json(await ai.read(await body(c)));
    } catch (err) {
      const f = failure(err);
      return c.json({ error: f.error }, f.status);
    }
  });

  return ai;
}
