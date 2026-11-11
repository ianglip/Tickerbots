/**
 * The private alpha's Worker (wrangler.jsonc).
 *
 * The game itself is static files, which Cloudflare serves without running this code. This Worker
 * answers only /api/*: competitive play, at /api/ladder/*. Everything the service keeps (callsigns,
 * entered bots, ratings, matches) lives in one Durable Object's own SQLite database, so its requests
 * are handled one after another and no two can interleave. Nothing else of the game's server exists
 * here: no market data, no model keys.
 */
import { DurableObject } from 'cloudflare:workers';
import { handleLadder, prepare, type Sql } from '@tb/ladder/service';

interface Env {
  LADDER: DurableObjectNamespace<Ladder>;
}

export class Ladder extends DurableObject<Env> {
  private readonly sql: Sql;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const storage = ctx.storage.sql;
    this.sql = { all: (query, ...params) => storage.exec(query, ...params).toArray() as never[] };
    // The tables, and the house bots with the funds of the version just deployed.
    prepare(this.sql, Date.now());
  }

  override fetch(req: Request): Promise<Response> {
    return handleLadder(req, {
      sql: this.sql,
      now: () => Date.now(),
      ip: req.headers.get('cf-connecting-ip') ?? '',
    });
  }
}

export default {
  fetch(req: Request, env: Env): Response | Promise<Response> {
    const { pathname } = new URL(req.url);
    // One object holds the whole alpha's tables.
    if (pathname.startsWith('/api/ladder/')) return env.LADDER.get(env.LADDER.idFromName('alpha')).fetch(req);
    return new Response(JSON.stringify({ error: 'There is nothing here.' }), {
      status: 404,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    });
  },
} satisfies ExportedHandler<Env>;
