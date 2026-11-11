/// <reference lib="webworker" />
/**
 * Simulation worker: exposes ./compute.ts over comlink so the UI thread never
 * stalls. client.ts runs two instances of this script: one for Run clicks, stars
 * and A/B tests, and one for background profiles.
 *
 * Every call first gathers the readings a language-model reader needs for the days
 * it is about to play (readings.ts). A desk without such a reader waits for nothing.
 */
import type { Guest, RunMetrics } from '@tb/content';
import { expose } from 'comlink';
import { type Entry, level, profile, run, SUITE_FIRST, stars, suite } from './compute.ts';
import { gather } from './readings.ts';
import type { Profile, RunView, StarsResult, SuiteResult } from './types.ts';

const range = (from: number, n: number) => Array.from({ length: n }, (_, k) => from + k);

const api = {
  /** The shown window, following the bot in `focus`. */
  async run(levelId: string, entry: Entry, focus = 0): Promise<RunView> {
    const read = await gather(levelId, entry, [0]);
    const view = run(levelId, entry, focus, read.at(0));
    if (view.desk) view.desk.error = read.error;
    return view;
  },
  /**
   * Any practice day, with other players' funds in the pit beside the player's own: a day of a ranked
   * match, or a session to show. No language model is asked: such a reader says nothing here.
   */
  async pit(levelId: string, entry: Entry, variant = 0, guests: Guest[] = [], focus = 0): Promise<RunView> {
    return run(levelId, entry, focus, undefined, { variant, guests });
  },
  async stars(levelId: string, entry: Entry, metrics: RunMetrics): Promise<StarsResult> {
    const read = await gather(levelId, entry, range(1, level(levelId).hiddenWindows));
    return stars(levelId, entry, metrics, read.at);
  },
  async suite(levelId: string, a: Entry, b: Entry, windows = 20): Promise<SuiteResult> {
    const days = range(SUITE_FIRST, windows);
    const readA = await gather(levelId, a, days);
    const readB = await gather(levelId, b, days);
    return suite(levelId, a, b, windows, readA.at, readB.at);
  },
  async profile(
    levelId: string,
    entry: Entry,
    windows = 20,
    first = SUITE_FIRST,
    focus = 0,
  ): Promise<Profile> {
    const read = await gather(levelId, entry, [0, ...range(first, windows)]);
    return profile(levelId, entry, windows, first, focus, read.at);
  },
};

export type SimApi = typeof api;
expose(api);
