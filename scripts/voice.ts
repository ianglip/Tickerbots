/**
 * Records the narrator's lines:  npm run voice  [-- --force | --check]
 *
 * Reads the lines in apps/web/src/voice/lines.ts and the take in voice.json,
 * records every line whose request changed since its last recording, and writes
 * the clips to apps/web/public/voice/ plus the manifest the game reads
 * (apps/web/src/voice/manifest.json). Clips nothing points at any more are
 * deleted. The clips are plain static files: the shipped game never calls
 * Inworld, and no key ever reaches the browser.
 *
 * A take already auditioned in the voice lab is committed as it was heard,
 * without asking Inworld again; only lines nobody has heard yet are recorded.
 *
 * Needs INWORLD_API_KEY in the environment or in .env at the repo root (the
 * Basic credential from the Inworld Portal, exactly as it is shown there) when
 * anything has to be recorded. See scripts/inworld.ts.
 *
 * The voice is AI-generated, and the game says so wherever the voice is offered.
 * Keep it that way. It is one of Inworld's stock voices: nothing is created in
 * the Inworld workspace.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Clip, clipHash, LINES, takeRequest, VOICE, words } from '../apps/web/src/voice/lines.ts';
import { inworldKey, keepTake, keptTake, REPO_ROOT, synthesize, writeSafely } from './inworld.ts';

const CLIP_DIR = join(REPO_ROOT, 'apps/web/public/voice');
const MANIFEST = join(REPO_ROOT, 'apps/web/src/voice/manifest.json');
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
    const key = inworldKey();
    // --force asks Inworld afresh even for takes the lab already has.
    const fresh = args.has('--force');
    const unheard = fresh ? todo : todo.filter((id) => !keptTake(clipHash(id)));
    if (unheard.length > 0 && !key) {
      console.error('INWORLD_API_KEY is not set. Add it to .env (see .env.example), then run this again.');
      process.exitCode = 1;
      return;
    }
    console.log(
      `Committing ${todo.length} of ${Object.keys(LINES).length} lines with the "${VOICE.voice}" voice ` +
        `(${todo.length - unheard.length} already heard in the voice lab)…`,
    );
    let failed = 0;
    const queue = [...todo];
    const worker = async () => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
        const hash = clipHash(id);
        const file = `${id}-${hash}.mp3`;
        try {
          const kept = fresh ? null : keptTake(hash);
          const rec = kept ?? (await synthesize(key, takeRequest(id, VOICE)));
          if (!kept) keepTake(hash, rec);
          writeSafely(join(CLIP_DIR, file), rec.audio);
          manifest[id] = { file, hash, secs: rec.secs };
          // A count that is off means the voice read the direction aloud or dropped words: listen to it.
          const want = words(id).length;
          const heard = rec.words.length;
          const odd = heard > 0 && heard !== want ? `  (heard ${heard} words, wrote ${want})` : '';
          const how = rec.instruction ? `  ${rec.instruction}` : '';
          console.log(
            `  ${id}  ${rec.secs.toFixed(1)} s  ${(rec.audio.length / 1024).toFixed(0)} kB${kept ? '  (lab take)' : ''}${odd}${how}`,
          );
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
