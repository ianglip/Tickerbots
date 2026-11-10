/**
 * Plays the real-day sessions of the news lab on worker threads. A task names its day and stock; each
 * worker reads that day's frames and headlines from data/ itself, so nothing large crosses threads.
 * Outcomes come back in task order, so the result is the same for any number of workers.
 */
import { availableParallelism } from 'node:os';
import { Piscina } from 'piscina';
import type { RealExec, RealOutcome, RealTask } from './newsReal.ts';

export interface RealPool {
  exec: RealExec;
  close(): Promise<void>;
}

const sessions = (tasks: readonly RealTask[]): number =>
  tasks.reduce((a, t) => a + t.runs.reduce((b, run) => b + 1 + run.twins, 0), 0);

/** `say` hears about progress now and then. */
export function realPool(workers: number, root: string, say?: (line: string) => void): RealPool {
  const threads = Math.max(1, Math.min(workers, availableParallelism()));
  const pool = new Piscina({
    filename: new URL('./newsRealWorker.ts', import.meta.url).href,
    minThreads: threads,
    maxThreads: threads,
    idleTimeout: 30_000,
  });
  return {
    exec: async (tasks) => {
      // One batch is one reader's tasks for one day: a worker then loads that day once.
      const batches: { from: number; tasks: RealTask[] }[] = [];
      tasks.forEach((t, i) => {
        const last = batches[batches.length - 1];
        if (last && last.tasks[0]!.date === t.date) last.tasks.push(t);
        else batches.push({ from: i, tasks: [t] });
      });
      const out = new Array<RealOutcome[]>(tasks.length);
      const total = sessions(tasks);
      const started = performance.now();
      let done = 0;
      let told = started;
      await Promise.all(
        batches.map(async (b) => {
          const res = (await pool.run({ root, tasks: b.tasks })) as RealOutcome[][];
          res.forEach((r, k) => {
            out[b.from + k] = r;
          });
          done += sessions(b.tasks);
          if (say && performance.now() - told > 15_000) {
            told = performance.now();
            say(
              `    ${done.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} sessions, ${Math.round((told - started) / 1000)} s`,
            );
          }
        }),
      );
      return out;
    },
    close: () => pool.destroy(),
  };
}
