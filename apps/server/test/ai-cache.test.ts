import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { tempDir } from '../../../packages/marketdata/test/helpers.ts';
import { HouseBudget, ReadingCache, readingKey } from '../src/ai/cache.ts';
import { PROMPT_VERSION } from '../src/ai/prompt.ts';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

function dataDir(): string {
  const t = tempDir('tb-ai-cache-');
  cleanups.push(t.cleanup);
  return t.dir;
}

const NOON = Date.UTC(2026, 10, 10, 12);
const DAY_MS = 24 * 60 * 60 * 1_000;

describe('reading cache', () => {
  it('names a reading by everything the model was asked', () => {
    const key = readingKey('openai', 'gpt-6-luna', '', 'Acme beats estimates.');
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(readingKey('openai', 'gpt-6-luna', '', 'Acme beats estimates.')).toBe(key);
    const others = [
      readingKey('openrouter', 'gpt-6-luna', '', 'Acme beats estimates.'),
      readingKey('openai', 'gpt-5.4-nano', '', 'Acme beats estimates.'),
      readingKey('openai', 'gpt-6-luna', 'Be cautious.', 'Acme beats estimates.'),
      readingKey('openai', 'gpt-6-luna', '', 'Acme beats estimates'),
      // The parts cannot run into each other.
      readingKey('openai', 'gpt-6-luna', 'Acme beats estimates.', ''),
      readingKey('openai', 'gpt-6-', 'luna', 'Acme beats estimates.'),
      readingKey('openai', 'gpt-6-luna', '","', 'Acme beats estimates.'),
    ];
    expect(new Set([key, ...others]).size).toBe(others.length + 1);
  });

  it('keeps each reading in a file under the first two characters of its name', () => {
    const dir = dataDir();
    const cache = new ReadingCache(dir);
    const key = readingKey('openai', 'gpt-6-luna', '', 'Acme beats estimates.');
    expect(cache.path(key)).toBe(join(dir, 'ai-cache', key.slice(0, 2), `${key}.json`));
    expect(cache.get(key)).toBeNull();
    expect(existsSync(join(dir, 'ai-cache'))).toBe(false);

    cache.put(key, { score: 40, conf: 70 }, { provider: 'openai', model: 'gpt-6-luna', at: NOON });
    expect(cache.get(key)).toEqual({ score: 40, conf: 70 });
    expect(new ReadingCache(dir).get(key)).toEqual({ score: 40, conf: 70 });
    expect(JSON.parse(readFileSync(cache.path(key), 'utf8'))).toEqual({
      score: 40,
      conf: 70,
      prompt: PROMPT_VERSION,
      provider: 'openai',
      model: 'gpt-6-luna',
      at: NOON,
    });
    expect(readdirSync(dirname(cache.path(key)))).toEqual([`${key}.json`]);
  });

  it('replaces a reading that is stored again', () => {
    const cache = new ReadingCache(dataDir());
    const key = readingKey('openai', 'gpt-6-luna', '', 'Acme beats estimates.');
    cache.put(key, { score: 40, conf: 70 }, { provider: 'openai', model: 'gpt-6-luna', at: NOON });
    cache.put(key, { score: -5, conf: 10 }, { provider: 'openai', model: 'gpt-6-luna', at: NOON + 1 });
    expect(cache.get(key)).toEqual({ score: -5, conf: 10 });
  });

  it.each([
    'not json',
    '',
    'null',
    '[]',
    '{}',
    '{"score":40}',
    '{"score":101,"conf":50}',
    '{"score":-101,"conf":50}',
    '{"score":40,"conf":101}',
    '{"score":40,"conf":-1}',
    '{"score":40.5,"conf":50}',
    '{"score":"40","conf":"50"}',
    '{"score":null,"conf":null}',
  ])('treats a damaged file as a miss: %s', (content) => {
    const cache = new ReadingCache(dataDir());
    const key = readingKey('openai', 'gpt-6-luna', '', 'Acme beats estimates.');
    mkdirSync(dirname(cache.path(key)), { recursive: true });
    writeFileSync(cache.path(key), content);
    expect(cache.get(key)).toBeNull();
  });

  it('does not fail a reading that cannot be stored', () => {
    const dir = dataDir();
    writeFileSync(join(dir, 'ai-cache'), 'a file where the folder should be');
    const cache = new ReadingCache(dir);
    const key = readingKey('openai', 'gpt-6-luna', '', 'Acme beats estimates.');
    expect(() =>
      cache.put(key, { score: 1, conf: 2 }, { provider: 'openai', model: 'gpt-6-luna', at: NOON }),
    ).not.toThrow();
    expect(cache.get(key)).toBeNull();
  });
});

describe('house allowance', () => {
  it('hands out its reads and then no more', () => {
    const budget = new HouseBudget(dataDir(), 2, () => NOON);
    expect(budget.cap).toBe(2);
    expect(budget.usedToday()).toBe(0);
    expect(budget.take()).toBe(true);
    expect(budget.take()).toBe(true);
    expect(budget.take()).toBe(false);
    expect(budget.take()).toBe(false);
    expect(budget.usedToday()).toBe(2);
  });

  it('hands out nothing when the cap is zero', () => {
    const dir = dataDir();
    const budget = new HouseBudget(dir, 0, () => NOON);
    expect(budget.take()).toBe(false);
    expect(budget.usedToday()).toBe(0);
    expect(existsSync(join(dir, 'ai-cache'))).toBe(false);
  });

  it('remembers the count across a restart', () => {
    const dir = dataDir();
    const first = new HouseBudget(dir, 3, () => NOON);
    first.take();
    first.take();
    expect(JSON.parse(readFileSync(join(dir, 'ai-cache', 'house-usage.json'), 'utf8'))).toEqual({
      day: '2026-11-10',
      used: 2,
    });
    const second = new HouseBudget(dir, 3, () => NOON + 60_000);
    expect(second.usedToday()).toBe(2);
    expect(second.take()).toBe(true);
    expect(second.take()).toBe(false);
    expect(readdirSync(join(dir, 'ai-cache'))).toEqual(['house-usage.json']);
  });

  it('starts again at midnight UTC', () => {
    let now = Date.UTC(2026, 10, 10, 23, 59, 59);
    const budget = new HouseBudget(dataDir(), 1, () => now);
    expect(budget.take()).toBe(true);
    expect(budget.take()).toBe(false);
    now = Date.UTC(2026, 10, 11, 0, 0, 0);
    expect(budget.usedToday()).toBe(0);
    expect(budget.take()).toBe(true);
    expect(budget.take()).toBe(false);
  });

  it('counts the reads of another process on the same folder', () => {
    const dir = dataDir();
    const a = new HouseBudget(dir, 3, () => NOON);
    const b = new HouseBudget(dir, 3, () => NOON);
    expect(a.take()).toBe(true);
    expect(b.take()).toBe(true);
    expect(a.take()).toBe(true);
    expect(b.take()).toBe(false);
    expect(a.take()).toBe(false);
    expect(a.usedToday()).toBe(3);
    expect(b.usedToday()).toBe(3);
  });

  it.each([
    'not json',
    'null',
    '{"day":"2026-11-09","used":99}',
    '{"day":"2026-11-10","used":"99"}',
    '{"day":"2026-11-10","used":1.5}',
    '{"used":99}',
  ])('ignores a count it cannot trust: %s', (content) => {
    const dir = dataDir();
    mkdirSync(join(dir, 'ai-cache'), { recursive: true });
    writeFileSync(join(dir, 'ai-cache', 'house-usage.json'), content);
    const budget = new HouseBudget(dir, 1, () => NOON);
    expect(budget.usedToday()).toBe(0);
    expect(budget.take()).toBe(true);
    expect(budget.take()).toBe(false);
  });

  it('keeps counting in memory when the count cannot be written', () => {
    const dir = dataDir();
    writeFileSync(join(dir, 'ai-cache'), 'a file where the folder should be');
    const budget = new HouseBudget(dir, 2, () => NOON);
    expect(budget.take()).toBe(true);
    expect(budget.take()).toBe(true);
    expect(budget.take()).toBe(false);
    // The day still rolls over.
    const later = new HouseBudget(dir, 2, () => NOON + DAY_MS);
    expect(later.take()).toBe(true);
  });
});
