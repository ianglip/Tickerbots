/**
 * What the news desk remembers on disk, under the git-ignored data directory:
 *
 *   <data>/ai-cache/<2 hex>/<sha256>.json  one reading per (provider, model,
 *                                          prompt version, instructions, text)
 *   <data>/ai-cache/house-usage.json       how many reads the house keys made today
 *
 * The same item read the same way is never paid for twice, and a backtest that
 * replays a day reads it from here. A cache file holds the reading and what
 * made it, never the item's text.
 */
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PROMPT_VERSION } from './prompt.ts';

/** How one news item is likely to move its stock over the next few minutes. */
export interface Reading {
  /** -100 (sharply down) to 100 (sharply up); 0 is no effect or not relevant. */
  score: number;
  /** 0 (a guess) to 100 (certain). */
  conf: number;
}

/** The cache name of one reading: any change to what the model is asked makes a new one. */
export function readingKey(provider: string, model: string, instructions: string, text: string): string {
  return createHash('sha256')
    .update(JSON.stringify([provider, model, PROMPT_VERSION, instructions, text]))
    .digest('hex');
}

function writeAtomic(path: string, data: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, data, { flag: 'wx' });
    renameSync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

function isReading(v: unknown): v is Reading {
  if (typeof v !== 'object' || v === null) return false;
  const { score, conf } = v as Partial<Reading>;
  return (
    Number.isInteger(score) &&
    Number.isInteger(conf) &&
    Math.abs(score as number) <= 100 &&
    (conf as number) >= 0 &&
    (conf as number) <= 100
  );
}

export class ReadingCache {
  private readonly dir: string;

  constructor(dataDir: string) {
    this.dir = join(dataDir, 'ai-cache');
  }

  path(key: string): string {
    return join(this.dir, key.slice(0, 2), `${key}.json`);
  }

  /** The stored reading, or null. A missing or damaged file is simply a miss. */
  get(key: string): Reading | null {
    try {
      const stored: unknown = JSON.parse(readFileSync(this.path(key), 'utf8'));
      return isReading(stored) ? { score: stored.score, conf: stored.conf } : null;
    } catch {
      return null;
    }
  }

  put(key: string, reading: Reading, made: { provider: string; model: string; at: number }): void {
    try {
      writeAtomic(
        this.path(key),
        JSON.stringify({ score: reading.score, conf: reading.conf, prompt: PROMPT_VERSION, ...made }),
      );
    } catch {
      // A reading that cannot be stored is still a reading: the next ask pays for it again.
    }
  }
}

/**
 * The daily allowance of the house keys: one count for all providers, per UTC
 * day, kept on disk so a restart does not hand out a second allowance.
 */
export class HouseBudget {
  readonly cap: number;
  private readonly file: string;
  private readonly now: () => number;
  private day = '';
  private used = 0;

  constructor(dataDir: string, cap: number, now: () => number) {
    this.file = join(dataDir, 'ai-cache', 'house-usage.json');
    this.cap = cap;
    this.now = now;
  }

  /** Takes one read from today's allowance. False when it is spent. */
  take(): boolean {
    this.sync();
    if (this.used >= this.cap) return false;
    this.used += 1;
    try {
      writeAtomic(this.file, JSON.stringify({ day: this.day, used: this.used }));
    } catch {
      // The count in memory still holds for as long as this process runs.
    }
    return true;
  }

  usedToday(): number {
    this.sync();
    return this.used;
  }

  /** Rolls over at midnight UTC, and takes the larger count if another process has been reading too. */
  private sync(): void {
    const today = new Date(this.now()).toISOString().slice(0, 10);
    if (this.day !== today) {
      this.day = today;
      this.used = 0;
    }
    try {
      const stored = JSON.parse(readFileSync(this.file, 'utf8')) as { day?: unknown; used?: unknown };
      if (stored.day === today && Number.isInteger(stored.used) && (stored.used as number) > this.used) {
        this.used = stored.used as number;
      }
    } catch {
      // No file yet, or a damaged one: start from the count in memory.
    }
  }
}
