/**
 * Parallel match runner. Specs are cut into batches and fanned out over a
 * piscina pool (8 worker threads by default: the machine has ~5 GB of RAM
 * free and each worker holds the engine plus a few cached windows, ~60 MB).
 * Results come back in spec order, so aggregation is deterministic for any
 * worker count. `workers <= 1` runs inline in the calling thread.
 */
import { availableParallelism } from 'node:os';
import { Piscina } from 'piscina';
import { type MatchOutcome, type MatchSpec, runMatch } from './sim.ts';

export const DEFAULT_WORKERS = 8;

export interface RunOptions {
  workers?: number;
  /** Shown in the progress line. */
  label?: string;
  quiet?: boolean;
}

let pool: Piscina | null = null;
let poolSize = 0;

function getPool(workers: number): Piscina {
  if (pool && poolSize === workers) return pool;
  void pool?.destroy();
  pool = new Piscina({
    filename: new URL('./worker.ts', import.meta.url).href,
    minThreads: workers,
    maxThreads: workers,
    idleTimeout: 30_000,
  });
  poolSize = workers;
  return pool;
}

/** Tear the pool down so the process can exit. */
export async function closePool(): Promise<void> {
  const p = pool;
  pool = null;
  poolSize = 0;
  if (p) await p.destroy();
}

function progress(label: string, done: number, total: number, t0: number, final = false): void {
  const s = ((performance.now() - t0) / 1000).toFixed(1);
  const line = `${label}: ${done}/${total} matches, ${s} s`;
  if (process.stderr.isTTY) process.stderr.write(`\r${line}${final ? '\n' : ''}`);
  else if (final) process.stderr.write(`${line}\n`);
}

export async function runAll(specs: MatchSpec[], opts: RunOptions = {}): Promise<MatchOutcome[]> {
  const workers = Math.max(0, Math.min(opts.workers ?? DEFAULT_WORKERS, availableParallelism()));
  const label = opts.label ?? 'lab';
  const quiet = opts.quiet ?? false;
  const t0 = performance.now();
  const out = new Array<MatchOutcome>(specs.length);
  if (workers <= 1 || specs.length <= 2) {
    let last = 0;
    for (let i = 0; i < specs.length; i++) {
      out[i] = await runMatch(specs[i]!);
      if (!quiet && performance.now() - last > 250) {
        progress(label, i + 1, specs.length, t0);
        last = performance.now();
      }
    }
    if (!quiet) progress(label, specs.length, specs.length, t0, true);
    return out;
  }
  const p = getPool(workers);
  // ~8 batches per worker keeps every thread busy without much messaging overhead.
  const size = Math.max(1, Math.min(32, Math.ceil(specs.length / (workers * 8))));
  let done = 0;
  let last = 0;
  const jobs: Promise<void>[] = [];
  for (let a = 0; a < specs.length; a += size) {
    const batch = specs.slice(a, a + size);
    jobs.push(
      (p.run(batch) as Promise<MatchOutcome[]>).then((res) => {
        for (let k = 0; k < res.length; k++) out[a + k] = res[k]!;
        done += res.length;
        if (!quiet && performance.now() - last > 250) {
          progress(label, done, specs.length, t0);
          last = performance.now();
        }
      }),
    );
  }
  await Promise.all(jobs);
  if (!quiet) progress(label, specs.length, specs.length, t0, true);
  return out;
}
