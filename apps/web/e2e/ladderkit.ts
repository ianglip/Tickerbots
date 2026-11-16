/**
 * The competitive service for the browser tests: the real one (packages/ladder/src/service.ts), on a
 * database in memory that lasts as long as the browser context. So what a test sees after a match is
 * what the alpha's Worker would answer: a fund is checked, an arena starts with its house bots, and a
 * match is played and rated by the service.
 *
 * Register it after lessonkit's mockServer, which refuses every /api call it does not answer: the
 * route registered last wins.
 *
 * Two browser contexts given the same service (`ladderService`) are two players of one service, each
 * with a session of their own.
 */
import { DatabaseSync } from 'node:sqlite';
import type { BrowserContext } from '@playwright/test';
import { handleLadder, prepare, type Sql } from '@tb/ladder/service';

/** A service: what answers a request to /api/ladder. */
export type LadderService = (req: Request) => Promise<Response>;

/** A service of its own, on a new database in memory. */
export function ladderService(): LadderService {
  const db = new DatabaseSync(':memory:');
  const sql: Sql = { all: (query, ...params) => db.prepare(query).all(...params) as never[] };
  // The service makes a player wait two seconds between matches. A test does not wait: its service's
  // clock steps on with every request instead.
  let now = Date.now();
  prepare(sql, now);
  return (req) =>
    handleLadder(req, {
      sql,
      now: () => {
        now += 3_000;
        return now;
      },
      ip: '127.0.0.1',
    });
}

export async function mockLadder(context: BrowserContext, serve = ladderService()): Promise<void> {
  // ── The browser's side: its cookies go in with the request, and the answer's are kept ──
  await context.route('**/api/ladder/**', async (route) => {
    const sent = route.request();
    const url = sent.url();
    const jar = await context.cookies(url);
    const res = await serve(
      new Request(url, {
        method: sent.method(),
        headers: {
          'content-type': 'application/json',
          cookie: jar.map((c) => `${c.name}=${c.value}`).join('; '),
        },
        body: sent.method() === 'GET' ? undefined : (sent.postData() ?? ''),
      }),
    );
    for (const line of res.headers.getSetCookie()) {
      const [pair = '', ...attrs] = line.split(';').map((part) => part.trim());
      const cut = pair.indexOf('=');
      const name = pair.slice(0, cut);
      const value = pair.slice(cut + 1);
      const attr = (key: string) =>
        attrs.find((a) => a.toLowerCase().startsWith(`${key}=`))?.slice(key.length + 1);
      if (value === '' || attr('max-age') === '0') await context.clearCookies({ name });
      else
        await context.addCookies([
          {
            name,
            value,
            domain: new URL(url).hostname,
            path: attr('path') ?? '/',
            httpOnly: attrs.some((a) => a.toLowerCase() === 'httponly'),
            sameSite: 'Lax',
          },
        ]);
    }
    await route.fulfill({ status: res.status, contentType: 'application/json', body: await res.text() });
  });
}
