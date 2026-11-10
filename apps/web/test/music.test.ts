import { describe, expect, it } from 'vitest';
import {
  clampVolume,
  DEFAULT_VOLUME,
  litSegments,
  loadVolume,
  meterLevel,
  pieceFor,
  saveVolume,
  VOLUME_KEY,
  volumeGain,
} from '../src/audio/prefs.ts';

function fakeStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

describe('pieceFor', () => {
  it('gives the Pit and Live the driving piece', () => {
    expect(pieceFor('arena', false)).toBe('game');
    expect(pieceFor('live', false)).toBe('game');
  });

  it('gives every other screen the floating piece', () => {
    expect(pieceFor('workshop', false)).toBe('menu');
    expect(pieceFor('academy', false)).toBe('menu');
  });

  it('keeps the floating piece while the tour is open, whatever is underneath', () => {
    expect(pieceFor('arena', true)).toBe('menu');
    expect(pieceFor('live', true)).toBe('menu');
    expect(pieceFor('workshop', true)).toBe('menu');
  });
});

describe('volume', () => {
  it('clamps to whole numbers from 0 to 100', () => {
    expect(clampVolume(-5)).toBe(0);
    expect(clampVolume(140)).toBe(100);
    expect(clampVolume(42.6)).toBe(43);
    expect(clampVolume('35')).toBe(35);
  });

  it('falls back to the default for anything that is not a number', () => {
    for (const bad of [undefined, null, '', '  ', 'loud', Number.NaN, Number.POSITIVE_INFINITY, {}])
      expect(clampVolume(bad)).toBe(DEFAULT_VOLUME);
  });

  it('maps the slider to gain on a squared curve: silent at 0, unity at 100', () => {
    expect(volumeGain(0)).toBe(0);
    expect(volumeGain(100)).toBe(1);
    expect(volumeGain(50)).toBeCloseTo(0.25, 10);
    expect(volumeGain(250)).toBe(1);
    for (let v = 1; v <= 100; v++) expect(volumeGain(v)).toBeGreaterThan(volumeGain(v - 1));
  });

  it('loads the default when nothing is saved or storage is missing', () => {
    expect(loadVolume(fakeStore())).toBe(DEFAULT_VOLUME);
    expect(loadVolume(null)).toBe(DEFAULT_VOLUME);
    expect(loadVolume(fakeStore({ [VOLUME_KEY]: 'nonsense' }))).toBe(DEFAULT_VOLUME);
  });

  it('round-trips a saved volume, clamped', () => {
    const store = fakeStore();
    saveVolume(35, store);
    expect(store.data.get(VOLUME_KEY)).toBe('35');
    expect(loadVolume(store)).toBe(35);
    saveVolume(0, store);
    expect(loadVolume(store)).toBe(0);
    saveVolume(999, store);
    expect(loadVolume(store)).toBe(100);
  });

  it('survives storage that throws', () => {
    const broken = {
      getItem: (): string | null => {
        throw new Error('blocked');
      },
      setItem: (): void => {
        throw new Error('full');
      },
    };
    expect(loadVolume(broken)).toBe(DEFAULT_VOLUME);
    expect(() => saveVolume(50, broken)).not.toThrow();
  });
});

describe('level meter', () => {
  it('is empty for silence and full for a loud signal', () => {
    expect(meterLevel(0)).toBe(0);
    expect(meterLevel(Number.NaN)).toBe(0);
    expect(meterLevel(0.0001)).toBe(0);
    expect(meterLevel(1)).toBe(1);
  });

  it('rises with level on a decibel scale', () => {
    const quiet = meterLevel(0.01);
    const mid = meterLevel(0.05);
    const loud = meterLevel(0.2);
    expect(quiet).toBeGreaterThan(0);
    expect(mid).toBeGreaterThan(quiet);
    expect(loud).toBeGreaterThan(mid);
    expect(loud).toBeLessThanOrEqual(1);
    // Each halving of amplitude (6 dB) costs the same distance on the meter.
    expect(meterLevel(0.1) - meterLevel(0.05)).toBeCloseTo(meterLevel(0.05) - meterLevel(0.025), 10);
  });

  it('lights whole segments: none for silence, at least one for any sound', () => {
    expect(litSegments(0, 12)).toBe(0);
    expect(litSegments(0.001, 12)).toBe(1);
    expect(litSegments(0.5, 12)).toBe(6);
    expect(litSegments(1, 12)).toBe(12);
    expect(litSegments(3, 12)).toBe(12);
  });
});
