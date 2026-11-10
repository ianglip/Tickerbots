/**
 * The narrator reads aloud, and only when asked. The screens say which recorded
 * lines (see lines.ts) go with what they show right now (`offer`); the speaker
 * button (ReadAloud.tsx) plays them with `readAloud`. When the screen moves on, a
 * new offer stops a reading that is about something no longer there. Lines with
 * no recording are skipped: the words on screen are the transcript.
 *
 * Lines play through Web Audio and the studio chain (studio.ts): each is fetched
 * and decoded as soon as it is queued, so the next one is ready before the last
 * ends; the dead air the model leaves around a line is trimmed and its level
 * matched; lines said back to back get one natural breath between them; and a
 * line that is cut off fades out instead of stopping dead.
 *
 * Browsers refuse sound before the first click or key press. A line refused that
 * way waits for that first gesture and then plays, unless something newer has
 * been asked for by then.
 */
import { labBusy, labHeard, labState, labUrl, subscribeLab } from './lab.ts';
import type { Clip } from './lines.ts';
import manifest from './manifest.json';
import { Chain, type Measured, measure } from './studio.ts';

const CLIPS: Record<string, Clip | undefined> = manifest;
/** How long a line that is cut off takes to fade, in seconds. */
const CUT_FADE = 0.03;
/** Decoded lines kept ready. The whole script is about fifty. */
const KEEP = 90;

export interface VoiceState {
  /** The lines that go with what is on screen now: what Read aloud plays. Empty when there are none. */
  lines: readonly string[];
  /** A line is playing right now (the music ducks under it). */
  speaking: boolean;
}

const NONE: readonly string[] = [];
let state: VoiceState = { lines: NONE, speaking: false };
const listeners = new Set<() => void>();

/** A line to say, and who to tell when it starts and when it is over. */
interface Item {
  id: string;
  started?: () => void;
  over?: () => void;
}

interface Ready {
  buffer: AudioBuffer;
  m: Measured;
}

let ctx: AudioContext | null = null;
let chain: Chain | null = null;
const ready = new Map<string, Promise<Ready | null>>();
let queue: Item[] = [];
let current: Item | null = null;
let sound: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
/** The breath before the next queued line. */
let gap = 0;
/** Bumped whenever what is being said changes, so a late decode cannot start a line nobody wants now. */
let turn = 0;
/** The current line is waiting for a first gesture. */
let blocked = false;

function set(patch: Partial<VoiceState>): void {
  const next = { ...state, ...patch };
  if (next.lines === state.lines && next.speaking === state.speaking) return;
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

const available = () => typeof AudioContext !== 'undefined' && typeof fetch !== 'undefined';

function context(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'playback' });
    chain = new Chain(ctx, labState().studio);
    subscribeLab(() => chain?.apply(labState().studio));
  }
  return ctx;
}

/** Where a line can be fetched from, best first: the lab's take, then the committed clip. */
function sources(id: string): string[] {
  const out: string[] = [];
  const lab = labUrl(id);
  if (lab) out.push(lab);
  const clip = CLIPS[id];
  if (clip) out.push(`${import.meta.env.BASE_URL}voice/${clip.file}`);
  return out;
}

const has = (id: string) => sources(id).length > 0;

async function load(id: string, urls: string[]): Promise<Ready | null> {
  for (const url of urls) {
    const lab = url.startsWith('/voice-lab/');
    if (lab) labBusy(1);
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error((await res.text()).slice(0, 200) || `HTTP ${res.status}`);
      if (lab) {
        const reading = res.headers.get('X-Take-Reading');
        labHeard(id, reading ? decodeURIComponent(reading) : null);
      }
      const buffer = await context().decodeAudioData(await res.arrayBuffer());
      return { buffer, m: measure(buffer) };
    } catch (e) {
      // A lab take that fails falls back to the committed clip.
      if (lab) labHeard(id, null, e instanceof Error ? e.message : String(e));
    } finally {
      if (lab) labBusy(-1);
    }
  }
  return null;
}

/** Fetch and decode a line now, so it is ready when its turn comes. */
function prepare(id: string): Promise<Ready | null> {
  const urls = sources(id);
  const key = urls[0];
  if (!key) return Promise.resolve(null);
  let p = ready.get(key);
  if (!p) {
    p = load(id, urls);
    ready.set(key, p);
    // A failure is not kept, so the line is tried again next time.
    void p.then((r) => {
      if (!r) ready.delete(key);
    });
    if (ready.size > KEEP) ready.delete(ready.keys().next().value!);
  }
  return p;
}

/** Get these lines ready ahead of time (the voice lab uses it to take every line at once). */
export function prepareLines(ids: string[]): void {
  if (!available()) return;
  for (const id of ids) void prepare(id);
}

/** Nobody waits on a line that is over, cut or never going to play. */
function release(item: Item | null): void {
  item?.started?.();
  item?.over?.();
}

/** Stop the sound now, with a short fade so it never clicks. */
function silence(): void {
  window.clearTimeout(gap);
  gap = 0;
  if (!sound || !ctx) return;
  const { src, gain } = sound;
  sound = null;
  src.onended = null;
  gain.gain.cancelScheduledValues(ctx.currentTime);
  gain.gain.setTargetAtTime(0, ctx.currentTime, CUT_FADE);
  src.stop(ctx.currentTime + CUT_FADE * 5);
}

function onGesture(): void {
  window.removeEventListener('pointerdown', onGesture, true);
  window.removeEventListener('keydown', onGesture, true);
  if (!blocked || current === null) return;
  blocked = false;
  void context().resume();
  begin(current);
}

function block(item: Item): void {
  blocked = true;
  // It will play on the first gesture, but nothing should stand still until then.
  release(item);
  set({ speaking: false });
  window.addEventListener('pointerdown', onGesture, true);
  window.addEventListener('keydown', onGesture, true);
}

/** Start this line once it is ready, unless something else has been asked for by then. */
function begin(item: Item): void {
  const mine = ++turn;
  void prepare(item.id).then((r) => {
    if (mine !== turn || current !== item) return;
    if (!r) {
      advance();
      return;
    }
    const c = context();
    if (c.state !== 'running') {
      // Before the first gesture the context cannot start: wait for one.
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive) {
        block(item);
        return;
      }
      void c.resume();
    }
    const src = c.createBufferSource();
    src.buffer = r.buffer;
    const gain = c.createGain();
    const t = c.currentTime + 0.01;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(r.m.gain, t + 0.012);
    src.connect(gain).connect(chain!.input);
    src.start(t, r.m.from, r.m.to - r.m.from);
    sound = { src, gain };
    src.onended = () => {
      if (sound?.src !== src) return;
      sound = null;
      finished();
    };
    item.started?.();
    set({ speaking: true });
  });
}

/** The line ended on its own: take a breath, then the next one. */
function finished(): void {
  release(current);
  current = null;
  if (queue.length === 0) {
    set({ speaking: false });
    return;
  }
  gap = window.setTimeout(() => {
    gap = 0;
    advance();
  }, labState().studio.gap);
}

function advance(): void {
  release(current);
  current = null;
  silence();
  const item = queue.shift();
  if (!item) {
    blocked = false;
    turn++;
    set({ speaking: false });
    return;
  }
  current = item;
  blocked = false;
  begin(item);
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * These lines go with what is on screen now: Read aloud plays them. A reading of
 * other lines stops, since what it was about has moved on.
 */
export function offer(ids: readonly string[]): void {
  const lines = available() ? ids.filter(has) : NONE;
  if (same(lines, state.lines)) return;
  if (state.speaking || current !== null) hush();
  set({ lines: lines.length ? lines : NONE });
}

/** Read the offered lines aloud from the start, or stop if they are being read. */
export function readAloud(): void {
  if (current !== null || gap !== 0) {
    hush();
    return;
  }
  sayNow(state.lines);
}

/** Say these lines in order, now, instead of whatever was being said (the voice lab auditions with it). */
export function sayNow(ids: readonly string[]): void {
  if (!available()) return;
  const dropped = queue;
  queue = ids.filter(has).map((id) => ({ id }));
  for (const item of dropped) release(item);
  for (const item of queue) void prepare(item.id);
  if (queue.length === 0) {
    hush();
    return;
  }
  advance();
}

function hush(): void {
  const dropped = [current, ...queue];
  queue = [];
  current = null;
  blocked = false;
  turn++;
  silence();
  for (const item of dropped) release(item);
  set({ speaking: false });
}

/** Stop talking, and offer nothing: the screen that offered the lines has closed. */
export function stopVoice(): void {
  hush();
  set({ lines: NONE });
}
