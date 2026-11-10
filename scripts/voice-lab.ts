/**
 * The voice lab: a temporary, dev-only way to audition the narrator. It is a Vite
 * plugin, so it exists only under `npm run dev`; a build never has it.
 *
 *   GET  /voice-lab/voices        Inworld's stock voices (workspace voices are left out)
 *   GET  /voice-lab/take?id&take  one line performed one way, as MP3
 *   POST /voice-lab/save          write a take and studio mix to voice.json
 *
 * The browser asks for a take by its settings; the dev server makes the request
 * with the key, keeps the result in data/voice-lab/, and sends back only audio.
 * The key never leaves this process. `npm run voice` later commits the kept
 * takes as they were heard.
 *
 * Only same-origin requests are served, so another site open in the browser
 * cannot spend credits through it.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import type { Studio, Take } from '../apps/web/src/voice/lines.ts';
import {
  inworldKey,
  keepTake,
  keptTake,
  REPO_ROOT,
  type Recording,
  synthesize,
  writeSafely,
} from './inworld.ts';

/**
 * The narrator's lines, as the dev server loads them. They are not imported here: this file is part
 * of the Vite config, and whatever the config imports restarts the dev server when it changes. The
 * lines take in every step of every lesson, so that would be every edit to a lesson.
 */
type Lines = typeof import('../apps/web/src/voice/lines.ts');
const LINES_MODULE = '/src/voice/lines.ts';

const SETTINGS = join(REPO_ROOT, 'apps/web/src/voice/voice.json');
/** Inworld allows 10 requests at once per account; the lab keeps well under that. */
const AT_ONCE = 3;
const DELIVERIES = new Set(['STABLE', 'BALANCED', 'CREATIVE']);

function readTake(raw: unknown): Take | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const t = raw as Record<string, unknown>;
  const ok =
    typeof t.voice === 'string' &&
    /^[A-Za-z]{2,32}$/.test(t.voice) &&
    typeof t.rate === 'number' &&
    t.rate >= 0.5 &&
    t.rate <= 1.5 &&
    typeof t.delivery === 'string' &&
    DELIVERIES.has(t.delivery) &&
    typeof t.direction === 'string' &&
    t.direction.length <= 500 &&
    typeof t.reasoning === 'boolean';
  if (!ok) return null;
  return {
    voice: t.voice as string,
    rate: Math.round((t.rate as number) * 100) / 100,
    delivery: t.delivery as Take['delivery'],
    direction: t.direction as string,
    reasoning: t.reasoning as boolean,
  };
}

function readStudio(raw: unknown): Studio | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const s = raw as Record<string, unknown>;
  const num = (v: unknown, lo: number, hi: number) => typeof v === 'number' && v >= lo && v <= hi;
  if (!num(s.warmth, -6, 9) || !num(s.room, 0, 1) || !num(s.gap, 0, 1500)) return null;
  return { warmth: s.warmth as number, room: s.room as number, gap: s.gap as number };
}

function send(
  res: ServerResponse,
  status: number,
  body: string | Uint8Array,
  type: string,
  extra = {},
): void {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...extra });
  res.end(body);
}

async function body(req: IncomingMessage): Promise<unknown> {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 8192) throw new Error('too big');
  }
  return JSON.parse(text);
}

export function voiceLab(): Plugin {
  const pending = new Map<string, Promise<Recording>>();
  const waiting: (() => void)[] = [];
  let running = 0;
  let voices: Promise<string> | null = null;

  /** One request to Inworld per take, however many times it is asked for, and a few at a time. */
  const take = (hash: string, request: object): Promise<Recording> => {
    const kept = keptTake(hash);
    if (kept) return Promise.resolve(kept);
    let p = pending.get(hash);
    if (!p) {
      p = (async () => {
        if (running >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
        running++;
        try {
          const key = inworldKey();
          if (!key) throw new Error('INWORLD_API_KEY is not set in .env');
          const rec = await synthesize(key, request);
          keepTake(hash, rec);
          return rec;
        } finally {
          running--;
          waiting.shift()?.();
          pending.delete(hash);
        }
      })();
      pending.set(hash, p);
    }
    return p;
  };

  const listVoices = async (): Promise<string> => {
    const key = inworldKey();
    if (!key) throw new Error('INWORLD_API_KEY is not set in .env');
    const res = await fetch('https://api.inworld.ai/tts/v1/voices?filter=language=en', {
      headers: { Authorization: `Basic ${key}` },
    });
    if (!res.ok) throw new Error(`Inworld answered ${res.status}`);
    const all = ((await res.json()) as { voices?: { voiceId: string; description?: string }[] }).voices ?? [];
    return JSON.stringify(
      all
        // Workspace voices carry the workspace's name; the narrator uses stock voices only.
        .filter((v) => /^[A-Za-z]+$/.test(v.voiceId))
        .map((v) => ({ id: v.voiceId, about: v.description ?? '' }))
        .sort((a, b) => (a.id < b.id ? -1 : 1)),
    );
  };

  return {
    name: 'tickerbots-voice-lab',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/voice-lab', (req, res) => {
        const site = req.headers['sec-fetch-site'];
        if (site !== undefined && site !== 'same-origin' && site !== 'none') {
          send(res, 403, 'The voice lab only answers the game itself.', 'text/plain');
          return;
        }
        const url = new URL(req.url ?? '/', 'http://lab');
        void (async () => {
          try {
            if (req.method === 'GET' && url.pathname === '/voices') {
              voices ??= listVoices().catch((e: unknown) => {
                voices = null;
                throw e;
              });
              send(res, 200, await voices, 'application/json');
            } else if (req.method === 'GET' && url.pathname === '/take') {
              const id = url.searchParams.get('id') ?? '';
              const t = readTake(JSON.parse(url.searchParams.get('take') ?? 'null'));
              const lines = (await server.ssrLoadModule(LINES_MODULE)) as Lines;
              if (!(id in lines.LINES) || !t) {
                send(res, 400, 'Unknown line or a take the lab cannot ask for.', 'text/plain');
                return;
              }
              const rec = await take(lines.takeHash(id, t), lines.takeRequest(id, t));
              send(res, 200, rec.audio, 'audio/mpeg', {
                'X-Take-Secs': String(rec.secs),
                ...(rec.instruction ? { 'X-Take-Reading': encodeURIComponent(rec.instruction) } : {}),
              });
            } else if (req.method === 'POST' && url.pathname === '/save') {
              const raw = (await body(req)) as { take?: unknown; studio?: unknown };
              const t = readTake(raw.take);
              const s = readStudio(raw.studio);
              if (!t || !s) {
                send(res, 400, 'Those settings are out of range.', 'text/plain');
                return;
              }
              writeSafely(SETTINGS, `${JSON.stringify({ take: t, studio: s }, null, 2)}\n`);
              send(res, 200, '{"saved":true}', 'application/json');
            } else {
              send(res, 404, 'No such voice lab call.', 'text/plain');
            }
          } catch (e) {
            send(res, 502, e instanceof Error ? e.message : String(e), 'text/plain');
          }
        })();
      });
    },
  };
}
