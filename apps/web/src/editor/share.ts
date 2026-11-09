/**
 * Share codes: a playbook as compact text ("TB1." + base64url of deflated JSON),
 * using the browser's built-in compression streams. Imports are validated.
 */
import { type Playbook, parsePlaybook } from '@tb/playbook';

const PREFIX = 'TB1.';

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const s = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

export async function toShareCode(pb: Playbook): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(pb));
  return PREFIX + toBase64Url(await pipe(json, new CompressionStream('deflate-raw')));
}

/** Parse a share code. Throws a readable error for anything that is not a valid playbook. */
export async function fromShareCode(code: string): Promise<Playbook> {
  const t = code.trim();
  if (!t.startsWith(PREFIX))
    throw new Error('That is not a Tickerbots share code (it should start with TB1.).');
  let json: string;
  try {
    json = new TextDecoder().decode(
      await pipe(fromBase64Url(t.slice(PREFIX.length)), new DecompressionStream('deflate-raw')),
    );
  } catch {
    throw new Error('That share code is damaged. Copy it again in full.');
  }
  return parsePlaybook(JSON.parse(json));
}
