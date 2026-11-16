/**
 * The crash screen's words (src/ui/Crash.tsx), and the rule its listeners follow: an error nothing
 * caught is fatal only while the game is not yet on screen. (The screen itself is tried in a browser,
 * in e2e/crash.spec.ts.)
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorWords, watchErrors } from '../src/ui/Crash.tsx';

describe('the error’s own words', () => {
  it('are its kind and what it said', () => {
    expect(errorWords(new TypeError('x is not a function'))).toBe('TypeError: x is not a function');
    expect(errorWords(new Error('  The board could not be drawn.  '))).toBe(
      'Error: The board could not be drawn.',
    );
    expect(errorWords(new RangeError(''))).toBe('RangeError');
  });

  it('are there for whatever else was thrown', () => {
    expect(errorWords('a plain sentence')).toBe('a plain sentence');
    expect(errorWords({ code: 7 })).toBe('{"code":7}');
    for (const nothing of [undefined, null, '', '   ', {}]) {
      expect(errorWords(nothing), String(nothing)).toBe('The error gave no reason.');
    }
    const loop: { self?: unknown } = {};
    loop.self = loop;
    expect(errorWords(loop)).toBe('The error gave no reason.');
  });
});

describe('errors nothing caught', () => {
  /** A stand-in for the browser's window: what is listened for, and a way to say it happened. */
  function page() {
    const heard = new Map<string, (e: unknown) => void>();
    vi.stubGlobal('window', {
      addEventListener: (type: string, fn: (e: unknown) => void) => heard.set(type, fn),
      removeEventListener: (type: string) => heard.delete(type),
    });
    return heard;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('stop the game only while it is not yet on screen, and only once', () => {
    const heard = page();
    const fatal = vi.fn();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    let drawn = false;
    const stop = watchErrors(() => drawn, fatal);

    const first = new Error('failed while starting');
    heard.get('error')!({ error: first, message: 'failed while starting' });
    heard.get('unhandledrejection')!({ reason: new Error('and again') });
    expect(fatal).toHaveBeenCalledTimes(1);
    expect(fatal).toHaveBeenCalledWith(first);
    expect(log).not.toHaveBeenCalled();

    // On screen, the game carries on: the error is logged and nothing takes the screen away.
    drawn = true;
    const late = new Error('a promise nobody caught');
    heard.get('unhandledrejection')!({ reason: late });
    heard.get('error')!({ error: null, message: 'Script error.' });
    expect(fatal).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('The game carried on after a promise that failed:', late);
    expect(log).toHaveBeenCalledWith('The game carried on after an error:', 'Script error.');

    stop();
    expect(heard.size).toBe(0);
  });
});

describe('the crash screen', () => {
  const source = readFileSync(new URL('../src/ui/Crash.tsx', import.meta.url), 'utf8');

  it('draws the game’s logo', () => {
    const logo = [
      ...readFileSync(new URL('../public/favicon.svg', import.meta.url), 'utf8').matchAll(/ d="([^"]+)"/g),
    ];
    expect(logo).toHaveLength(2);
    for (const [, d] of logo) expect(source).toContain(d!);
  });

  it('is never locked or dimmed by a lesson, and offers the three ways on', () => {
    expect(source).toContain('data-lesson-free=""');
    for (const words of [
      'Reload the game',
      'Save a copy of my game to a file',
      'Start again with an empty game',
    ]) {
      expect(source, words).toContain(words);
    }
  });
});
