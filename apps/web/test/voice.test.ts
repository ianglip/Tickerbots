import { existsSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LESSONS } from '../src/academy/lessons.ts';
import { WALKS } from '../src/guide/walks/index.ts';
import {
  type Clip,
  clipHash,
  LINES,
  leadIn,
  NOTE,
  ORDER,
  READINGS,
  SOBER,
  takeRequest,
  VOICE,
  words,
} from '../src/voice/lines.ts';
import manifest from '../src/voice/manifest.json' with { type: 'json' };

const CLIPS: Record<string, Clip | undefined> = manifest;
const DIR = new URL('../public/voice/', import.meta.url);

describe('narration lines', () => {
  it('has a line for every step of every lesson, and for every lab', () => {
    for (const walk of WALKS)
      for (const step of walk.steps) {
        expect(step.say.trim(), step.id).not.toBe('');
        expect(LINES[step.id], step.id).toBe(step.say);
      }
    for (const lesson of LESSONS) expect(LINES[lesson.id], lesson.id).toBeTruthy();
  });

  it('keeps every line short: the captions carry the detail', () => {
    for (const id of Object.keys(LINES)) {
      expect(words(id).length, id).toBeLessThanOrEqual(26);
    }
  });

  it('turns a beat into a pause the voice takes, never into a word', () => {
    expect(LINES['fb-welcome']).toContain('|');
    expect(words('fb-welcome')).not.toContain('|');
    const text = takeRequest('fb-welcome', { ...VOICE, reasoning: false }).text;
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
    expect(leadIn('fb-welcome')).toEqual([]);
    expect(leadIn('fb-playbook')).toEqual([LINES['fb-welcome'], LINES['fb-pit']]);
    expect(leadIn('cue-answer')).toEqual([LINES['cue-watch']]);
    expect(leadIn('a01')).toEqual([]);
  });
});

describe('readings', () => {
  it('belong to lines, and are written the way Inworld follows best', () => {
    for (const [id, how] of Object.entries(READINGS)) {
      expect(LINES[id], id).toBeTruthy();
      // Lower case, no punctuation.
      if (how.direction !== undefined) expect(how.direction, id).toMatch(/^[a-z ]+$/);
    }
  });

  it('say a short command their own way, without asking Inworld for another', () => {
    const req = takeRequest('cue-turn', { ...VOICE, rate: 1, reasoning: true });
    expect(req.text).toBe(`[${ORDER.direction}] Your turn.`);
    expect(req.synthesisContext?.reasoning).toBeUndefined();
    expect(req.synthesisContext?.reasoningContext).toBeUndefined();
    expect(req.audioConfig.speakingRate).toBe(1.1);
  });

  it('move with the speed of the take, inside what Inworld accepts', () => {
    expect(takeRequest('cue-turn', { ...VOICE, rate: 0.9 }).audioConfig.speakingRate).toBe(0.99);
    expect(takeRequest('cue-turn', { ...VOICE, rate: 1.5 }).audioConfig.speakingRate).toBe(1.5);
    expect(takeRequest('fb-welcome', { ...VOICE, rate: 0.9 }).audioConfig.speakingRate).toBe(0.9);
  });

  it('keep a lesson about losses sober, and leave room for the voice of the take', () => {
    const req = takeRequest('a03', { ...VOICE, reasoning: true });
    expect(req.text.startsWith('[')).toBe(false);
    expect(req.synthesisContext?.reasoningContext).toContain(SOBER.scene);
    expect(req.synthesisContext?.reasoningContext).toContain(VOICE.direction);
  });

  it('read a cue that has none as a plain note', () => {
    expect(READINGS['cue-not-written-yet']).toBeUndefined();
    const req = takeRequest('cue-not-written-yet', { ...VOICE, reasoning: true });
    expect(req.text.startsWith(`[${NOTE.direction}]`)).toBe(true);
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
