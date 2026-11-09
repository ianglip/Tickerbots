/// <reference lib="webworker" />
/**
 * Simulation worker: exposes ./compute.ts over comlink so the UI thread never
 * stalls. client.ts runs two instances of this script: one for Run clicks, stars
 * and A/B tests, and one for background profiles.
 */
import { expose } from 'comlink';
import { profile, run, stars, suite } from './compute.ts';

const api = { run, stars, suite, profile };

export type SimApi = typeof api;
expose(api);
