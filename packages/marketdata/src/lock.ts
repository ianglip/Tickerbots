/**
 * PID lock file. Alpaca allows one market-data stream connection per account,
 * so every stream process takes data/.stream.lock first; a second process
 * refuses to connect. A lock whose PID is no longer a running node process is
 * stale and is cleared.
 */
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';

export class StreamLockError extends Error {
  override name = 'StreamLockError';
  readonly pid: number;

  constructor(path: string, pid: number) {
    super(
      `another stream process (pid ${pid}) holds ${path}; Alpaca allows one stream connection per account`,
    );
    this.pid = pid;
  }
}

/** True when `pid` is a live process that looks like node (guards against PID reuse on Linux). */
export function pidAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
  const cmdline = `/proc/${pid}/cmdline`;
  if (!existsSync('/proc/self')) return true;
  try {
    return /node|vitest/.test(readFileSync(cmdline, 'utf8'));
  } catch {
    return true;
  }
}

export interface PidLockOptions {
  pid?: number;
  isAlive?: (pid: number) => boolean;
}

export class PidLock {
  readonly path: string;
  private readonly pid: number;
  private readonly isAlive: (pid: number) => boolean;
  private owned = false;
  private readonly onExit = () => this.release();

  constructor(path: string, opts: PidLockOptions = {}) {
    this.path = path;
    this.pid = opts.pid ?? process.pid;
    this.isAlive = opts.isAlive ?? pidAlive;
  }

  get held(): boolean {
    return this.owned;
  }

  /** The PID recorded in the lock file, or null. */
  holder(): number | null {
    try {
      const pid = Number.parseInt(readFileSync(this.path, 'utf8'), 10);
      return Number.isSafeInteger(pid) ? pid : null;
    } catch {
      return null;
    }
  }

  /** Take the lock or throw StreamLockError. Re-entrant for the owning process. */
  acquire(): void {
    if (this.owned) return;
    mkdirSync(dirname(this.path), { recursive: true });
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const fd = openSync(this.path, 'wx');
        try {
          writeSync(fd, `${this.pid}\n${new Date().toISOString()}\n`);
        } finally {
          closeSync(fd);
        }
        this.owned = true;
        process.once('exit', this.onExit);
        return;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      }
      const holder = this.holder();
      if (holder === this.pid) {
        this.owned = true;
        process.once('exit', this.onExit);
        return;
      }
      if (holder !== null && this.isAlive(holder)) throw new StreamLockError(this.path, holder);
      rmSync(this.path, { force: true }); // stale: its process is gone
    }
    throw new Error(`could not acquire ${this.path}`);
  }

  release(): void {
    if (!this.owned) return;
    this.owned = false;
    process.removeListener('exit', this.onExit);
    if (this.holder() === this.pid) rmSync(this.path, { force: true });
  }
}
