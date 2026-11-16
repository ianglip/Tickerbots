/**
 * The hosted build's response headers (apps/web/public/_headers, read by Cloudflare): the security
 * headers every address gets, and how long a browser may keep the big files. A cache rule is only
 * safe for a file whose name changes when its contents do, so the names are held to that here.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import manifest from '../src/voice/manifest.json' with { type: 'json' };

const PUBLIC = new URL('../public/', import.meta.url);
const text = readFileSync(new URL('_headers', PUBLIC), 'utf8');

/** The file as Cloudflare reads it: a path on a line of its own, then its headers, indented. */
function rules(): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  let at: Map<string, string> | null = null;
  for (const line of text.split('\n')) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      expect(out.has(line.trim()), `${line.trim()} is listed once`).toBe(false);
      at = new Map();
      out.set(line.trim(), at);
      continue;
    }
    const cut = line.indexOf(':');
    expect(cut, line).toBeGreaterThan(0);
    expect(at, `"${line.trim()}" belongs to a path`).not.toBeNull();
    const name = line.slice(0, cut).trim().toLowerCase();
    expect(at!.has(name), `${name} is set once for a path`).toBe(false);
    at!.set(name, line.slice(cut + 1).trim());
  }
  return out;
}

const YEAR = 'public, max-age=31536000, immutable';

describe('the hosted build’s headers', () => {
  it('keep every address to the game’s own files, with no eval and no framing', () => {
    const all = rules().get('/*')!;
    const csp = new Map(
      all
        .get('content-security-policy')!
        .split(';')
        .map((part) => part.trim().split(/\s+/))
        .map(([name, ...values]) => [name!, values] as const),
    );
    expect(csp.get('default-src')).toEqual(["'self'"]);
    expect(csp.get('script-src')).toEqual(["'self'"]);
    expect(csp.get('connect-src')).toEqual(["'self'"]);
    expect(csp.get('object-src')).toEqual(["'none'"]);
    expect(csp.get('base-uri')).toEqual(["'none'"]);
    expect(csp.get('form-action')).toEqual(["'none'"]);
    expect(csp.get('frame-ancestors')).toEqual(["'none'"]);
    // No other origin anywhere, and no eval.
    for (const [name, values] of csp) {
      for (const value of values)
        expect(["'self'", "'none'", "'unsafe-inline'", 'data:', 'blob:'], `${name} ${value}`).toContain(
          value,
        );
    }
    expect(csp.get('script-src')).not.toContain("'unsafe-inline'");
    expect(all.get('x-content-type-options')).toBe('nosniff');
    expect(all.get('x-frame-options')).toBe('DENY');
    expect(all.get('referrer-policy')).toBe('no-referrer');
    expect(all.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(all.get('permissions-policy')).toBe(
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    );
    expect(all.get('x-robots-tag')).toBe('noindex, nofollow');
    // The pages themselves are asked for again every time: a new build is seen at once.
    expect(all.has('cache-control')).toBe(false);
  });

  it('set nothing but how long a file is kept on any other path, and take no header away', () => {
    const all = rules();
    expect([...all.keys()]).toEqual(['/*', '/assets/*', '/voice/*', '/audio/organ.wav']);
    for (const [path, headers] of all) {
      if (path === '/*') continue;
      expect([...headers.keys()], path).toEqual(['cache-control']);
    }
    // Cloudflare takes a header away with a line that starts "! ": none here.
    expect(text).not.toMatch(/^\s+!/m);
    // Its limits: 100 rules, 2,000 characters a line.
    expect(all.size).toBeLessThanOrEqual(100);
    for (const line of text.split('\n')) expect(line.length).toBeLessThanOrEqual(2000);
  });

  it('let a browser keep for a year only files whose names change with their contents', () => {
    const all = rules();
    // Built files: Vite puts a hash of the contents in each name.
    expect(all.get('/assets/*')!.get('cache-control')).toBe(YEAR);
    // Narrator clips: each is named after its line and the hash of that line's words and voice.
    expect(all.get('/voice/*')!.get('cache-control')).toBe(YEAR);
    const clips = Object.entries(manifest as Record<string, { file: string; hash: string }>);
    expect(clips.length).toBeGreaterThan(100);
    for (const [id, clip] of clips) {
      expect(clip.hash, id).toMatch(/^[0-9a-z]{8,}$/);
      expect(clip.file, id).toBe(`${id}-${clip.hash}.mp3`);
    }
    // Nothing else is served from that folder.
    for (const file of readdirSync(new URL('voice/', PUBLIC))) expect(file).toMatch(/-[0-9a-z]{8,}\.mp3$/);
  });

  it('let a browser keep the organ’s recordings for a day, then ask again', () => {
    const organ = rules().get('/audio/organ.wav')!.get('cache-control');
    expect(organ).toBe('public, max-age=86400, must-revalidate');
    expect(organ).not.toContain('immutable');
    // The rule names a file that is there, and the only one in its folder.
    expect(existsSync(new URL('audio/organ.wav', PUBLIC))).toBe(true);
    expect(readdirSync(new URL('audio/', PUBLIC))).toEqual(['organ.wav']);
  });
});
