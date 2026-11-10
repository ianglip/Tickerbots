/**
 * Talks to Inworld's text-to-speech for the recorder (voice.ts) and the dev-only
 * voice lab (voice-lab.ts). The key is read from INWORLD_API_KEY in the
 * environment or in .env at the repo root, goes only to api.inworld.ai, and is
 * never printed. Nothing else from .env is loaded into the process.
 *
 * Every take is kept in data/voice-lab/ (git-ignored) under the hash of its
 * request, so the lab never pays twice for the same take, and the recorder
 * commits exactly the take that was auditioned.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENDPOINT = 'https://api.inworld.ai/tts/v1/voice';
const TAKES = join(REPO_ROOT, 'data/voice-lab');

export function inworldKey(): string {
  const set = (process.env.INWORLD_API_KEY ?? '').trim();
  if (set) return set;
  const file = join(REPO_ROOT, '.env');
  if (!existsSync(file)) return '';
  return (parseEnv(readFileSync(file, 'utf8')).INWORLD_API_KEY ?? '').trim();
}

export interface Recording {
  audio: Uint8Array;
  /** How long the speech runs, in seconds. */
  secs: number;
  /** The words Inworld says it spoke, for checking against the line. */
  words: string[];
  /** The direction Inworld wrote for the line, when reasoning was on. */
  instruction?: string;
}

interface Reply {
  audioContent?: string;
  reasoningInstruction?: string;
  timestampInfo?: { wordAlignment?: { words?: string[]; wordEndTimeSeconds?: number[] } };
}

export async function synthesize(key: string, request: object): Promise<Recording> {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    // The Portal's credential is already Base64: it goes out as it is.
    headers: { Authorization: `Basic ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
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
    // Directions come back as `[...]` and pauses as ` <break ... /> `: neither is a word.
    words: (said?.words ?? []).map((w) => w.trim()).filter((w) => /\w/.test(w) && !/^[[<]/.test(w)),
    ...(reply.reasoningInstruction ? { instruction: reply.reasoningInstruction } : {}),
  };
}

/** Writes beside the target, then renames: a crash never leaves half a file. */
export function writeSafely(path: string, data: string | Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`);
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

/** A take kept from an earlier request, if there is one. */
export function keptTake(hash: string): Recording | null {
  const mp3 = join(TAKES, `${hash}.mp3`);
  const meta = join(TAKES, `${hash}.json`);
  if (!existsSync(mp3) || !existsSync(meta)) return null;
  const info = JSON.parse(readFileSync(meta, 'utf8')) as Omit<Recording, 'audio'>;
  return { ...info, audio: new Uint8Array(readFileSync(mp3)) };
}

export function keepTake(hash: string, rec: Recording): void {
  const { audio, ...info } = rec;
  writeSafely(join(TAKES, `${hash}.mp3`), audio);
  writeSafely(join(TAKES, `${hash}.json`), JSON.stringify(info));
}
