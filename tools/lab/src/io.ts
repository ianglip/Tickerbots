/** Paths and JSON files for lab results (data/ is git-ignored and never leaves this machine). */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Repository root. */
export const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const LAB_DIR = resolve(ROOT, 'data/lab');

/** Resolve a user path against the cwd; default paths live under data/lab. */
export function userPath(p: string): string {
  return isAbsolute(p) ? p : resolve(process.cwd(), p);
}

export function labPath(name: string): string {
  return resolve(LAB_DIR, name);
}

export function writeJson(path: string, data: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(data, null, 1)}\n`);
}

export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

export function writeText(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
