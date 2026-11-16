/**
 * The page's side of the simulation worker (worker.ts): two workers, started when first asked for, and
 * a link to each that never leaves a caller waiting for ever.
 *
 * A worker can die without a word to whoever asked it something: its script fails to load (a page
 * left open across an update asks for a file that is gone), it throws outside any call, or it stops
 * answering. The link hears of each, fails every call that was waiting with a sentence the player can
 * read (SimFailure), and stops the worker. The next call starts a fresh one.
 */
import { type Endpoint, type Remote, wrap } from 'comlink';
import type { SimApi } from './worker.ts';

/** A worker as the link sees it: something to talk to, to listen to, and to stop. */
export type WorkerLike = Endpoint & { terminate?(): void };

/** A call to the simulation that failed because the worker did. Its message is a sentence for the player. */
export class SimFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SimFailure';
  }
}

const NOT_STARTED =
  'The part of the game that plays sessions could not be started. The game may have been updated since this page was opened: reload the page.';
const NO_ANSWER = 'The part of the game that plays sessions stopped answering, so it was stopped.';
const BAD_ANSWER = 'The answer from the part of the game that plays sessions could not be read.';

const sentence = (text: string) => (/[.!?…]$/.test(text) ? text : `${text}.`);

/**
 * Why a call to the simulation failed, as a sentence for the player: the link's own sentence when the
 * worker died, and otherwise what the simulation itself said when it threw.
 */
export function simFailure(err: unknown): string {
  if (err instanceof SimFailure) return err.message;
  const said = (err as { message?: unknown } | null)?.message;
  return typeof said === 'string' && said.trim() !== ''
    ? `The session stopped with an error: ${sentence(said.trim())}`
    : 'The session stopped with an error, and did not say which.';
}

/** How often a link looks at whether its worker has answered anything. */
const BEAT_MS = 5_000;
/** A worker that has been asked something and says nothing for this long is taken for dead. */
const PATIENCE_MS = 60_000;
/** A language model reads the news over the network, a day at a time: that can be quiet for much longer. */
const MODEL_PATIENCE_MS = 600_000;

/** Whether a call waits on a language model: one of what it was given is a fund whose desk asks one. */
function asksModel(args: readonly unknown[]): boolean {
  return args.some((a) => {
    const readers = (a as { desk?: { readers?: unknown } } | null)?.desk?.readers;
    return Array.isArray(readers) && readers.some((r) => (r as { model?: unknown } | null)?.model === 'llm');
  });
}

export interface LinkOptions {
  beatMs?: number;
  patienceMs?: number;
  modelPatienceMs?: number;
}

/**
 * A link to a worker that `make` starts: the worker's own functions, each answering with a promise, as
 * comlink gives them. The worker is started at the first call, and again at the first call after it died.
 */
export function link<T>(make: () => WorkerLike, opts: LinkOptions = {}): Remote<T> {
  const beatMs = opts.beatMs ?? BEAT_MS;
  const patienceMs = opts.patienceMs ?? PATIENCE_MS;
  const modelPatienceMs = opts.modelPatienceMs ?? MODEL_PATIENCE_MS;
  let live: { api: Remote<T>; stop(): void } | null = null;
  /** The calls that are waiting for an answer: how to fail each, and whether it waits on a language model. */
  const waiting = new Map<(err: Error) => void, boolean>();
  /** Beats since the worker last said anything. Counted in beats, not by the clock, so that a page the
   *  browser put to sleep does not wake to find its worker "silent" for the whole of its nap. */
  let silent = 0;
  let beat: ReturnType<typeof setInterval> | null = null;

  const rest = () => {
    if (beat !== null) clearInterval(beat);
    beat = null;
  };
  const fail = (why: string) => {
    const was = live;
    live = null;
    rest();
    was?.stop();
    const err = new SimFailure(why);
    const calls = [...waiting.keys()];
    waiting.clear();
    for (const reject of calls) reject(err);
  };
  const listen = () => {
    silent = 0;
    if (beat !== null) return;
    beat = setInterval(() => {
      silent += 1;
      const patience = [...waiting.values()].some(Boolean) ? modelPatienceMs : patienceMs;
      if (silent * beatMs >= patience) fail(NO_ANSWER);
    }, beatMs);
  };

  const start = () => {
    const worker = make();
    const onError = (e: Event) => {
      const said = (e as ErrorEvent).message;
      fail(
        typeof said === 'string' && said.trim() !== ''
          ? `The part of the game that plays sessions stopped with an error: ${sentence(said.trim())}`
          : NOT_STARTED,
      );
    };
    const onUnread = () => fail(BAD_ANSWER);
    const onAnswer = () => {
      silent = 0;
    };
    worker.addEventListener('error', onError as EventListener);
    worker.addEventListener('messageerror', onUnread);
    worker.addEventListener('message', onAnswer);
    live = {
      api: wrap<T>(worker),
      stop() {
        worker.removeEventListener('error', onError as EventListener);
        worker.removeEventListener('messageerror', onUnread);
        worker.removeEventListener('message', onAnswer);
        worker.terminate?.();
      },
    };
    return live;
  };

  const call =
    (name: string) =>
    (...args: unknown[]): Promise<unknown> =>
      new Promise((resolve, reject) => {
        let at: { api: Remote<T> };
        try {
          at = live ?? start();
        } catch {
          // The browser would not even make the worker.
          reject(new SimFailure(NOT_STARTED));
          return;
        }
        waiting.set(reject, asksModel(args));
        listen();
        const done = () => {
          waiting.delete(reject);
          if (waiting.size === 0) rest();
        };
        (at.api as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[name]!(...args).then(
          (answer) => {
            done();
            resolve(answer);
          },
          (err: unknown) => {
            done();
            reject(err);
          },
        );
      });

  return new Proxy(
    {},
    {
      // Not a promise itself: asking it for `then` must not look like a call to the worker.
      get: (_, name) => (typeof name === 'string' && name !== 'then' ? call(name) : undefined),
    },
  ) as Remote<T>;
}

function spawn(): Remote<SimApi> {
  return link<SimApi>(() => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }));
}

let sim: Remote<SimApi> | null = null;
let lab: Remote<SimApi> | null = null;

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
