/**
 * The narrator's studio: what a line goes through between the file and the
 * speakers, so every clip sounds like one voice in one room.
 *
 * Each clip is measured once when it is decoded. The silence the model leaves at
 * either end is trimmed, so lines follow one another on the beat instead of after
 * dead air, and its speech level is matched to the others. Then the shared chain:
 * a high-pass for rumble, a low shelf for chest, a little presence, a gentle
 * compressor to hold the level steady through a line, and a small, dark room
 * so the voice sits in a space instead of in your ear.
 */
import type { Studio } from './lines.ts';

export interface Measured {
  /** Where the speech starts and ends, in seconds. */
  from: number;
  to: number;
  /** The gain that brings the speech to the shared level. */
  gain: number;
}

/** Speech level the clips are matched to (RMS of the voiced parts, about −21 dBFS). */
const TARGET_RMS = 0.09;
/** Anything quieter than this (about −46 dBFS) counts as silence when trimming. */
const SILENCE = 0.005;
/** Kept either side of the speech, so no breath or consonant is clipped. */
const LEAD_PAD = 0.04;
const TAIL_PAD = 0.12;

export function measure(buffer: AudioBuffer): Measured {
  const data = buffer.getChannelData(0);
  const step = Math.max(1, Math.round(buffer.sampleRate * 0.01));
  let first = -1;
  let last = -1;
  let sum = 0;
  let voiced = 0;
  for (let at = 0, frame = 0; at < data.length; at += step, frame++) {
    let peak = 0;
    let energy = 0;
    const end = Math.min(data.length, at + step);
    for (let i = at; i < end; i++) {
      const x = data[i]!;
      const a = Math.abs(x);
      if (a > peak) peak = a;
      energy += x * x;
    }
    if (peak > SILENCE) {
      if (first < 0) first = frame;
      last = frame;
    }
    const rms = Math.sqrt(energy / (end - at));
    // Only the parts that are clearly speech set the level, so pauses do not lift it.
    if (rms > 0.02) {
      sum += rms * rms;
      voiced++;
    }
  }
  const secs = buffer.duration;
  if (first < 0) return { from: 0, to: secs, gain: 1 };
  const rms = voiced > 0 ? Math.sqrt(sum / voiced) : TARGET_RMS;
  return {
    from: Math.max(0, first * 0.01 - LEAD_PAD),
    to: Math.min(secs, (last + 1) * 0.01 + TAIL_PAD),
    gain: Math.min(3, Math.max(0.4, TARGET_RMS / rms)),
  };
}

/** A short, dark room: a few early reflections, then a quick, soft tail. */
function room(ctx: BaseAudioContext): AudioBuffer {
  const rate = ctx.sampleRate;
  const len = Math.round(rate * 0.55);
  const ir = ctx.createBuffer(2, len, rate);
  let seed = 7;
  const noise = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 1073741823.5 - 1;
  };
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    for (const [ms, g] of [
      [7 + ch * 2, 0.5],
      [13 + ch * 3, 0.35],
      [23 - ch * 2, 0.25],
    ] as const) {
      d[Math.round((ms / 1000) * rate)] = g * (ch === 0 ? 1 : -1);
    }
    let low = 0;
    for (let i = Math.round(rate * 0.02); i < len; i++) {
      // Low-passed noise under an exponential fade: a soft, small space.
      low += 0.35 * (noise() - low);
      d[i]! += low * 0.5 * Math.exp((-i / rate) * 9);
    }
  }
  return ir;
}

export class Chain {
  readonly input: GainNode;
  private readonly shelf: BiquadFilterNode;
  private readonly wet: GainNode;
  private readonly ctx: AudioContext;

  constructor(ctx: AudioContext, studio: Studio) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 75;
    highpass.Q.value = 0.7;
    this.shelf = ctx.createBiquadFilter();
    this.shelf.type = 'lowshelf';
    this.shelf.frequency.value = 220;
    const presence = ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 3200;
    presence.Q.value = 0.9;
    presence.gain.value = 1.5;
    // Sibilance is the first thing compression and a lift in presence make harsh.
    const deess = ctx.createBiquadFilter();
    deess.type = 'peaking';
    deess.frequency.value = 7000;
    deess.Q.value = 2;
    deess.gain.value = -2.5;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -24;
    comp.knee.value = 10;
    comp.ratio.value = 3;
    comp.attack.value = 0.005;
    comp.release.value = 0.16;
    const out = ctx.createGain();
    out.gain.value = 0.95;
    const verb = ctx.createConvolver();
    verb.buffer = room(ctx);
    this.wet = ctx.createGain();
    this.input.connect(highpass).connect(this.shelf).connect(presence).connect(deess).connect(comp);
    comp.connect(out);
    comp.connect(verb).connect(this.wet).connect(out);
    out.connect(ctx.destination);
    this.apply(studio);
  }

  apply(studio: Studio): void {
    const t = this.ctx.currentTime;
    this.shelf.gain.setTargetAtTime(studio.warmth, t, 0.05);
    this.wet.gain.setTargetAtTime(studio.room * 0.6, t, 0.05);
  }
}
