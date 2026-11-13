import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import cuts from '../src/audio/organ.json' with { type: 'json' };
import { nearest, type OrganNote } from '../src/audio/organ.ts';

const wav = readFileSync(new URL('../public/audio/organ.wav', import.meta.url));
const samples = (wav.length - 44) / 2;

describe('the organ recordings', () => {
  it('are one 16 bit mono wav at the rate the notes say', () => {
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.readUInt32LE(24)).toBe(cuts.rate);
    expect(wav.readUInt32LE(40)).toBe(samples * 2);
  });

  it('are cut into notes that lie inside the file, do not overlap and loop inside themselves', () => {
    let end = 0;
    for (const set of Object.values(cuts.sets)) {
      for (const n of set) {
        expect(n.start).toBeGreaterThanOrEqual(end);
        end = n.start + n.length;
        expect(end).toBeLessThanOrEqual(samples);
        expect(n.loopStart).toBeGreaterThan(0);
        expect(n.loopEnd).toBeGreaterThan(n.loopStart);
        // The loop ends where the note does: nothing is kept after it.
        expect(n.loopEnd).toBe(n.length);
        // Long enough for the pad to start voices at different places in it.
        expect((n.loopEnd - n.loopStart) / cuts.rate).toBeGreaterThan(0.3);
      }
    }
  });

  it('are levelled: every loop sits at the same RMS', () => {
    for (const set of Object.values(cuts.sets)) {
      for (const n of set) {
        let sum = 0;
        for (let i = n.loopStart; i < n.loopEnd; i++) {
          const v = wav.readInt16LE(44 + 2 * (n.start + i)) / 32768;
          sum += v * v;
        }
        expect(Math.sqrt(sum / (n.loopEnd - n.loopStart))).toBeCloseTo(cuts.loopRms, 2);
      }
    }
  });

  it('cover the pad, the arp and the bass: notes ascend, about a third of an octave apart', () => {
    for (const set of Object.values(cuts.sets)) {
      for (let i = 1; i < set.length; i++) {
        const gap = 12 * Math.log2(set[i]!.hz / set[i - 1]!.hz);
        expect(gap).toBeGreaterThan(2.5);
        expect(gap).toBeLessThan(3.5);
      }
    }
    expect(cuts.sets.reed[0]!.hz).toBeLessThan(230);
    expect(cuts.sets.reed.at(-1)!.hz).toBeGreaterThan(1400);
    expect(cuts.sets.bass[0]!.hz).toBeLessThan(35);
    expect(cuts.sets.bass.at(-1)!.hz).toBeGreaterThan(90);
  });
});

describe('nearest', () => {
  const note = (hz: number) => ({ hz, buffer: null, loopStart: 0, loopEnd: 1 }) as unknown as OrganNote;
  const set = [note(220), note(262), note(311)];

  it('takes the recording closest in pitch and the rate that reaches the note', () => {
    const a4 = nearest(set, 69);
    expect(a4.note.hz).toBe(311);
    expect(a4.rate).toBeCloseTo(440 / 311, 6);
    expect(nearest(set, 60).note.hz).toBe(262);
    expect(nearest(set, 57).rate).toBeCloseTo(1, 2);
    expect(nearest(set, 40).note.hz).toBe(220);
  });
});
