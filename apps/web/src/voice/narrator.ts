/**
 * The narrator: plays the recorded lines (see lines.ts) one after another. A new
 * `say` replaces whatever was being said, so the voice always talks about what is
 * on screen now. A walkthrough adds its beats with `cue`, which reports when each
 * line starts and ends, so the cursor moves with the words. Lines with no
 * recording are skipped: the captions are the transcript, so nothing is lost.
 *
 * Browsers refuse sound before the first click or key press. A line refused that
 * way waits for that first gesture and then plays, unless something newer has
 * been asked for by then.
 */
import type { Clip } from './lines.ts';
import manifest from './manifest.json';

const CLIPS: Record<string, Clip | undefined> = manifest;
const KEY = 'tickerbots/voice';
/** A line the first gesture just unblocked is allowed to finish if the same gesture asks for the next. */
const GRACE_MS = 600;

export interface VoiceState {
  /** The player's choice: narration on or off. */
  on: boolean;
  /** A line is playing right now (the music ducks under it). */
  speaking: boolean;
}

let state: VoiceState = { on: readPref(), speaking: false };
const listeners = new Set<() => void>();
let audio: HTMLAudioElement | null = null;
/** A line to say, and who to tell when it starts and when it is over. */
interface Item {
  id: string;
  started?: () => void;
  over?: () => void;
}

let queue: Item[] = [];
let current: Item | null = null;
/** The current line is waiting for a first gesture. */
let blocked = false;
let unblockedAt = Number.NEGATIVE_INFINITY;

function readPref(): boolean {
  try {
    return globalThis.localStorage?.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

function set(patch: Partial<VoiceState>): void {
  const next = { ...state, ...patch };
  if (next.on === state.on && next.speaking === state.speaking) return;
  state = next;
  for (const l of listeners) l();
}

export function voiceState(): VoiceState {
  return state;
}

export function subscribeVoice(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

function player(): HTMLAudioElement {
  if (!audio) {
    audio = new Audio();
    audio.preload = 'auto';
    audio.addEventListener('playing', () => {
      current?.started?.();
      set({ speaking: true });
    });
    audio.addEventListener('ended', advance);
    audio.addEventListener('error', advance);
  }
  return audio;
}

function onGesture(): void {
  window.removeEventListener('pointerdown', onGesture, true);
  window.removeEventListener('keydown', onGesture, true);
  if (!blocked || current === null) return;
  blocked = false;
  unblockedAt = performance.now();
  player()
    .play()
    .catch(() => advance());
}

/** Nobody waits on a line that is over, cut or never going to play. */
function release(item: Item | null): void {
  item?.started?.();
  item?.over?.();
}

function advance(): void {
  release(current);
  current = null;
  const item = queue.shift();
  if (!item) {
    blocked = false;
    set({ speaking: false });
    return;
  }
  const clip = CLIPS[item.id];
  if (!clip) {
    release(item);
    advance();
    return;
  }
  current = item;
  blocked = false;
  const a = player();
  a.src = `${import.meta.env.BASE_URL}voice/${clip.file}`;
  a.play().catch((e: unknown) => {
    if (current !== item) return;
    if (e instanceof DOMException && e.name === 'NotAllowedError') {
      blocked = true;
      // It will play on the first gesture, but nothing should stand still until then.
      release(item);
      set({ speaking: false });
      window.addEventListener('pointerdown', onGesture, true);
      window.addEventListener('keydown', onGesture, true);
    } else if (!(e instanceof DOMException && e.name === 'AbortError')) {
      advance();
    }
  });
}

/**
 * Say these lines in order, instead of whatever was being said.
 * @param patient let a line that the same click just unblocked finish first
 */
export function say(ids: string[], patient = false): void {
  if (!state.on || typeof Audio === 'undefined') return;
  const dropped = queue;
  queue = ids.filter((id) => CLIPS[id]).map((id) => ({ id }));
  for (const item of dropped) release(item);
  if (patient && current !== null && !blocked && performance.now() - unblockedAt < GRACE_MS) return;
  if (queue.length === 0) {
    hush();
    return;
  }
  audio?.pause();
  advance();
}

/** The moments a cued line starts and ends. Both have already passed when the line will not play. */
export interface Cue {
  start: Promise<void>;
  end: Promise<void>;
}

const PASSED = Promise.resolve();

/** Say this line after whatever is being said, and report when it starts and when it is over. */
export function cue(id: string): Cue {
  if (!state.on || typeof Audio === 'undefined' || !CLIPS[id] || blocked)
    return { start: PASSED, end: PASSED };
  const item: Item = { id };
  const start = new Promise<void>((resolve) => {
    item.started = resolve;
  });
  const end = new Promise<void>((resolve) => {
    item.over = resolve;
  });
  queue.push(item);
  if (current === null) advance();
  return { start, end };
}

/** Settles once everything asked for so far has been said, or cut. */
export function spoken(): Promise<void> {
  const last = queue[queue.length - 1] ?? current;
  if (!last || blocked) return PASSED;
  return new Promise<void>((resolve) => {
    const over = last.over;
    last.over = () => {
      over?.();
      resolve();
    };
  });
}

function hush(): void {
  const dropped = [current, ...queue];
  queue = [];
  current = null;
  blocked = false;
  for (const item of dropped) release(item);
  audio?.pause();
  set({ speaking: false });
}

/** Stop talking. */
export function stopVoice(): void {
  hush();
}

export function setVoiceOn(on: boolean): void {
  try {
    globalThis.localStorage?.setItem(KEY, on ? 'on' : 'off');
  } catch {
    // Private windows may refuse storage; the choice then lasts for this visit.
  }
  if (!on) hush();
  set({ on });
}
