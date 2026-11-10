/**
 * The music's on/off switch and volume, shared by every control that shows them
 * (the top bar, the main menu and the options menu), so they never disagree.
 */
import { useSyncExternalStore } from 'react';
import { useStore } from '../store.ts';
import { getMusic } from './music.ts';
import { clampVolume, loadVolume, saveVolume } from './prefs.ts';

let volume = loadVolume();
const listeners = new Set<() => void>();

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function setVolume(v: unknown): void {
  volume = clampVolume(v);
  getMusic().setVolume(volume);
  saveVolume(volume);
  for (const l of listeners) l();
}

export function useVolume(): number {
  return useSyncExternalStore(subscribe, () => volume);
}

export function setMusicOn(on: boolean): void {
  useStore.getState().setMusicMuted(!on);
  const music = getMusic();
  if (on) void music.start();
  else music.stop();
}
