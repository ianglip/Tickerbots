/**
 * The instruments both pieces share: one sound world (warm detuned pads through a
 * slow low-pass, soft plucks into a ping-pong delay, glassy bells, a round sub, brushed
 * percussion), plus the harmony they draw on. Everything sits in D lydian, so the two
 * pieces can crossfade over each other without clashing.
 *
 * The pad, the arp and the bass are played on recordings of a real transistor organ
 * (organ.ts); a synthesized saw stands in for it if the recordings are not loaded. The
 * bells, sub, drums and air are synthesized.
 */
import { type Organ, organVoice } from './organ.ts';

export const mtof = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);
export const lerp = (a: number, b: number, x: number): number => a + (b - a) * x;
export const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** mulberry32: a small seeded PRNG, so a seed always plays the same piece. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Mixes integers into one well-spread 32-bit seed. */
export function hash(...parts: number[]): number {
  let h = 0x811c9dc5;
  for (const p of parts) {
    h = Math.imul(h ^ (p >>> 0), 0x01000193);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
  }
  return h >>> 0;
}

export function pick<T>(rand: () => number, xs: readonly T[]): T {
  return xs[Math.floor(rand() * xs.length)]!;
}

/** D lydian (the notes of A major): D E F# G# A B C#, as pitch classes. */
const SCALE: readonly number[] = [1, 2, 4, 6, 8, 9, 11];

/** The scale tone `steps` degrees from `midi` (up when positive); an off-scale note first snaps onto the scale. */
export function scaleStep(midi: number, steps: number): number {
  const on = (m: number) => SCALE.includes(((m % 12) + 12) % 12);
  const dir = steps < 0 ? -1 : 1;
  let left = Math.abs(steps);
  let m = midi;
  while (left > 0 || !on(m)) {
    m += dir;
    if (on(m)) left--;
  }
  return m;
}

export interface Chord {
  /** Bass note (MIDI). */
  root: number;
  /** Pad voicing. A3 and E4 ring through most chords while the inner voices move. */
  pad: readonly number[];
  /** Five rising tones for arps and bells (index 5 and up repeat an octave higher). */
  tones: readonly number[];
}

/** Major, lydian and suspended colours only: open, bright, unresolved. */
export const CHORDS = {
  Dmaj9: { root: 38, pad: [57, 61, 64, 66], tones: [62, 66, 69, 73, 76] },
  Dlyd: { root: 38, pad: [56, 59, 64, 66], tones: [62, 64, 68, 69, 73] },
  Eadd9: { root: 40, pad: [56, 59, 64, 66], tones: [64, 66, 68, 71, 76] },
  Esus: { root: 40, pad: [57, 59, 64, 66], tones: [64, 66, 69, 71, 76] },
  Fsm11: { root: 42, pad: [57, 59, 61, 64], tones: [61, 64, 66, 69, 71] },
  Aadd9: { root: 33, pad: [57, 59, 61, 64], tones: [64, 69, 71, 73, 76] },
  AoverCs: { root: 37, pad: [57, 59, 64, 69], tones: [61, 64, 69, 71, 76] },
  Bm11: { root: 35, pad: [57, 62, 64, 66], tones: [59, 62, 66, 69, 73] },
} as const satisfies Record<string, Chord>;

/** A chord tone by index, climbing into the next octave past the fifth tone. */
export function tone(chord: Chord, index: number): number {
  const i = Math.max(0, index);
  return chord.tones[i % 5]! + 12 * Math.floor(i / 5);
}

function noiseBuffer(ctx: BaseAudioContext, rand: () => number): AudioBuffer {
  const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = rand() * 2 - 1;
  return buf;
}

/**
 * The hall: a 4.6 s stereo tail built from noise, decaying exponentially and darkening
 * as it fades, with a few early reflections so short sounds still get a room.
 */
export function impulse(ctx: BaseAudioContext, rand: () => number): AudioBuffer {
  const rate = ctx.sampleRate;
  const pre = Math.round(rate * 0.022);
  const n = Math.round(rate * 4.6);
  const buf = ctx.createBuffer(2, n, rate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = pre; i < n; i++) {
      const p = (i - pre) / (n - pre);
      lp += (0.55 - 0.47 * p) * (rand() * 2 - 1 - lp);
      d[i] = lp * Math.exp(-6.2 * p) * Math.min(1, (i - pre) / (rate * 0.03));
    }
    for (let k = 0; k < 6; k++) {
      const at = pre + Math.floor(rate * (0.008 + 0.07 * rand()));
      d[at] = (d[at] ?? 0) + (rand() < 0.5 ? -1 : 1) * (0.5 - 0.06 * k);
    }
  }
  return buf;
}

/** A saw with softened even harmonics and a gentle roll-off: analog-warm under a low-pass, never buzzy. */
function warmSaw(ctx: BaseAudioContext): PeriodicWave {
  const real = [0];
  const imag = [0];
  for (let n = 1; n <= 28; n++) {
    real.push(0);
    imag.push((n % 2 === 1 ? 1 : 0.55) / n ** 1.15);
  }
  return ctx.createPeriodicWave(real, imag);
}

/** A linear ramp on one AudioParam that we can evaluate ourselves, so re-targeting mid-ramp never jumps. */
export class Line {
  private readonly param: AudioParam;
  private v0: number;
  private v1: number;
  private t0 = 0;
  private t1 = 0;

  constructor(param: AudioParam, value: number) {
    this.param = param;
    this.v0 = value;
    this.v1 = value;
    param.value = value;
  }

  get target(): number {
    return this.v1;
  }

  at(t: number): number {
    if (t >= this.t1) return this.v1;
    if (t <= this.t0) return this.v0;
    return this.v0 + ((this.v1 - this.v0) * (t - this.t0)) / (this.t1 - this.t0);
  }

  to(value: number, now: number, dur: number): void {
    const v = this.at(now);
    this.param.cancelScheduledValues(now);
    this.param.setValueAtTime(v, now);
    this.param.linearRampToValueAtTime(value, now + dur);
    this.v0 = v;
    this.v1 = value;
    this.t0 = now;
    this.t1 = now + dur;
  }
}

/** What both pieces' kits share, built once per context. */
export interface Shared {
  noise: AudioBuffer;
  wave: PeriodicWave;
  /** The recorded synth voice, or null to play the synthesized saw. */
  organ: Organ | null;
}

export function makeShared(ctx: BaseAudioContext, seed: number, organ: Organ | null = null): Shared {
  return { noise: noiseBuffer(ctx, rng(hash(seed, 5))), wave: warmSaw(ctx), organ };
}

export interface KitOptions {
  /** Ping-pong delay time in seconds (a dotted 8th of the piece's tempo). */
  delay: number;
  /** Delay feedback, 0 to 1. */
  feedback: number;
  /** Resting pad low-pass cutoff in Hz; two slow LFOs drift around it. */
  padCut: number;
  /** Pad attack in seconds and release time constant in seconds. */
  padAttack: number;
  padRelease: number;
}

// Voice levels (linear gain into the piece's mix).
const PAD = 0.075;
const SHIMMER = 0.08;
const SUB = 0.11;
const BASS = 0.21;
const PLUCK = 0.26;
const BELL = 0.3;
const KICK = 0.62;
const HAT = 0.5;
const SNARE = 0.8;
const NOISE_FX = 0.55;
const WIND = 0.16;
// The recordings are levelled to a quiet RMS (organ.json); these bring each organ voice to the loudness the
// synthesized saw had in the same place, so the mix balance is the same whichever voice plays.
const ORGAN_PAD = 11;
const ORGAN_PLUCK = 9.5;
const ORGAN_BASS = 7.2;
// The organ's reed has a weak fundamental and strong upper harmonics, so under the pad's low-pass it would sound
// nasal. The pad's cutoff is lowered for it, and the quiet triangle the saw pad had gives back the body.
const ORGAN_PAD_CUT = 0.6;
const ORGAN_PAD_BODY = 0.55;

/**
 * A struck envelope: up to `peak` in `attack` seconds, then down in four straight
 * segments that follow an exponential with time constant `tc` and land on exactly
 * zero. Returns when it gets there, so the voice can stop then. (Straight segments
 * cost far less than setTargetAtTime, which never finishes.)
 */
function strike(g: AudioParam, t: number, peak: number, attack: number, tc: number): number {
  g.setValueAtTime(0, t);
  g.linearRampToValueAtTime(peak, t + attack);
  return fall(g, t + attack, peak, tc);
}

function fall(g: AudioParam, t: number, from: number, tc: number): number {
  g.setValueAtTime(from, t);
  g.linearRampToValueAtTime(from * 0.37, t + tc);
  g.linearRampToValueAtTime(from * 0.13, t + 2 * tc);
  g.linearRampToValueAtTime(from * 0.04, t + 3 * tc);
  g.linearRampToValueAtTime(0, t + 4 * tc);
  return t + 4 * tc;
}

/** One piece's instruments and buses. `dry` is the piece's mix; `wet` feeds the shared hall. */
export class Kit {
  readonly ctx: BaseAudioContext;
  private readonly shared: Shared;
  private readonly rand: () => number;
  private readonly opts: KitOptions;
  private readonly padL: AudioNode;
  private readonly padR: AudioNode;
  private readonly padTone: readonly [BiquadFilterNode, BiquadFilterNode];
  private readonly pump: GainNode;
  private readonly lowPump: GainNode;
  private readonly arpTone: BiquadFilterNode;
  private readonly bassTone: BiquadFilterNode;
  private hiss: readonly [AudioParam, AudioParam] | null = null;
  private readonly bellBus: GainNode;
  private readonly lowBus: GainNode;
  private readonly drumBus: GainNode;
  private readonly hatBus: AudioNode;
  private readonly snareBus: AudioNode;
  private readonly airBus: GainNode;

  constructor(
    ctx: BaseAudioContext,
    shared: Shared,
    dry: AudioNode,
    wet: AudioNode,
    seed: number,
    opts: KitOptions,
  ) {
    this.ctx = ctx;
    this.shared = shared;
    this.opts = opts;
    this.rand = rng(hash(seed, 4));
    const gain = (value: number) => new GainNode(ctx, { gain: value });
    const filter = (type: BiquadFilterType, frequency: number, Q: number) =>
      new BiquadFilterNode(ctx, { type, frequency, Q });
    const panner = (pan: number) => new StereoPannerNode(ctx, { pan });

    // Pad: two detuned halves panned wide into a 24 dB low-pass that never sits still,
    // then a gain the kick can pump.
    this.padL = panner(-0.6);
    this.padR = panner(0.6);
    const padCut = opts.padCut * (shared.organ ? ORGAN_PAD_CUT : 1);
    this.padTone = [filter('lowpass', padCut, 0.3), filter('lowpass', padCut, 0.3)];
    // The cutoff moves per block, not per sample: inaudible on slow sweeps and much lighter.
    for (const f of this.padTone) f.frequency.automationRate = 'k-rate';
    this.padL.connect(this.padTone[0]);
    this.padR.connect(this.padTone[0]);
    this.pump = gain(1);
    this.padTone[0].connect(this.padTone[1]).connect(this.pump);
    this.pump.connect(dry);
    this.pump.connect(gain(0.75)).connect(wet);
    const now = ctx.currentTime;
    for (const [rate, depth] of [
      [0.043, 0.24 * padCut],
      [0.0173, 0.16 * padCut],
    ] as const) {
      const lfo = new OscillatorNode(ctx, { frequency: rate });
      const amount = gain(depth);
      lfo.connect(amount);
      amount.connect(this.padTone[0].frequency);
      amount.connect(this.padTone[1].frequency);
      lfo.start(now);
    }

    // Ping-pong delay: repeats cross sides and darken each time round.
    const left = new DelayNode(ctx, { delayTime: opts.delay, maxDelayTime: 1.5 });
    const right = new DelayNode(ctx, { delayTime: opts.delay, maxDelayTime: 1.5 });
    const delayIn = filter('lowpass', 3200, 0.3);
    delayIn.connect(left);
    left.connect(gain(opts.feedback)).connect(right);
    right.connect(gain(opts.feedback)).connect(delayIn);
    const echoes = gain(1);
    left.connect(panner(-0.7)).connect(echoes);
    right.connect(panner(0.7)).connect(echoes);
    echoes.connect(dry);
    echoes.connect(gain(0.6)).connect(wet);

    // One filter for the whole arp line: each pluck snaps it open and lets it close.
    this.arpTone = filter('lowpass', 2400, 1.4);
    this.arpTone.frequency.automationRate = 'k-rate';
    this.arpTone.connect(dry);
    this.arpTone.connect(gain(0.45)).connect(wet);
    this.arpTone.connect(gain(0.5)).connect(delayIn);

    this.bellBus = gain(1);
    this.bellBus.connect(dry);
    this.bellBus.connect(gain(0.9)).connect(wet);
    this.bellBus.connect(gain(0.35)).connect(delayIn);

    // Shimmer and noise sweeps live mostly in the hall.
    this.airBus = gain(1);
    this.airBus.connect(gain(0.4)).connect(dry);
    this.airBus.connect(wet);

    this.lowBus = gain(1);
    this.lowPump = gain(1);
    this.lowBus.connect(this.lowPump).connect(dry);
    this.bassTone = filter('lowpass', 300, 1.6);
    this.bassTone.frequency.automationRate = 'k-rate';
    this.bassTone.connect(this.lowBus);

    this.drumBus = gain(1);
    this.drumBus.connect(dry);
    const hats = filter('highpass', 7200, 0.6);
    hats.connect(panner(0.25)).connect(this.drumBus);
    hats.connect(gain(0.25)).connect(wet);
    this.hatBus = hats;
    const snare = filter('bandpass', 1900, 0.5);
    snare.connect(panner(-0.15)).connect(this.drumBus);
    snare.connect(gain(0.8)).connect(wet);
    this.snareBus = snare;
  }

  /** Glides the pad's resting cutoff to `hz` at time `t` (a ramp from the previous point; never cancels). */
  padCut(hz: number, t: number, jump = false): void {
    const cut = hz * (this.shared.organ ? ORGAN_PAD_CUT : 1);
    for (const f of this.padTone) {
      if (jump) f.frequency.setValueAtTime(cut, t);
      else f.frequency.linearRampToValueAtTime(cut, t);
    }
  }

  /** Sidechain-style dip: pad and bass duck under the kick and swell back. `depth` 0 is none, 1 is full. */
  duck(t: number, depth: number): void {
    for (const [g, d] of [
      [this.pump.gain, depth],
      [this.lowPump.gain, depth * 0.7],
    ] as const) {
      g.setTargetAtTime(1 - d, t, 0.012);
      g.setTargetAtTime(1, t + 0.07, 0.11);
    }
  }

  pad(t: number, end: number, notes: readonly number[], level = 1, attack = this.opts.padAttack): void {
    if (end - t < 0.3) return;
    const rise = Math.min(attack, (end - t) * 0.6);
    const peak = PAD * level * (this.shared.organ ? ORGAN_PAD : 1);
    let stop = end;
    const envs = [this.padL, this.padR].map((bus) => {
      const env = new GainNode(this.ctx, { gain: 0 });
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(peak, t + rise);
      stop = fall(env.gain, end, peak, this.opts.padRelease) + 0.02;
      env.connect(bus);
      return env;
    });
    const organ = this.shared.organ;
    let last: AudioScheduledSourceNode | null = null;
    for (const midi of notes) {
      const f = mtof(midi);
      if (organ) {
        // The two halves of a note start in different places of the recorded loop, so they never move together.
        for (const [k, side] of [
          [0, -1],
          [1, 1],
        ] as const) {
          const voice = organVoice(this.ctx, organ.reed, midi, t, {
            detune: side * (3 + 4 * this.rand()),
            from: this.rand(),
          });
          voice.connect(envs[k]!);
          voice.stop(stop);
          last = voice;
        }
        const body = new OscillatorNode(this.ctx, { type: 'triangle', frequency: f });
        const half = new GainNode(this.ctx, { gain: ORGAN_PAD_BODY / ORGAN_PAD });
        body.connect(half);
        half.connect(envs[0]!);
        half.connect(envs[1]!);
        body.start(t);
        body.stop(stop);
        continue;
      }
      for (const [k, side] of [
        [0, -1],
        [1, 1],
      ] as const) {
        const saw = new OscillatorNode(this.ctx, {
          periodicWave: this.shared.wave,
          frequency: f,
          detune: side * (5 + 5 * this.rand()),
        });
        saw.connect(envs[k]!);
        saw.start(t);
        saw.stop(stop);
      }
      // A triangle in the middle keeps the fundamental solid while the saws beat against each other.
      const body = new OscillatorNode(this.ctx, { type: 'triangle', frequency: f });
      const half = new GainNode(this.ctx, { gain: 0.6 });
      body.connect(half);
      half.connect(envs[0]!);
      half.connect(envs[1]!);
      body.start(t);
      body.stop(stop);
      last = body;
    }
    if (last)
      last.onended = () => {
        for (const env of envs) env.disconnect();
      };
  }

  /** High, slow, breathy octaves that bloom in the hall: the stars above the pad. */
  shimmer(t: number, end: number, notes: readonly number[]): void {
    const env = new GainNode(this.ctx, { gain: 0 });
    const mid = t + (end - t) * 0.5;
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(SHIMMER, mid);
    env.gain.linearRampToValueAtTime(0, end);
    env.connect(this.airBus);
    let last: OscillatorNode | null = null;
    for (const midi of notes) {
      for (const cents of [-7, 7]) {
        const osc = new OscillatorNode(this.ctx, { type: 'triangle', frequency: mtof(midi), detune: cents });
        osc.connect(env);
        osc.start(t);
        osc.stop(end + 0.05);
        last = osc;
      }
    }
    if (last) last.onended = () => env.disconnect();
  }

  /** A round sine swell under everything, with a quiet octave so small speakers still hear it. */
  sub(t: number, end: number, midi: number, level = 1, attack = 0.5): void {
    if (end - t < 0.2) return;
    const amp = new GainNode(this.ctx, { gain: 0 });
    const rise = Math.min(attack, (end - t) / 2);
    const release = Math.max(t + rise, end - 0.3);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(SUB * level, t + rise);
    const stop = fall(amp.gain, release, SUB * level, 0.12) + 0.02;
    amp.connect(this.lowBus);
    const osc = new OscillatorNode(this.ctx, { type: 'sine', frequency: mtof(midi) });
    const upper = new OscillatorNode(this.ctx, { type: 'triangle', frequency: mtof(midi + 12) });
    const quiet = new GainNode(this.ctx, { gain: 0.3 });
    osc.connect(amp);
    upper.connect(quiet).connect(amp);
    for (const o of [osc, upper]) {
      o.start(t);
      o.stop(stop);
    }
    osc.onended = () => amp.disconnect();
  }

  /**
   * Bass ostinato note: a soft saw, with the kit's one bass filter closing quickly
   * behind its attack (the line is monophonic, like the synth it imitates).
   */
  bass(t: number, midi: number, vel: number, len: number): void {
    const f = mtof(midi);
    const cut = this.bassTone.frequency;
    cut.setValueAtTime(f * 4 + 900 * vel, t);
    cut.setTargetAtTime(f * 2, t, 0.09);
    const organ = this.shared.organ;
    const peak = BASS * vel * (organ ? ORGAN_BASS : 1);
    const amp = new GainNode(this.ctx, { gain: 0 });
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(peak, t + 0.008);
    const stop = fall(amp.gain, t + len * 0.6, peak, len * 0.3) + 0.02;
    const osc = organ
      ? organVoice(this.ctx, organ.bass, midi, t)
      : new OscillatorNode(this.ctx, { periodicWave: this.shared.wave, frequency: f });
    osc.connect(amp).connect(this.bassTone);
    if (osc instanceof OscillatorNode) osc.start(t);
    osc.stop(stop);
    osc.onended = () => amp.disconnect();
  }

  /**
   * Arp pluck. Every pluck goes through the kit's one arp filter, which each note
   * snaps open and lets fall shut: `bright` (around 1) is how far it opens, `decay`
   * the note's time constant in seconds.
   */
  pluck(t: number, midi: number, vel: number, bright: number, decay: number): void {
    const f = mtof(midi);
    const cut = this.arpTone.frequency;
    cut.setValueAtTime(Math.min(9000, bright * (f * 4 + 1400 + 1600 * vel)), t);
    cut.setTargetAtTime(f * 1.5 + 250, t, decay * 0.7);
    const organ = this.shared.organ;
    const detune = (this.rand() - 0.5) * 8;
    const amp = new GainNode(this.ctx, { gain: 0 });
    const stop = strike(amp.gain, t, PLUCK * vel * (organ ? ORGAN_PLUCK : 1), 0.005, decay) + 0.02;
    // Played from the recorded onset, so each pluck keeps the organ's own click and rise.
    const osc = organ
      ? organVoice(this.ctx, organ.reed, midi, t, { detune })
      : new OscillatorNode(this.ctx, { periodicWave: this.shared.wave, frequency: f, detune });
    osc.connect(amp).connect(this.arpTone);
    if (osc instanceof OscillatorNode) osc.start(t);
    osc.stop(stop);
    osc.onended = () => amp.disconnect();
  }

  /** Felt-piano bell: a chorused sine body, a soft octave and a brief glassy partial at the strike. */
  bell(t: number, midi: number, vel: number, decay = 1.3): void {
    const f = mtof(midi);
    const amp = new GainNode(this.ctx, { gain: 0 });
    const stop = strike(amp.gain, t, BELL * vel * 0.5, 0.006, decay) + 0.02;
    amp.connect(this.bellBus);
    // The body: two sines a few cents apart, straight into the envelope.
    for (const cents of [-4, 4]) {
      const osc = new OscillatorNode(this.ctx, { type: 'sine', frequency: f, detune: cents });
      osc.connect(amp);
      osc.start(t);
      osc.stop(stop);
      if (cents > 0) osc.onended = () => amp.disconnect();
    }
    // The octave fades faster than the body; the glassy partial is gone almost at once.
    for (const [ratio, level, tc] of [
      [2, 0.5, decay * 0.4],
      [4.07, 0.22, 0.1],
    ] as const) {
      const osc = new OscillatorNode(this.ctx, { type: 'sine', frequency: f * ratio });
      const g = new GainNode(this.ctx, { gain: 0 });
      const done = fall(g.gain, t, level, tc);
      osc.connect(g).connect(amp);
      osc.start(t);
      osc.stop(done + 0.02);
    }
  }

  /** A soft, round thump: all body, no click. */
  kick(t: number, vel: number): void {
    const osc = new OscillatorNode(this.ctx, { type: 'sine', frequency: 105 });
    osc.frequency.setValueAtTime(105, t);
    osc.frequency.exponentialRampToValueAtTime(44, t + 0.14);
    const amp = new GainNode(this.ctx, { gain: 0 });
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(KICK * vel, t + 0.007);
    const stop = fall(amp.gain, t + 0.04, KICK * vel, 0.1) + 0.02;
    osc.connect(amp).connect(this.drumBus);
    osc.start(t);
    osc.stop(stop);
    osc.onended = () => amp.disconnect();
  }

  /**
   * Hats and the snare brush are one loop of noise behind two gates, so a hit is just
   * a pair of gain moves: no nodes to build or tear down. Started on the first hit.
   */
  private gates(): readonly [AudioParam, AudioParam] {
    if (this.hiss) return this.hiss;
    const src = new AudioBufferSourceNode(this.ctx, { buffer: this.shared.noise, loop: true });
    const hat = new GainNode(this.ctx, { gain: 0 });
    const snare = new GainNode(this.ctx, { gain: 0 });
    src.connect(hat).connect(this.hatBus);
    src.connect(snare).connect(this.snareBus);
    src.start();
    this.hiss = [hat.gain, snare.gain];
    return this.hiss;
  }

  /** Brushed hat: noise that fades in a hair late, so it strokes rather than ticks. */
  hat(t: number, vel: number, len: number): void {
    const g = this.gates()[0];
    g.setTargetAtTime(HAT * vel, t, 0.002);
    g.setTargetAtTime(0, t + 0.007, len / 2.5);
  }

  /** A brush on a snare head: band-passed noise with a slow attack, mostly heard through the hall. */
  snare(t: number, vel: number): void {
    const g = this.gates()[1];
    g.setTargetAtTime(SNARE * vel, t, 0.004);
    g.setTargetAtTime(0, t + 0.014, 0.075);
  }

  /** A breath of high, band-passed noise that swells and fades over a chord: the air in the room. */
  wind(t: number, end: number, hz: number, level = 1): void {
    if (end - t < 1) return;
    const tone = new BiquadFilterNode(this.ctx, { type: 'bandpass', Q: 0.7 });
    tone.frequency.automationRate = 'k-rate';
    tone.frequency.setValueAtTime(hz, t);
    tone.frequency.linearRampToValueAtTime(hz * 1.7, end);
    const amp = new GainNode(this.ctx, { gain: 0 });
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(WIND * level, t + (end - t) * 0.45);
    amp.gain.linearRampToValueAtTime(0, end);
    const src = new AudioBufferSourceNode(this.ctx, { buffer: this.shared.noise, loop: true });
    src.connect(tone).connect(amp).connect(this.airBus);
    src.start(t, this.rand() * 1.2);
    src.stop(end + 0.02);
    src.onended = () => amp.disconnect();
  }

  /** Filtered noise sweeping from `from` to `to` Hz: rising and swelling into a section, or falling away after one. */
  sweep(t: number, dur: number, from: number, to: number, level = 1): void {
    const tone = new BiquadFilterNode(this.ctx, { type: 'bandpass', Q: 1.1 });
    tone.frequency.automationRate = 'k-rate';
    tone.frequency.setValueAtTime(from, t);
    tone.frequency.exponentialRampToValueAtTime(to, t + dur);
    const amp = new GainNode(this.ctx, { gain: 0 });
    const peak = NOISE_FX * level;
    let stop = t + dur;
    amp.gain.setValueAtTime(0, t);
    if (to > from) {
      amp.gain.linearRampToValueAtTime(peak, t + dur - 0.04);
      amp.gain.linearRampToValueAtTime(0, t + dur);
    } else {
      amp.gain.linearRampToValueAtTime(peak, t + 0.03);
      stop = fall(amp.gain, t + 0.03, peak, dur / 4);
    }
    const src = new AudioBufferSourceNode(this.ctx, { buffer: this.shared.noise, loop: true });
    src.connect(tone).connect(amp).connect(this.airBus);
    src.start(t, this.rand() * 1.2);
    src.stop(stop + 0.02);
    src.onended = () => amp.disconnect();
  }
}

/** A piece of music the player can drive: a score on a 16th-note grid, played on its own kit. */
export interface Score {
  /** One 16th note in seconds. */
  readonly stepLen: number;
  /** The step to come in on (a musically sensible entry point at or after `from`). */
  entry(from: number): number;
  /** Starts a run at `step`, which sounds at time `at`. */
  begin(step: number, at: number): void;
  /** The clock jumped: the next step restarts the chord's long notes part-way through. */
  resync(): void;
  /** Schedules everything on 16th step `i` at time `t`. Short notes before `earliest` are dropped (they would flam). */
  step(i: number, t: number, earliest: number): void;
}
