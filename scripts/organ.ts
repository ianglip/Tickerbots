/**
 * Cut the game's synth out of recordings of a real instrument: `npm run organ -- <folder>`.
 *
 * The folder holds the Caveman Cosmonaut samples, the Unitra B-11 transistor organ recorded by
 * Karoryfer Samples (CC0: github.com/sfzinstruments/karoryfer.caveman-cosmonaut, `Samples/`). Two of
 * its stops are used, because they are the two that behave like oscillators:
 *
 *   clarinet_*.wav   the organ's reed stop, rich in harmonics: the pad and the arp are played on it
 *   bass_8_*.wav     its 8 foot bass stop: the bass line is played on it
 *
 * For each stop the script measures the true pitch of every recording (the file names are not to be
 * trusted: the organ sounds an octave or so above them), keeps one recording about every third
 * semitone, finds a loop that joins without a click, levels the loops against each other and writes
 *
 *   apps/web/public/audio/organ.wav            every cut note one after the other, 16 bit, mono
 *   apps/web/src/audio/organ.json              where each note starts, its pitch and its loop
 *
 * `apps/web/src/audio/organ.ts` plays them back. The files are committed; `npm test` checks that the
 * json matches the wav.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const WEB = fileURLToPath(new URL('../apps/web/', import.meta.url));
const RATE = 44100;
/** Loops are levelled to this RMS: the engine's voice gains are set against it. */
export const LOOP_RMS = 0.1;
/** The attack kept before the loop, and the loop's length, in seconds. */
const INTRO = [0.12, 0.3] as const;
const CROSS = 0.012;

interface Stop {
  /** Name of the set in organ.json. */
  set: 'reed' | 'bass';
  prefix: string;
  /** Pitches (MIDI) the set is cut at: the nearest recording to each is used. */
  roots: number[];
  loop: number;
}

const range = (from: number, to: number, step: number): number[] => {
  const out: number[] = [];
  for (let m = from; m <= to; m += step) out.push(m);
  return out;
};

const STOPS: Stop[] = [
  { set: 'reed', prefix: 'tremolo', roots: range(57, 90, 3), loop: 0.7 },
  { set: 'bass', prefix: 'bass_8', roots: range(24, 42, 3), loop: 0.5 },
];

function readWav(file: string): Float64Array {
  const b = readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'RIFF') throw new Error(`${file}: not a wav`);
  let at = 12;
  let fmt = { channels: 0, rate: 0, bits: 0 };
  while (at + 8 <= b.length) {
    const id = b.toString('ascii', at, at + 4);
    const size = b.readUInt32LE(at + 4);
    if (id === 'fmt ')
      fmt = {
        channels: b.readUInt16LE(at + 10),
        rate: b.readUInt32LE(at + 12),
        bits: b.readUInt16LE(at + 22),
      };
    if (id === 'data') {
      if (fmt.channels !== 1 || fmt.rate !== RATE || fmt.bits !== 16)
        throw new Error(`${file}: expected 16 bit mono ${RATE} Hz, got ${JSON.stringify(fmt)}`);
      const n = size / 2;
      const out = new Float64Array(n);
      for (let i = 0; i < n; i++) out[i] = b.readInt16LE(at + 8 + 2 * i) / 32768;
      return out;
    }
    at += 8 + size + (size & 1);
  }
  throw new Error(`${file}: no data`);
}

/** The pitch of a steady tone in Hz, by the YIN difference function with parabolic refinement. */
function pitch(x: Float64Array): number {
  const start = Math.floor(RATE * 0.6);
  const win = 4096;
  const maxLag = 1600;
  const d = new Float64Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = 0; i < win; i++) {
      const diff = x[start + i]! - x[start + i + lag]!;
      s += diff * diff;
    }
    d[lag] = s;
  }
  let run = 0;
  const norm = new Float64Array(maxLag + 1);
  norm[0] = 1;
  for (let lag = 1; lag <= maxLag; lag++) {
    run += d[lag]!;
    norm[lag] = (d[lag]! * lag) / run;
  }
  let best = -1;
  for (let lag = 18; lag < maxLag; lag++) {
    if (norm[lag]! < 0.12) {
      while (lag + 1 < maxLag && norm[lag + 1]! < norm[lag]!) lag++;
      best = lag;
      break;
    }
  }
  if (best < 0) {
    best = 18;
    for (let lag = 18; lag < maxLag; lag++) if (norm[lag]! < norm[best]!) best = lag;
  }
  const a = norm[best - 1]!;
  const b = norm[best]!;
  const c = norm[best + 1]!;
  const shift = (a - c) / (2 * (a - 2 * b + c));
  return RATE / (best + (Number.isFinite(shift) ? shift : 0));
}

const midiOf = (hz: number): number => 69 + 12 * Math.log2(hz / 440);

interface Cut {
  hz: number;
  data: Float64Array;
  loopStart: number;
  loopEnd: number;
  seam: number;
}

/** Finds the loop whose end runs into its start most smoothly, and bakes a short crossfade into its end. */
function cut(x: Float64Array, hz: number, loopLen: number): Cut {
  const period = RATE / hz;
  const periods = Math.max(1, Math.round((loopLen * RATE) / period));
  const fade = Math.round(CROSS * RATE);
  const w = Math.max(fade, Math.round(3 * period));
  let best = { err: Number.POSITIVE_INFINITY, s: 0, len: 0 };
  for (let s = Math.round(INTRO[0] * RATE); s <= Math.round(INTRO[1] * RATE); s += 2) {
    for (let k = -2; k <= 2; k++) {
      const len = Math.round(periods * period) + k;
      if (s + len > x.length - 2) continue;
      let err = 0;
      for (let i = 1; i <= w; i += 2) {
        const diff = x[s + len - i]! - x[s - i]!;
        err += diff * diff;
      }
      if (err < best.err) best = { err, s, len };
    }
  }
  const end = best.s + best.len;
  const data = Float64Array.from(x.subarray(0, end));
  for (let i = 0; i < fade; i++) {
    const a = (i + 1) / fade;
    data[end - fade + i] = (1 - a) * x[end - fade + i]! + a * x[best.s - fade + i]!;
  }
  let sum = 0;
  for (let i = best.s; i < end; i++) sum += data[i]! * data[i]!;
  const rms = Math.sqrt(sum / best.len);
  const gain = LOOP_RMS / rms;
  for (let i = 0; i < data.length; i++) data[i] = data[i]! * gain;
  // How big the step across the join is, against the size of a step inside the loop.
  const step = (a: number, b: number) => Math.abs(data[b]! - data[a]!);
  let inside = 0;
  for (let i = best.s; i < end - 1; i++) inside += step(i, i + 1);
  inside /= best.len - 1;
  return { hz, data, loopStart: best.s / RATE, loopEnd: end / RATE, seam: step(end - 1, best.s) / inside };
}

function wav(samples: Float64Array): Buffer {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + samples.length * 2, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(samples.length * 2, 40);
  const body = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++)
    body.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i]! * 32767))), 2 * i);
  return Buffer.concat([head, body]);
}

const dir = process.argv[2];
if (!dir) {
  console.error('usage: npm run organ -- <folder with the Caveman Cosmonaut Samples>');
  process.exit(1);
}

const manifest: Record<
  string,
  { start: number; length: number; hz: number; loopStart: number; loopEnd: number }[]
> = {};
const parts: Float64Array[] = [];
let offset = 0;
for (const stop of STOPS) {
  const files = readdirSync(dir).filter((f) => f.startsWith(`${stop.prefix}_`) && f.endsWith('.wav'));
  const heard = files.map((f) => {
    const x = readWav(`${dir}/${f}`);
    return { f, x, hz: pitch(x) };
  });
  const notes: (typeof manifest)[string] = [];
  for (const root of stop.roots) {
    const near = heard.reduce((a, b) =>
      Math.abs(midiOf(b.hz) - root) < Math.abs(midiOf(a.hz) - root) ? b : a,
    );
    const off = midiOf(near.hz) - root;
    if (Math.abs(off) > 0.6) {
      console.log(
        `${stop.set} ${root}: nothing within 0.6 semitones (nearest ${near.f}, ${midiOf(near.hz).toFixed(2)}); skipped`,
      );
      continue;
    }
    const c = cut(near.x, near.hz, stop.loop);
    console.log(
      `${stop.set} ${String(root).padStart(3)} <- ${near.f.padEnd(18)} ${near.hz.toFixed(2).padStart(8)} Hz (${(off * 100).toFixed(0).padStart(4)} cents)` +
        `  loop ${c.loopStart.toFixed(3)}-${c.loopEnd.toFixed(3)} s  seam ${c.seam.toFixed(2)}`,
    );
    notes.push({
      start: offset,
      length: c.data.length,
      hz: Math.round(c.hz * 1000) / 1000,
      loopStart: Math.round(c.loopStart * RATE),
      loopEnd: Math.round(c.loopEnd * RATE),
    });
    parts.push(c.data, new Float64Array(64));
    offset += c.data.length + 64;
  }
  manifest[stop.set] = notes;
}

const all = new Float64Array(offset);
let at = 0;
for (const p of parts) {
  all.set(p, at);
  at += p.length;
}
mkdirSync(`${WEB}public/audio`, { recursive: true });
writeFileSync(`${WEB}public/audio/organ.wav`, wav(all));
writeFileSync(
  `${WEB}src/audio/organ.json`,
  `${JSON.stringify({ rate: RATE, loopRms: LOOP_RMS, sets: manifest }, null, 2)}\n`,
);
console.log(`wrote ${((offset * 2) / 1e6).toFixed(2)} MB, ${Object.values(manifest).flat().length} notes`);
