/**
 * What the Competitive screen and the pit both do: ask the service where things stand, and put a day
 * of a ranked match in the pit to be watched.
 */
import type { LadderState, MatchResult } from '@tb/ladder';
import { simFailure, simWorker } from '../sim/client.ts';
import { useStore } from '../store.ts';
import { failureText, getState } from './api.ts';
import { daysOf } from './words.ts';

let asked = 0;

/**
 * Ask the service for its state and keep the answer in the store. When it cannot be reached, or will
 * not answer, the store keeps the sentence to show in its place. Of several calls under way, only
 * the last one asked is kept.
 */
export async function refreshLadder(): Promise<LadderState | null> {
  asked += 1;
  const mine = asked;
  try {
    const state = await getState();
    if (mine === asked) useStore.getState().setLadder(state);
    return state;
  } catch (err) {
    if (mine === asked) useStore.getState().setLadder(null, failureText(err));
    return null;
  }
}

/**
 * Watch one day of a ranked match in the pit: the player's fund as it played, with the other fund
 * trading beside it under its own name. It is the run in which the player's fund was seated first,
 * so its closing scores are that run's. No stars are checked, and the campaign is not touched.
 *
 * When the day cannot be replayed, nothing changes on screen and the answer is why, as a sentence to
 * show beside the button that asked: pressing it again tries again. Null when the day is in the pit.
 */
export async function watchDay(result: MatchResult, day: number): Promise<string | null> {
  const at = daysOf(result.legs).find((d) => d.n === day);
  if (!at) return null;
  let run: Awaited<ReturnType<ReturnType<typeof simWorker>['pit']>>;
  try {
    run = await simWorker().pit(result.levelId, result.replay.you, at.variant, [
      { name: result.them.name, loadout: result.replay.them },
    ]);
  } catch (err) {
    return `Day ${day} of the match could not be put in the pit. ${simFailure(err)} Press the button to try again.`;
  }
  const s = useStore.getState();
  s.watchRanked(run, { result, day });
  s.go('arena');
  return null;
}
