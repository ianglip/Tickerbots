/**
 * Checking a run's stars on the level's hidden days, after the run is in the pit. The check can fail,
 * as any call to the simulation worker can (client.ts): then the results say why in a sentence, and
 * "Check again" asks once more.
 */
import type { Loadout, RunMetrics } from '@tb/content';
import { useStore } from '../store.ts';
import { simFailure, simWorker } from './client.ts';

/** The last check asked for, to ask again. */
let last: (() => void) | null = null;
/** Counts the checks, so that an answer for an earlier one cannot fail a later one. */
let asked = 0;

/** Check the stars of the run that was just put in the pit, and keep the answer in the store. */
export function checkStars(levelId: string, loadout: Loadout, metrics: RunMetrics): void {
  const check = () => {
    asked += 1;
    const mine = asked;
    useStore.getState().setStarsDown(null);
    simWorker()
      .stars(levelId, loadout, metrics)
      .then(
        (r) => useStore.getState().setRunStars(r.stars, r.days),
        (err: unknown) => {
          if (mine === asked) useStore.getState().setStarsDown(simFailure(err));
        },
      );
  };
  last = check;
  check();
}

/** Ask again for the stars that could not be checked. */
export function checkStarsAgain(): void {
  last?.();
}
