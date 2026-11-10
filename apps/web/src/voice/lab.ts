/**
 * The voice lab's state: a temporary, dev-only way to audition the narrator.
 *
 * A take (voice, speed, delivery, direction) changes what Inworld is asked for,
 * so the narrator fetches those lines from the dev server's lab instead of the
 * committed clips (see scripts/voice-lab.ts). The studio mix (warmth, room, the
 * breath between lines) is applied as the voice plays and never re-records.
 *
 * In a build the lab does not exist: the narrator plays the committed clips
 * through the committed studio mix.
 */
import { type Clip, clipHash, STUDIO, type Studio, sameTake, type Take, VOICE } from './lines.ts';
import manifest from './manifest.json';

const CLIPS: Record<string, Clip | undefined> = manifest;
const KEY = 'tickerbots/voice-lab';
export const LAB = import.meta.env.DEV;

export interface LabState {
  take: Take;
  studio: Studio;
  /** Takes the lab is still making. */
  busy: number;
  /** How Inworld read the last line it made, when reasoning was on. */
  reading: { id: string; text: string } | null;
  error: string | null;
}

let state: LabState = { ...stored(), busy: 0, reading: null, error: null };
const listeners = new Set<() => void>();

function stored(): { take: Take; studio: Studio } {
  const fallback = { take: VOICE, studio: STUDIO };
  if (!LAB) return fallback;
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? 'null') as {
      take?: Partial<Take>;
      studio?: Partial<Studio>;
    } | null;
    return { take: { ...VOICE, ...raw?.take }, studio: { ...STUDIO, ...raw?.studio } };
  } catch {
    return fallback;
  }
}

function set(patch: Partial<LabState>): void {
  state = { ...state, ...patch };
  if ('take' in patch || 'studio' in patch) {
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify({ take: state.take, studio: state.studio }));
    } catch {
      // Without storage the settings last for this visit.
    }
  }
  for (const l of listeners) l();
}

export function labState(): LabState {
  return state;
}

export function subscribeLab(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function setTake(patch: Partial<Take>): void {
  set({ take: { ...state.take, ...patch }, error: null });
}

export function setStudio(patch: Partial<Studio>): void {
  set({ studio: { ...state.studio, ...patch } });
}

/** Back to what the committed clips were recorded with. */
export function resetLab(): void {
  set({ take: VOICE, studio: STUDIO, error: null, reading: null });
}

/** The take differs from the committed one. */
export function labTakeActive(): boolean {
  return LAB && !sameTake(state.take, VOICE);
}

/**
 * Where to fetch a line from the lab, or null to use the committed clip. A line
 * whose clip is out of date (the take was saved but not yet committed) comes
 * from the lab too, so what plays is always what `npm run voice` will commit.
 */
export function labUrl(id: string): string | null {
  if (!LAB) return null;
  if (!labTakeActive() && CLIPS[id]?.hash === clipHash(id)) return null;
  return `/voice-lab/take?id=${encodeURIComponent(id)}&take=${encodeURIComponent(JSON.stringify(state.take))}`;
}

export function labBusy(delta: number): void {
  set({ busy: Math.max(0, state.busy + delta) });
}

export function labHeard(id: string, reading: string | null, error: string | null = null): void {
  set({ ...(reading ? { reading: { id, text: reading } } : {}), error });
}

/** Write the current take and mix to voice.json, ready for `npm run voice`. */
export async function saveLab(): Promise<void> {
  const res = await fetch('/voice-lab/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ take: state.take, studio: state.studio }),
  });
  if (!res.ok) throw new Error(await res.text());
}
