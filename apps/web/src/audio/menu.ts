/**
 * The menu piece: floating and beatless, for the workshop, the Academy and the tour.
 *
 * 84 BPM on paper, but nothing marks the beat: a wide pad changes chord every four
 * bars, a sub swells under it, a few bell notes fall where the plan drops them, and
 * now and then a slow arp or a high shimmer drifts through. A seeded plan re-rolls
 * every four chords (progression, bell motifs, which chords get the arp), so it does
 * not settle into a loop.
 */
import { CHORDS, type Chord, hash, type Kit, pick, rng, type Score, tone } from './kit.ts';

const BPM = 84;
const STEP = 60 / BPM / 4;
const BAR = 16;
const CHORD = 4 * BAR;
const PHRASE = 4 * CHORD;

/** Dotted-8th echoes for this tempo. */
export const MENU_DELAY = 3 * STEP;

const C = CHORDS;
const PROGRESSIONS: readonly (readonly Chord[])[] = [
  [C.Dmaj9, C.Dlyd, C.Bm11, C.Aadd9],
  [C.Dmaj9, C.Fsm11, C.Esus, C.Dlyd],
  [C.Bm11, C.Dmaj9, C.AoverCs, C.Esus],
  [C.Dmaj9, C.Bm11, C.Aadd9, C.Esus],
];

/** Where bell notes may fall in a four-bar chord (16th positions): sparse, off the obvious beats. */
const BELL_SHAPES: readonly (readonly number[])[] = [
  [8, 20, 40],
  [0, 12, 24, 44],
  [16, 22, 48],
  [4, 36, 42, 52],
  [24, 56],
  [8, 14, 32, 38],
  [12, 28, 34],
];

/** Arp rhythms as 8th-note slots in a bar; the gaps let the echoes answer. */
const ARP_RHYTHMS: readonly (readonly number[])[] = [
  [0, 2, 3, 5, 6],
  [0, 1, 3, 4, 6],
  [0, 3, 4, 6, 7],
  [0, 2, 4, 5, 7],
  [0, 3, 6],
];

const ARP_CYCLES: readonly (readonly number[])[] = [
  [0, 2, 4, 2],
  [0, 1, 2, 4, 3, 2],
  [4, 2, 3, 1],
  [0, 2, 1, 3, 2, 4],
  [2, 4, 5, 4],
  [0, 4, 2, 5, 3],
];

interface Bell {
  at: number;
  midi: number;
  vel: number;
}

interface ChordPlan {
  chord: Chord;
  bells: Bell[];
  arp: { rhythm: readonly number[]; cycle: readonly number[] } | null;
  shimmer: boolean;
  wind: boolean;
}

function planPhrase(
  seed: number,
  phrase: number,
  intro: boolean,
  avoid: number,
): { prog: number; chords: ChordPlan[] } {
  const r = rng(hash(seed, 11, phrase));
  let prog = Math.floor(r() * PROGRESSIONS.length);
  if (prog === avoid) prog = (prog + 1) % PROGRESSIONS.length;
  const chords = PROGRESSIONS[prog]!.map((chord, k): ChordPlan => {
    const first = intro && k === 0;
    const bells: Bell[] = [];
    if (r() < 0.75) {
      // A short walk over the chord's tones: steps and small leaps, softer as it trails off.
      let idx = 2 + Math.floor(r() * 4);
      for (const [n, at] of pick(r, BELL_SHAPES).entries()) {
        if (!(first && at < 2 * BAR))
          bells.push({ at, midi: tone(chord, idx), vel: 0.85 - 0.12 * n - 0.15 * r() });
        idx = Math.min(8, Math.max(0, idx + pick(r, [-2, -1, -1, 1, 1, 2])));
      }
    }
    const arp = !first && r() < 0.5 ? { rhythm: pick(r, ARP_RHYTHMS), cycle: pick(r, ARP_CYCLES) } : null;
    return { chord, bells, arp, shimmer: arp === null && r() < 0.6, wind: !first && r() < 0.45 };
  });
  return { prog, chords };
}

export class MenuScore implements Score {
  readonly stepLen = STEP;
  private readonly kit: Kit;
  private readonly seed: number;
  private plan: ChordPlan[] | null = null;
  private planPhrase = -1;
  private introPhrase = 0;
  private lastProg = -1;
  private arpCount = 0;
  private resyncDue = false;
  private padUntil = 0;

  constructor(kit: Kit, seed: number) {
    this.kit = kit;
    this.seed = seed;
  }

  /** Come back in on the next chord change. */
  entry(from: number): number {
    return Math.ceil(from / CHORD) * CHORD;
  }

  begin(step: number, _at: number): void {
    this.introPhrase = Math.floor(step / PHRASE);
    this.planPhrase = -1;
    this.resyncDue = false;
  }

  resync(): void {
    this.resyncDue = true;
  }

  step(i: number, t: number, earliest: number): void {
    const phrase = Math.floor(i / PHRASE);
    if (!this.plan || phrase !== this.planPhrase) {
      const made = planPhrase(this.seed, phrase, phrase === this.introPhrase, this.lastProg);
      this.plan = made.chords;
      this.lastProg = made.prog;
      this.planPhrase = phrase;
    }
    const s = i % PHRASE;
    const c = s % CHORD;
    const b = c % BAR;
    const plan = this.plan[Math.floor(s / CHORD)]!;
    const { chord } = plan;
    const resync = this.resyncDue;
    this.resyncDue = false;
    const play = t >= earliest;
    const start = Math.max(t, earliest);
    const chordEnd = t + (CHORD - c) * STEP;
    const kit = this.kit;

    // Pad, sub and shimmer are long and soft-edged: after a stall they come in late rather than not at all.
    if (c === 0 || (resync && this.padUntil < chordEnd - 0.01)) {
      this.padUntil = chordEnd;
      kit.pad(start, chordEnd, chord.pad, 1, c === 0 ? undefined : 1.2);
      kit.sub(start, chordEnd, chord.root, 0.75, 2.5);
    }
    if (plan.shimmer && c === BAR)
      kit.shimmer(start, chordEnd - BAR * STEP * 0.25, [tone(chord, 2) + 12, tone(chord, 4) + 12]);

    if (plan.wind && c === 0) kit.wind(start, chordEnd, 2600 + 900 * (phrase % 3));

    if (!play) return;
    for (const bell of plan.bells) if (bell.at === c) kit.bell(t, bell.midi, bell.vel, 1.5);

    if (c === 0) this.arpCount = 0;
    if (plan.arp && b % 2 === 0 && plan.arp.rhythm.includes(b / 2)) {
      const { cycle } = plan.arp;
      const midi = tone(chord, cycle[this.arpCount % cycle.length]!);
      this.arpCount++;
      // The arp drifts in over the first bar and thins out over the last.
      const swell = Math.min(1, (c + 6) / 22, (CHORD - c) / 18);
      kit.pluck(t, midi, 0.7 * swell * (b % 8 === 0 ? 1 : 0.8), 0.75, 0.26);
    }
  }
}
