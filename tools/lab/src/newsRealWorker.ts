/** Pool worker for the news lab's real days: plays a batch of tasks and returns their outcomes in order. */
import { loadRealDate, playRealTask, type RealDay, type RealOutcome, type RealTask } from './newsReal.ts';

/** The day this worker loaded last. Tasks arrive a day at a time, and a day's frames are large. */
let held: { root: string; date: string; days: RealDay[] } | null = null;

export default function playBatch(job: { root: string; tasks: RealTask[] }): RealOutcome[][] {
  return job.tasks.map((task) => {
    if (!held || held.root !== job.root || held.date !== task.date)
      held = { root: job.root, date: task.date, days: loadRealDate(job.root, task.date) };
    const day = held.days.find((d) => d.symbol === task.symbol);
    if (!day) throw new Error(`no recorded day for ${task.symbol} on ${task.date}`);
    return playRealTask(day, task);
  });
}
