import { type Remote, wrap } from 'comlink';
import type { SimApi } from './worker.ts';

let sim: Remote<SimApi> | null = null;
let lab: Remote<SimApi> | null = null;

function spawn(): Remote<SimApi> {
  return wrap<SimApi>(new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }));
}

/** The shared simulation worker for runs, stars and A/B tests (created on first use). */
export function simWorker(): Remote<SimApi> {
  sim ??= spawn();
  return sim;
}

/**
 * A second, separate instance of the same worker for background profiles, so a Run
 * click never waits behind one. It keeps its own profile cache.
 */
export function labWorker(): Remote<SimApi> {
  lab ??= spawn();
  return lab;
}
