/**
 * Records the narrator's lines:  npm run voice  [-- --force | --check]
 *
 * Reads the lines in apps/web/src/voice/lines.ts, asks Inworld's text-to-speech
 * for every line whose words, lead-in, voice or direction changed since its last
 * recording, and writes the clips to apps/web/public/voice/ plus the manifest
 * the game reads (apps/web/src/voice/manifest.json). Clips nothing points at any
 * more are deleted. The clips are plain static files: the game never calls
 * Inworld, and no key ever reaches the browser.
 *
 * Needs INWORLD_API_KEY in the environment or in .env at the repo root: the
 * Basic credential from the Inworld Portal, exactly as it is shown there. The key
 * is sent only to api.inworld.ai and is never printed.
 *
 * The voice is AI-generated, and the game says so wherever the voice is offered.
 * Keep it that way. It is one of Inworld's stock voices: nothing is created in
 * the Inworld workspace.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Clip, clipHash, LINES, leadIn, VOICE } from '../apps/web/src/voice/lines.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENV_FILE = join(REPO_ROOT, '.env');
const CLIP_DIR = join(REPO_ROOT, 'apps/web/public/voice');
const MANIFEST = join(REPO_ROOT, 'apps/web/src/voice/manifest.json');
const ENDPOINT = 'https://api.inworld.ai/tts/v1/voice';
const PARALLEL = 3;

type Manifest = Record<string, Clip>;

function readManifest(): Manifest {
  if (!existsSync(MANIFEST)) return {};
  return JSON.parse(readFileSync(MANIFEST, 'utf8')) as Manifest;
}

function writeManifest(m: Manifest): void {
  const sorted = Object.fromEntries(Object.entries(m).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  writeFileSync(MANIFEST, `${JSON.stringify(sorted, null, 2)}\n`);
}

/** Lines whose recording is missing or out of date. */
function stale(m: Manifest, force: boolean): string[] {
  return Object.keys(LINES).filter((id) => {
    const clip = m[id];
    return force || !clip || clip.hash !== clipHash(id) || !existsSync(join(CLIP_DIR, clip.file));
  });
}

interface Recording {
  audio: Uint8Array;
  /** How long the speech runs, in seconds. */
  secs: number;
  /** The words Inworld says it spoke, for checking against the line. */
  words: string[];
}

interface Reply {
  audioContent?: string;
  timestampInfo?: { wordAlignment?: { words?: string[]; wordEndTimeSeconds?: number[] } };
}

async function record(key: string, id: string): Promise<Recording> {
  const before = leadIn(id);
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    // The Portal's credential is already Base64: it goes out as it is.
    headers: { Authorization: `Basic ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      // The direction in brackets steers the delivery and is not spoken.
      text: `[${VOICE.direction}] ${LINES[id]}`,
      voiceId: VOICE.voice,
      modelId: VOICE.model,
      deliveryMode: VOICE.delivery,
      timestampType: 'WORD',
      audioConfig: { audioEncoding: 'MP3', sampleRateHertz: 48000, bitRate: 96000, speakingRate: VOICE.rate },
      // What was said just before, so a beat picks up where the last one left off.
      ...(before.length > 0
        ? { synthesisContext: { previousRequests: before.map((text) => ({ text })) } }
        : {}),
    }),
  });
  if (!res.ok) {
    // The body explains the failure and never echoes the key.
    const why = (await res.text()).slice(0, 300);
    throw new Error(`Inworld answered ${res.status}: ${why}`);
  }
  const reply = (await res.json()) as Reply;
  if (!reply.audioContent) throw new Error('Inworld sent no audio');
  const audio = new Uint8Array(Buffer.from(reply.audioContent, 'base64'));
  const said = reply.timestampInfo?.wordAlignment;
  const ends = said?.wordEndTimeSeconds ?? [];
  return {
    audio,
    // Without timings, the size gives it: the clips are constant bit rate.
    secs: Math.round((ends[ends.length - 1] ?? (audio.length * 8) / 96000) * 10) / 10,
    words: (said?.words ?? []).filter((w) => /\w/.test(w) && !w.startsWith('[')),
  };
}

/** Deletes clips the manifest no longer names. */
function prune(m: Manifest): number {
  const keep = new Set(Object.values(m).map((c) => c.file));
  let gone = 0;
  for (const f of readdirSync(CLIP_DIR)) {
    if (f.endsWith('.mp3') && !keep.has(f)) {
      rmSync(join(CLIP_DIR, f));
      gone++;
    }
  }
  return gone;
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const manifest = readManifest();
  for (const id of Object.keys(manifest)) {
    if (!(id in LINES)) delete manifest[id];
  }
  const todo = stale(manifest, args.has('--force'));

  if (args.has('--check')) {
    console.log(
      todo.length ? `${todo.length} line(s) need recording: ${todo.join(', ')}` : 'Every line is recorded.',
    );
    process.exitCode = todo.length ? 1 : 0;
    return;
  }

  mkdirSync(CLIP_DIR, { recursive: true });
  if (todo.length > 0) {
    if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
    const key = (process.env.INWORLD_API_KEY ?? '').trim();
    if (!key) {
      console.error('INWORLD_API_KEY is not set. Add it to .env (see .env.example), then run this again.');
      process.exitCode = 1;
      return;
    }
    console.log(
      `Recording ${todo.length} of ${Object.keys(LINES).length} lines with the "${VOICE.voice}" voice…`,
    );
    let failed = 0;
    const queue = [...todo];
    const worker = async () => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
        const hash = clipHash(id);
        const file = `${id}-${hash}.mp3`;
        try {
          const { audio, secs, words } = await record(key, id);
          // Write beside the target, then rename: a crash never leaves half a clip.
          const tmp = join(CLIP_DIR, `.${file}.tmp`);
          writeFileSync(tmp, audio);
          renameSync(tmp, join(CLIP_DIR, file));
          manifest[id] = { file, hash, secs };
          // A count that is off means the voice read the direction aloud or dropped words: listen to it.
          const want = LINES[id]!.split(/\s+/).length;
          const odd =
            words.length > 0 && words.length !== want ? `  (heard ${words.length} words, wrote ${want})` : '';
          console.log(`  ${id}  ${secs.toFixed(1)} s  ${(audio.length / 1024).toFixed(0)} kB${odd}`);
        } catch (e) {
          failed++;
          console.error(`  ${id}  failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    if (failed > 0) process.exitCode = 1;
  }

  writeManifest(manifest);
  const gone = prune(manifest);
  const have = Object.keys(manifest).length;
  console.log(
    `${have} of ${Object.keys(LINES).length} lines recorded${gone ? `; ${gone} old clip(s) removed` : ''}.`,
  );
}

await main();
