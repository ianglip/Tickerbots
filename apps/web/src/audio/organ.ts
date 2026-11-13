/**
 * The game's synth voice: recordings of a real instrument, played back as oscillators.
 *
 * `public/audio/organ.wav` holds notes cut from a Unitra B-11 transistor organ (the Caveman
 * Cosmonaut samples by Karoryfer Samples, CC0; `scripts/organ.ts` made the file and `organ.json`,
 * which says where each note sits). The organ is a physical thing: its tone has the drift, the
 * uneven harmonics and the tiny noise of old transistors, and no two notes are alike. Two of its
 * stops are used:
 *
 *   reed   rich in harmonics, from C4 up: the pad and the arp are played on it
 *   bass   the 8 foot bass stop, from C1 to F#2: the bass line is played on it
 *
 * Every note is a short attack followed by a loop that joins without a click. A note is played at
 * any pitch by changing the playback rate of the nearest recording. If the file cannot be loaded the
 * kit falls back to its synthesized saw, so music never fails for want of it.
 */
import cuts from './organ.json' with { type: 'json' };

export type OrganSet = 'reed' | 'bass';

export interface OrganNote {
  buffer: AudioBuffer;
  /** The pitch the recording sounds at. */
  hz: number;
  /** Loop points in seconds into `buffer`. */
  loopStart: number;
  loopEnd: number;
}

export type Organ = Record<OrganSet, readonly OrganNote[]>;

const hzOf = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

/** Cuts the decoded file into its notes. `file` may have been resampled to another rate when it was decoded. */
export function sliceOrgan(file: AudioBuffer): Organ {
  const scale = file.sampleRate / cuts.rate;
  const data = file.getChannelData(0);
  const make = (set: readonly (typeof cuts.sets.reed)[number][]): OrganNote[] =>
    set.map((n) => {
      const start = Math.round(n.start * scale);
      const length = Math.round(n.length * scale);
      const buffer = new AudioBuffer({ length, sampleRate: file.sampleRate });
      buffer.copyToChannel(data.slice(start, start + length), 0);
      return { buffer, hz: n.hz, loopStart: n.loopStart / cuts.rate, loopEnd: n.loopEnd / cuts.rate };
    });
  return { reed: make(cuts.sets.reed), bass: make(cuts.sets.bass) };
}

let loading: Promise<Organ | null> | null = null;

/**
 * Fetches and decodes the recordings once. Buffers belong to no context, so every AudioContext can
 * play them. Resolves to null when the file is missing or cannot be decoded.
 */
export function loadOrgan(): Promise<Organ | null> {
  loading ??= (async () => {
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}audio/organ.wav`);
      if (!res.ok) return null;
      const decoder = new OfflineAudioContext(1, 1, cuts.rate);
      return sliceOrgan(await decoder.decodeAudioData(await res.arrayBuffer()));
    } catch {
      return null;
    }
  })();
  return loading;
}

/** The recording nearest in pitch to `midi`, and the playback rate that brings it to `midi`. */
export function nearest(set: readonly OrganNote[], midi: number): { note: OrganNote; rate: number } {
  const hz = hzOf(midi);
  let note = set[0]!;
  for (const n of set) if (Math.abs(Math.log(hz / n.hz)) < Math.abs(Math.log(hz / note.hz))) note = n;
  return { note, rate: hz / note.hz };
}

export interface VoiceOptions {
  /** Cents to detune by. */
  detune?: number;
  /**
   * Where the note starts. `attack` plays the recorded onset and then the loop. A number from 0 to 1
   * starts that far into the loop, skipping the onset: voices of one note use different places so
   * they do not move together.
   */
  from?: 'attack' | number;
}

/** One voice of `midi` on a recorded set: a looping buffer source, already started at `t`. Stop it yourself. */
export function organVoice(
  ctx: BaseAudioContext,
  set: readonly OrganNote[],
  midi: number,
  t: number,
  { detune = 0, from = 'attack' }: VoiceOptions = {},
): AudioBufferSourceNode {
  const { note, rate } = nearest(set, midi);
  const src = new AudioBufferSourceNode(ctx, {
    buffer: note.buffer,
    playbackRate: rate,
    detune,
    loop: true,
    loopStart: note.loopStart,
    loopEnd: note.loopEnd,
  });
  src.start(t, from === 'attack' ? 0 : note.loopStart + from * (note.loopEnd - note.loopStart));
  return src;
}
