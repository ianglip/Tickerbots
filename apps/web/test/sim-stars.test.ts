/**
 * Checking a run's stars (src/sim/stars.ts) and replaying a day of a ranked match (src/ladder/play.ts)
 * when the simulation worker fails: each ends in a sentence the player can read, and can be asked again.
 */
import { LEVELS, type RunMetrics, type StarResult, starterLoadout } from '@tb/content';
import type { MatchResult } from '@tb/ladder';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RunView } from '../src/sim/types.ts';

const worker = vi.hoisted(() => ({
  stars: vi.fn(),
  pit: vi.fn(),
}));

vi.mock('../src/sim/client.ts', async (real) => ({
  ...(await real<typeof import('../src/sim/client.ts')>()),
  simWorker: () => worker,
}));

const { SimFailure } = await import('../src/sim/client.ts');
const { checkStars, checkStarsAgain } = await import('../src/sim/stars.ts');
const { watchDay } = await import('../src/ladder/play.ts');
const { useStore } = await import('../src/store.ts');

const EMPTY = useStore.getState();
const level = LEVELS[0]!;
const fund = starterLoadout(level);
const metrics = {} as RunMetrics;
const STARS: StarResult[] = level.stars.map((def, k) => ({ def, earned: k === 0, detail: 'as measured' }));
/** Let the promises a check waits on settle. */
const settle = () => new Promise((done) => setTimeout(done, 0));

beforeEach(() => {
  worker.stars.mockReset();
  worker.pit.mockReset();
  useStore.setState(EMPTY, true);
});

describe('checking a run’s stars', () => {
  it('keeps the stars when the check answers', async () => {
    worker.stars.mockResolvedValue({ stars: STARS, days: [] });
    useStore.getState().setRun({ levelId: level.id } as RunView);
    checkStars(level.id, fund, metrics);
    await settle();
    expect(worker.stars).toHaveBeenCalledWith(level.id, fund, metrics);
    expect(useStore.getState().runStars).toEqual(STARS);
    expect(useStore.getState().starsDown).toBeNull();
    expect(useStore.getState().progress[level.id]).toEqual([true, false, false]);
  });

  it('says why in a sentence when the check fails, and checks again when asked', async () => {
    worker.stars.mockRejectedValueOnce(new SimFailure('The worker stopped answering, so it was stopped.'));
    useStore.getState().setRun({ levelId: level.id } as RunView);
    checkStars(level.id, fund, metrics);
    await settle();
    expect(useStore.getState().runStars).toBeNull();
    expect(useStore.getState().starsDown).toBe('The worker stopped answering, so it was stopped.');

    // "Check again": the same check is asked once more, and while it is out nothing says it failed.
    worker.stars.mockResolvedValue({ stars: STARS, days: [] });
    checkStarsAgain();
    expect(useStore.getState().starsDown).toBeNull();
    await settle();
    expect(worker.stars).toHaveBeenCalledTimes(2);
    expect(worker.stars).toHaveBeenLastCalledWith(level.id, fund, metrics);
    expect(useStore.getState().runStars).toEqual(STARS);
    expect(useStore.getState().starsDown).toBeNull();
  });

  it('does not let an earlier check that failed late spoil a later one', async () => {
    let failFirst: (err: Error) => void = () => {};
    worker.stars.mockReturnValueOnce(
      new Promise((_, reject) => {
        failFirst = reject;
      }),
    );
    worker.stars.mockResolvedValue({ stars: STARS, days: [] });
    useStore.getState().setRun({ levelId: level.id } as RunView);
    checkStars(level.id, fund, metrics);
    checkStars(level.id, fund, metrics);
    await settle();
    failFirst(new Error('the first one, late'));
    await settle();
    expect(useStore.getState().starsDown).toBeNull();
    expect(useStore.getState().runStars).toEqual(STARS);
  });

  it('forgets a failure when another session is put in the pit', () => {
    useStore.getState().setStarsDown('It failed.');
    useStore.getState().setRun({ levelId: level.id } as RunView);
    expect(useStore.getState().starsDown).toBeNull();
  });
});

describe('watching a day of a ranked match', () => {
  const result = {
    levelId: level.id,
    legs: [{ variant: 70_000, home: true, youUsd: 1, themUsd: 0 }],
    replay: { you: fund, them: fund },
    them: { name: 'Rival' },
  } as unknown as MatchResult;

  it('puts the day in the pit, and says nothing', async () => {
    const run = { levelId: level.id } as RunView;
    worker.pit.mockResolvedValue(run);
    expect(await watchDay(result, 1)).toBeNull();
    expect(useStore.getState().screen).toBe('arena');
    expect(useStore.getState().ranked).toEqual({ result, day: 1 });
  });

  it('says why in a sentence when the day cannot be replayed, and changes nothing', async () => {
    worker.pit.mockRejectedValue(new Error('no such level'));
    expect(await watchDay(result, 1)).toBe(
      'Day 1 of the match could not be put in the pit. The session stopped with an error: no such level. Press the button to try again.',
    );
    expect(useStore.getState().screen).toBe('home');
    expect(useStore.getState().ranked).toBeNull();
    // A day the match does not have is nothing to say.
    expect(await watchDay(result, 9)).toBeNull();
  });
});
