/**
 * The gameplay piece: the same sound world as the menus, but with somewhere to go.
 *
 * 104 BPM. Chords still move slowly (four bars each), but a soft four-on-the-floor
 * kick pumps the pad, the bass runs an 8th-note ostinato and the arp fills in to 16ths.
 * It is built from eight-bar sections that follow one another by seeded chance:
 *   rise   no kick yet: the arp and hats fill in, the filter opens, a noise sweep lifts
 *   drive  kick, bass, arp and brushed hats
 *   peak   drive plus a bell lead, a brush backbeat and a brighter pad
 *   break  drums and bass drop out: pad, bells and a thinned arp in the hall
 * Each section re-rolls its bass figure, arp riff, hat ghosts and lead, and the
 * progression changes every 32 bars, so it builds and breathes instead of looping.
 */
import {
  CHORDS,
  type Chord,
  clamp01,
  hash,
  type Kit,
  lerp,
  pick,
  rng,
  type Score,
  scaleStep,
  tone,
} from './kit.ts';

const BPM = 104;
const STEP = 60 / BPM / 4;
const BAR = 16;
const CHORD = 4 * BAR;
const SECTION = 2 * CHORD;
const CYCLE = 2 * SECTION;
/** Coming in from the menus, the piece enters on the last two bars of a rise: a short lift, then the drop. */
const PICKUP = 2 * BAR;

/** Dotted-8th echoes for this tempo. */
export const GAME_DELAY = 3 * STEP;

const C = CHORDS;
const PROGRESSIONS: readonly (readonly Chord[])[] = [
  [C.Bm11, C.Dmaj9, C.Aadd9, C.Esus],
  [C.Fsm11, C.Dmaj9, C.Aadd9, C.Eadd9],
  [C.Dmaj9, C.Eadd9, C.Fsm11, C.Dlyd],
  [C.Dmaj9, C.Bm11, C.Esus, C.Eadd9],
];

type Kind = 'rise' | 'drive' | 'peak' | 'break';

/** Bass figures: one bar of 8ths, in semitones above the root. */
const BASS: readonly (readonly number[])[] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 12, 0, 0, 0, 12],
  [0, 0, 12, 0, 0, 7, 0, 12],
  [0, 12, 0, 12, 0, 12, 0, 12],
  [0, 0, 7, 0, 0, 0, 12, 7],
];

/** The arp's backbone rhythms (16th positions in a bar); 3+3+2 shapes play against the dotted-8th echoes. */
const RHYTHMS: readonly (readonly number[])[] = [
  [0, 3, 6, 8, 11, 14],
  [0, 3, 6, 10, 12],
  [0, 4, 6, 8, 12, 14],
  [0, 3, 8, 11, 14],
  [0, 3, 6, 9, 12],
];

const CYCLES: readonly (readonly number[])[] = [
  [0, 2, 4, 2],
  [0, 1, 2, 3, 4, 3, 2, 1],
  [0, 2, 4, 5],
  [4, 2, 3, 1, 2, 0],
  [0, 4, 1, 3],
  [0, 2, 1, 3, 2, 4],
  [5, 4, 2, 4, 3, 1],
];

/** Lead rhythms: a two-bar call in 16th positions, answered in the next two bars. */
const LEADS: readonly (readonly number[])[] = [
  [0, 6, 12, 22],
  [4, 10, 16, 28],
  [0, 8, 14, 20, 26],
  [2, 12, 18],
  [0, 12, 16, 22],
];

interface Plan {
  kind: Kind;
  prev: Kind;
  next: Kind;
  bass: readonly number[];
  approach: boolean;
  /** Per step of the two-bar arp riff: 3 is the backbone, 2 the other 8ths, 1 the 16ths between, 0 a rest. */
  prio: number[];
  jump: boolean[];
  cycle: readonly number[];
  /** Ghost hat velocity per 16th (0 for none). */
  ghosts: number[];
  /** Lead notes for each of the section's two chords: position in the chord and tone index. */
  lead: { at: number; idx: number; vel: number }[][];
  /** Leave the last beat of the section empty. */
  gap: boolean;
}

function nextKind(kind: Kind, sinceBreak: number, r: number): Kind {
  if (kind === 'rise') return 'drive';
  if (kind === 'break') return r < 0.65 ? 'rise' : 'drive';
  if (sinceBreak >= 6) return 'break';
  const tired = sinceBreak >= 3;
  if (kind === 'drive') {
    if (tired) return r < 0.4 ? 'break' : r < 0.8 ? 'peak' : 'drive';
    return r < 0.55 ? 'peak' : 'drive';
  }
  if (tired) return r < 0.6 ? 'break' : 'drive';
  return r < 0.6 ? 'drive' : 'peak';
}

function makePlan(seed: number, section: number, kind: Kind, prev: Kind, sinceBreak: number): Plan {
  const r = rng(hash(seed, 22, section));
  const next = nextKind(kind, sinceBreak, r());
  const rhythmA = pick(r, RHYTHMS);
  const rhythmB = r() < 0.5 ? rhythmA : pick(r, RHYTHMS);
  const prio: number[] = [];
  const jump: boolean[] = [];
  for (let s = 0; s < 2 * BAR; s++) {
    const b = s % BAR;
    let p = 0;
    if ((s < BAR ? rhythmA : rhythmB).includes(b)) p = 3;
    else if (b % 2 === 0) p = 2;
    else if (r() < 0.55) p = 1;
    prio.push(p);
    jump.push(p === 3 && r() < 0.14);
  }
  const ghosts: number[] = [];
  for (let b = 0; b < BAR; b++) ghosts.push(b % 2 === 1 && r() < 0.3 ? 0.2 + 0.15 * r() : 0);
  const lead = [0, 1].map(() => {
    const shape = pick(r, LEADS);
    const notes: { at: number; idx: number; vel: number }[] = [];
    let idx = 1 + Math.floor(r() * 4);
    const answer = pick(r, [-1, 1, 2]);
    for (const half of [0, 1]) {
      for (const [n, at] of shape.entries()) {
        // The answer repeats the call's shape a step or two away and stops one note short.
        if (half === 1 && n === shape.length - 1) break;
        notes.push({
          at: at + half * 2 * BAR,
          idx: Math.max(0, idx + half * answer),
          vel: n === 0 ? 1 : 0.8,
        });
        if (half === 0) idx = Math.min(6, Math.max(0, idx + pick(r, [-2, -1, 1, 1, 2])));
      }
    }
    return notes;
  });
  return {
    kind,
    prev,
    next,
    bass: pick(r, BASS),
    approach: r() < 0.6,
    prio,
    jump,
    cycle: pick(r, CYCLES),
    ghosts,
    lead,
    gap: r() < 0.5,
  };
}

/** Resting pad cutoff (Hz) at the end of bar `bar` of a section. */
function cutoff(kind: Kind, bar: number): number {
  if (kind === 'rise') return lerp(800, 2600, (bar + 1) / 8);
  if (kind === 'drive') return 2000;
  if (kind === 'peak') return 3000;
  return 1300;
}

export class GameScore implements Score {
  readonly stepLen = STEP;
  private readonly kit: Kit;
  private readonly seed: number;
  private readonly order: number[];
  private plan: Plan | null = null;
  private planSection = -1;
  private sinceBreak = 0;
  private arpCount = 0;
  private resyncDue = false;
  private padUntil = 0;

  constructor(kit: Kit, seed: number) {
    this.kit = kit;
    this.seed = seed;
    // The progressions in a seeded order, so two visits rarely open on the same chords.
    const r = rng(hash(seed, 21));
    this.order = PROGRESSIONS.map((_, k) => k);
    for (let k = this.order.length - 1; k > 0; k--) {
      const j = Math.floor(r() * (k + 1));
      [this.order[k], this.order[j]] = [this.order[j]!, this.order[k]!];
    }
  }

  entry(from: number): number {
    return Math.ceil((from + PICKUP) / SECTION) * SECTION - PICKUP;
  }

  begin(step: number, at: number): void {
    const section = Math.floor(step / SECTION);
    this.sinceBreak = 0;
    this.plan = makePlan(this.seed, section, 'rise', 'break', 0);
    this.planSection = section;
    // Starting part-way through a chord: bring the long notes in now.
    this.resyncDue = step % CHORD !== 0;
    this.padUntil = 0;
    const bar = Math.floor((step % SECTION) / BAR);
    this.kit.padCut(bar === 0 ? 800 : cutoff('rise', bar - 1), at, true);
  }

  resync(): void {
    this.resyncDue = true;
  }

  private chordAt(i: number): Chord {
    const cycle = Math.floor(i / CYCLE);
    const prog = PROGRESSIONS[this.order[Math.floor(cycle / 2) % this.order.length]!]!;
    return prog[Math.floor((i % CYCLE) / CHORD)]!;
  }

  step(i: number, t: number, earliest: number): void {
    const section = Math.floor(i / SECTION);
    if (!this.plan || section !== this.planSection) {
      const prev: Kind = this.plan?.kind ?? 'break';
      const kind: Kind = this.plan?.next ?? 'rise';
      this.sinceBreak = kind === 'break' ? 0 : this.sinceBreak + 1;
      this.plan = makePlan(this.seed, section, kind, prev, this.sinceBreak);
      this.planSection = section;
    }
    const plan = this.plan;
    const { kind } = plan;
    const s = i % SECTION;
    const bar = Math.floor(s / BAR);
    const b = s % BAR;
    const c = s % CHORD;
    const chord = this.chordAt(i);
    const kit = this.kit;
    const resync = this.resyncDue;
    this.resyncDue = false;
    const play = t >= earliest;
    const start = Math.max(t, earliest);
    const chordEnd = t + (CHORD - c) * STEP;
    const beat = b % 4 === 0;
    const driving = kind === 'drive' || kind === 'peak';
    /** How far through the rise we are, 0 to 1 (1 everywhere else). */
    const lift = kind === 'rise' ? (bar + b / BAR) / 8 : 1;

    if (b === 0) kit.padCut(cutoff(kind, bar), t + BAR * STEP);

    // Long notes: pad and sub per chord. After a stall or a mid-chord entry they come in late rather than not at all.
    if (c === 0 || (resync && this.padUntil < chordEnd - 0.01)) {
      this.padUntil = chordEnd;
      kit.pad(start, chordEnd, chord.pad, kind === 'break' ? 1.1 : 0.9, c === 0 ? undefined : 0.5);
      kit.sub(start, chordEnd, chord.root, driving ? 0.55 : 0.8, driving ? 0.2 : 1.2);
    }
    if (!play) return;

    // Section edges: a falling wash on arrival, a rising sweep into whatever lifts next.
    if (s === 0 && (kind === 'break' || (driving && plan.prev !== 'drive'))) {
      kit.sweep(t, 3, 7000, 900, kind === 'break' ? 0.6 : 0.9);
      if (kind === 'break') kit.kick(t, 0.8);
    }
    const lifting =
      kind === 'rise' ||
      (plan.next === 'peak' && kind !== 'peak') ||
      (kind === 'break' && plan.next === 'drive');
    if (lifting && bar === 6 && b === 0) kit.sweep(t, 2 * BAR * STEP, 300, 5200, kind === 'rise' ? 1 : 0.7);

    // Kick and the pump it drives. The rise has a heartbeat on the bar and a ghost pump with no kick at all.
    const gapped = plan.gap && bar === 7 && b >= 12;
    if (beat && !gapped) {
      if (driving) {
        kit.kick(t, b === 0 ? 1 : 0.9);
        kit.duck(t, kind === 'peak' ? 0.5 : 0.42);
      } else if (kind === 'rise' && bar >= 4) {
        if (b === 0) kit.kick(t, 0.65);
        kit.duck(t, 0.3 * lift);
      }
    }

    // Bass ostinato: 8ths leaning on the offbeats, between the kicks; sometimes it walks into the next chord.
    if (b % 2 === 0 && (driving || (kind === 'rise' && bar >= 4)) && !gapped) {
      const e = b / 2;
      const root = chord.root < 36 ? chord.root + 12 : chord.root;
      let midi = root + plan.bass[e]!;
      if (plan.approach && c === CHORD - 2) {
        const nextRoot = this.chordAt(i + 2).root;
        const target = nextRoot < 36 ? nextRoot + 12 : nextRoot;
        if (target !== root) midi = scaleStep(target, target > root ? -1 : 1);
      }
      kit.bass(t, midi, (e % 2 === 0 ? 0.62 : 1) * (kind === 'rise' ? 0.5 + 0.4 * lift : 1), 2 * STEP);
    }

    // Arp: the riff's backbone always plays; the 8ths and 16ths between fill in with the section's energy.
    if (c % (2 * BAR) === 0) this.arpCount = 0;
    const energy = kind === 'break' ? 0.05 : kind === 'rise' ? 0.1 + 0.75 * lift : kind === 'drive' ? 0.8 : 1;
    const riff = c % (2 * BAR);
    const w = clamp01(plan.prio[riff]! - 3 + 3 * energy);
    if (plan.prio[riff]! > 0 && w > 0.05) {
      let midi = tone(chord, plan.cycle[this.arpCount % plan.cycle.length]!);
      this.arpCount++;
      if (plan.jump[riff] && midi <= 74) midi += 12;
      const accent = beat ? 1 : b % 2 === 0 ? 0.84 : 0.66;
      kit.pluck(t, midi, w * accent, lerp(0.65, 1.25, energy), lerp(0.24, 0.15, energy));
    }

    // Brushed hats on the offbeats, ghost 16ths, and at the peak a soft continuous shimmer of 16ths.
    const hatLevel = driving ? 1 : kind === 'rise' && bar >= 2 ? 0.25 + 0.75 * lift : 0;
    if (hatLevel > 0) {
      if (b % 4 === 2) kit.hat(t, 0.85 * hatLevel, b === 14 && bar % 4 === 3 ? 0.13 : 0.05);
      else if (plan.ghosts[b]! > 0) kit.hat(t, plan.ghosts[b]! * hatLevel, 0.03);
      else if (kind === 'peak') kit.hat(t, beat ? 0.2 : 0.28, 0.03);
    }
    if (driving && b === 12 && !gapped) kit.snare(t, kind === 'peak' ? 0.85 : 0.55);
    if (kind === 'peak' && b === 4) kit.snare(t, 0.7);

    // The lead: bells over the break and the peak.
    if (kind === 'peak' || kind === 'break') {
      for (const note of plan.lead[Math.floor(s / CHORD)]!) {
        if (note.at === c)
          kit.bell(t, tone(chord, note.idx), note.vel * (kind === 'break' ? 0.9 : 0.75), 1.1);
      }
    }
  }
}
