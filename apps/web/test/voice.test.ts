import { existsSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LESSONS } from '../src/academy/lessons.ts';
import { STEPS } from '../src/tutorial/steps.ts';
import { type Clip, clipHash, LINES, leadIn, takeRequest, VOICE, words } from '../src/voice/lines.ts';
import manifest from '../src/voice/manifest.json' with { type: 'json' };

const CLIPS: Record<string, Clip | undefined> = manifest;
const DIR = new URL('../public/voice/', import.meta.url);

describe('narration lines', () => {
  it('has a line for every tour step and every lesson', () => {
    for (const step of STEPS) expect(LINES[step.id], step.id).toBeTruthy();
    for (const lesson of LESSONS) expect(LINES[lesson.id], lesson.id).toBeTruthy();
  });

  it('keeps every line short: the captions carry the detail', () => {
    for (const id of Object.keys(LINES)) {
      expect(words(id).length, id).toBeLessThanOrEqual(26);
    }
  });

  it('turns a beat into a pause the voice takes, never into a word', () => {
    expect(words('t2')).not.toContain('|');
    const text = takeRequest('t2', { ...VOICE, reasoning: false }).text;
    expect(text).toContain('<break time="300ms" />');
    expect(text).not.toContain('|');
    expect(text.startsWith(`[${VOICE.direction}]`)).toBe(true);
  });

  it('gives the direction to the reading model instead of the line when reasoning is on', () => {
    const req = takeRequest('a01', { ...VOICE, reasoning: true });
    expect(req.text.startsWith('[')).toBe(false);
    expect(req.synthesisContext?.reasoningContext).toContain(VOICE.direction);
    expect(req.synthesisContext?.reasoningContext?.length).toBeLessThanOrEqual(600);
  });

  it('records a beat knowing what was said just before it', () => {
    expect(leadIn('t1')).toEqual([]);
    expect(leadIn('t3-act')).toEqual([LINES.t3, LINES['t3-read']]);
    expect(leadIn('cue-answer')).toEqual([LINES['cue-watch']]);
    expect(leadIn('a01')).toEqual([]);
  });
});

describe('recorded clips', () => {
  it('has an up-to-date recording of every line (run `npm run voice` after editing lines)', () => {
    for (const id of Object.keys(LINES)) {
      const clip = CLIPS[id];
      expect(clip, id).toBeDefined();
      expect(clip?.hash, id).toBe(clipHash(id));
      // A beat has to fit the move it is said over.
      expect(clip?.secs, id).toBeGreaterThan(0.3);
      expect(clip?.secs, id).toBeLessThan(14);
      expect(existsSync(new URL(clip?.file ?? 'missing', DIR)), id).toBe(true);
    }
  });

  it('keeps no recording that no line uses', () => {
    expect(Object.keys(CLIPS).sort()).toEqual(Object.keys(LINES).sort());
    const used = Object.values(CLIPS).map((c) => c?.file);
    expect(readdirSync(DIR).sort()).toEqual([...used].sort());
  });
});
