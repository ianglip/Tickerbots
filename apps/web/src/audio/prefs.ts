/**
 * The pure side of the music: which piece a screen gets, the volume curve, the
 * level-meter scale and the saved volume. No Web Audio in here, so it unit-tests in Node.
 */
import type { Screen } from '../store.ts';

/** `menu` floats (workshop, Academy, tour); `game` drives (the Pit and Live). */
export type Piece = 'menu' | 'game';

/** The tour always gets the menu piece, whatever screen it is drawn over. */
export function pieceFor(screen: Screen, tutorialOpen: boolean): Piece {
  if (tutorialOpen) return 'menu';
  return screen === 'arena' || screen === 'live' ? 'game' : 'menu';
}

export const VOLUME_MAX = 100;
export const DEFAULT_VOLUME = 70;
export const VOLUME_KEY = 'tickerbots/music-volume';

/** Any input to a whole number from 0 to 100 (the default when it is not a number at all). */
export function clampVolume(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : Number.NaN;
  if (!Number.isFinite(n)) return DEFAULT_VOLUME;
  return Math.round(Math.min(VOLUME_MAX, Math.max(0, n)));
}

/** Slider position to linear gain. Squared, so equal slider moves sound like equal loudness steps; 0 is silent. */
export function volumeGain(volume: number): number {
  const x = clampVolume(volume) / VOLUME_MAX;
  return x * x;
}

const METER_FLOOR_DB = -66;
const METER_CEIL_DB = -18;

/** RMS amplitude (0 to 1) to a meter position (0 to 1) on a decibel scale, so quiet passages still move it. */
export function meterLevel(rms: number): number {
  if (!(rms > 0)) return 0;
  const db = 20 * Math.log10(rms);
  return Math.min(1, Math.max(0, (db - METER_FLOOR_DB) / (METER_CEIL_DB - METER_FLOOR_DB)));
}

/** How many of `segments` are lit at `level`; any sound at all lights the first one. */
export function litSegments(level: number, segments: number): number {
  if (!(level > 0)) return 0;
  return Math.min(segments, Math.max(1, Math.round(level * segments)));
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function browserStore(): Store | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    // Storage can be blocked outright (private windows, sandboxed frames).
    return null;
  }
}

export function loadVolume(store: Store | null = browserStore()): number {
  try {
    const raw = store?.getItem(VOLUME_KEY);
    return raw == null ? DEFAULT_VOLUME : clampVolume(raw);
  } catch {
    return DEFAULT_VOLUME;
  }
}

export function saveVolume(volume: number, store: Store | null = browserStore()): void {
  try {
    store?.setItem(VOLUME_KEY, String(clampVolume(volume)));
  } catch {
    // Not saved: the volume still holds for this visit.
  }
}
