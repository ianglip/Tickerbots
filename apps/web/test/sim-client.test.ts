/**
 * The page's link to the simulation worker (src/sim/client.ts): a worker that dies, by failing to load,
 * by throwing outside a call or by going silent, fails every call that was waiting on it with a sentence
 * the player can read, and the next call starts a fresh one. The worker is stood in for by a message
 * channel with the real comlink on both ends.
 */
import { expose } from 'comlink';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { link, SimFailure, simFailure, type WorkerLike } from '../src/sim/client.ts';

interface Api {
  double(n: number): Promise<number>;
  slow(n: number): Promise<number>;
  run(levelId: string, fund: unknown): Promise<string>;
  broken(): Promise<number>;
}

/** Workers made so far, each with whether it was stopped. */
interface Made {
  worker: WorkerLike;
  stopped: boolean;
}

const open: (() => void)[] = [];

/** A worker that answers: the far end of a message channel, with the functions below exposed on it. */
function answering(made: Made[]): () => WorkerLike {
  return () => {
    const { port1, port2 } = new MessageChannel();
    expose(
      {
        double: (n: number) => n * 2,
        // Answers when the test lets it.
        slow: (n: number) => new Promise<number>((done) => setTimeout(() => done(n), 50)),
        run: (levelId: string) => `ran ${levelId}`,
        broken: () => {
          throw new Error('missing node "n3"');
        },
      },
      port1 as unknown as WorkerLike,
    );
    const worker = port2 as unknown as WorkerLike;
    const entry: Made = { worker, stopped: false };
    const close = () => {
      port1.close();
      port2.close();
    };
    worker.terminate = () => {
      entry.stopped = true;
      close();
    };
    open.push(close);
    made.push(entry);
    return worker;
  };
}

/** A worker that takes every message and never says a word. */
function silent(made: Made[]): () => WorkerLike {
  return () => {
    const target = new EventTarget() as unknown as WorkerLike;
    const entry: Made = { worker: target, stopped: false };
    target.postMessage = () => {};
    target.terminate = () => {
      entry.stopped = true;
    };
    made.push(entry);
    return target;
  };
}

const errorEvent = (message?: string) => Object.assign(new Event('error'), message ? { message } : {});
const dispatch = (w: WorkerLike, e: Event) => (w as unknown as EventTarget).dispatchEvent(e);

afterEach(() => {
  vi.useRealTimers();
  for (const close of open.splice(0)) close();
});

describe('the link to the simulation worker', () => {
  it('starts the worker at the first call, and hands every call through', async () => {
    const made: Made[] = [];
    const sim = link<Api>(answering(made));
    expect(made).toHaveLength(0);
    expect(await sim.double(21)).toBe(42);
    expect(await Promise.all([sim.double(1), sim.run('L3', {})])).toEqual([2, 'ran L3']);
    expect(made).toHaveLength(1);
    // It is not itself a promise: handing it on, or awaiting it, calls nothing.
    expect((sim as unknown as { then?: unknown }).then).toBeUndefined();
  });

  it('passes on what the simulation itself threw, and the worker lives on', async () => {
    const made: Made[] = [];
    const sim = link<Api>(answering(made));
    const err = await sim.broken().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(SimFailure);
    expect(simFailure(err)).toBe('The session stopped with an error: missing node "n3".');
    expect(await sim.double(4)).toBe(8);
    expect(made).toHaveLength(1);
    expect(made[0]!.stopped).toBe(false);
  });

  it('fails every waiting call in a sentence when the worker’s script cannot be loaded', async () => {
    const made: Made[] = [];
    const sim = link<Api>(answering(made));
    const waiting = [sim.slow(1), sim.slow(2)].map((p) => p.catch((e: unknown) => e));
    // The browser says only that it failed: an event with no message.
    dispatch(made[0]!.worker, errorEvent());
    const errs = await Promise.all(waiting);
    for (const err of errs) {
      expect(err).toBeInstanceOf(SimFailure);
      expect(simFailure(err)).toBe(
        'The part of the game that plays sessions could not be started. The game may have been updated since this page was opened: reload the page.',
      );
    }
    expect(made[0]!.stopped).toBe(true);

    // A worker that died is started afresh on the next call.
    expect(await sim.double(5)).toBe(10);
    expect(made).toHaveLength(2);
    expect(made[1]!.stopped).toBe(false);
  });

  it('says what the worker said when it threw outside any call', async () => {
    const made: Made[] = [];
    const sim = link<Api>(answering(made));
    const waiting = sim.slow(1).catch((e: unknown) => e);
    dispatch(made[0]!.worker, errorEvent('Uncaught RangeError: out of memory'));
    expect(simFailure(await waiting)).toBe(
      'The part of the game that plays sessions stopped with an error: Uncaught RangeError: out of memory.',
    );
    expect(made[0]!.stopped).toBe(true);
  });

  it('fails the call when an answer cannot be read', async () => {
    const made: Made[] = [];
    const sim = link<Api>(answering(made));
    const waiting = sim.slow(1).catch((e: unknown) => e);
    dispatch(made[0]!.worker, new Event('messageerror'));
    expect(simFailure(await waiting)).toBe(
      'The answer from the part of the game that plays sessions could not be read.',
    );
  });

  it('gives up on a worker that stops answering, and starts another at the next call', async () => {
    vi.useFakeTimers();
    const made: Made[] = [];
    const sim = link<Api>(silent(made), { beatMs: 1000, patienceMs: 5000, modelPatienceMs: 20_000 });
    let failed: unknown = null;
    void sim.double(1).catch((e: unknown) => {
      failed = e;
    });
    await vi.advanceTimersByTimeAsync(4999);
    expect(failed).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(failed).toBeInstanceOf(SimFailure);
    expect(simFailure(failed)).toBe(
      'The part of the game that plays sessions stopped answering, so it was stopped.',
    );
    expect(made[0]!.stopped).toBe(true);

    void sim.double(2).catch(() => {});
    expect(made).toHaveLength(2);
    // Nothing is waiting once a call has failed: no beat is left running for the dead worker.
    await vi.advanceTimersByTimeAsync(5000);
    expect(made[1]!.stopped).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('waits far longer while a language model is reading the news', async () => {
    vi.useFakeTimers();
    const made: Made[] = [];
    const sim = link<Api>(silent(made), { beatMs: 1000, patienceMs: 5000, modelPatienceMs: 20_000 });
    const fund = { bots: [], desk: { readers: [{ id: 'r1', model: 'llm' }] } };
    let failed: unknown = null;
    void sim.run('L10', fund).catch((e: unknown) => {
      failed = e;
    });
    await vi.advanceTimersByTimeAsync(19_999);
    expect(failed).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(failed).toBeInstanceOf(SimFailure);
  });

  it('every answer shows the worker is alive: a long queue of calls is not taken for silence', async () => {
    vi.useFakeTimers();
    const made: Made[] = [];
    const sim = link<Api>(answering(made), { beatMs: 20, patienceMs: 120 });
    // Ten calls of 50 ms each, answered one after another: longer in all than the link's patience.
    const all = Promise.all(Array.from({ length: 10 }, (_, k) => sim.slow(k)));
    await vi.advanceTimersByTimeAsync(600);
    vi.useRealTimers();
    expect(await all).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(made[0]!.stopped).toBe(false);
  });

  it('says so when the browser will not make a worker at all', async () => {
    const sim = link<Api>(() => {
      throw new Error('Workers are switched off');
    });
    const err = await sim.double(1).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SimFailure);
    expect(simFailure(err)).toMatch(/^The part of the game that plays sessions could not be started\./);
  });
});

describe('why a call failed, for the player', () => {
  it('is always a sentence', () => {
    expect(simFailure(new Error('no such level'))).toBe('The session stopped with an error: no such level.');
    expect(simFailure(new Error('It ended badly!'))).toBe(
      'The session stopped with an error: It ended badly!',
    );
    expect(simFailure(new Error(''))).toBe('The session stopped with an error, and did not say which.');
    expect(simFailure(undefined)).toBe('The session stopped with an error, and did not say which.');
    expect(simFailure(new SimFailure('The worker is gone.'))).toBe('The worker is gone.');
  });
});
