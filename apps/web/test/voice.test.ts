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
import { bare, speak, spoken } from '../src/voice/speak.ts';

const CLIPS: Record<string, Clip | undefined> = manifest;
/** The lines that are a step of a lesson, read as written. */
const STEPS = new Set(WALKS.flatMap((w) => w.steps.map((s) => s.id)));

/** How many of the screen's words are heard, in the order they are read. */
function heard(screen: string[], said: string[]): number {
  let prev = new Array<number>(said.length + 1).fill(0);
  for (const word of screen) {
    const row = [0];
    for (let j = 1; j <= said.length; j++)
      row[j] = word === said[j - 1] ? prev[j - 1]! + 1 : Math.max(prev[j]!, row[j - 1]!);
    prev = row;
  }
  return prev[said.length]!;
}
const DIR = new URL('../public/voice/', import.meta.url);

describe('narration lines', () => {
  it('has a line for every step of every lesson, and for every lab', () => {
    for (const walk of WALKS)
      for (const step of walk.steps) {
        expect(LINES[step.id]?.trim(), step.id).toBeTruthy();
        expect(LINES[step.id], step.id).toBe(step.say ?? spoken(step));
      }
    for (const lesson of LESSONS) expect(LINES[lesson.id], lesson.id).toBeTruthy();
  });

  it('reads a step as it is written: its title, then its words', () => {
    expect(LINES['fb-welcome']).toBe(
      'Bots do the trading. In Tickerbots you do not trade by hand. You build a bot, and the bot trades for you on every tick of the session.',
    );
    for (const walk of WALKS)
      for (const step of walk.steps) {
        const screen = bare(`${step.title} ${step.body}`);
        const said = bare(LINES[step.id]!);
        // Nearly every word on screen is heard, in the order it is read: what is not is a sign said
        // aloud ("50bp" as "50 basis points"). A line written for the voice is held to the same.
        expect(heard(screen, said) / screen.length, step.id).toBeGreaterThanOrEqual(0.85);
        expect(said.length / screen.length, step.id).toBeLessThanOrEqual(1.25);
        // No sign is left for the voice to guess at.
        expect(LINES[step.id]!.replace(/\s\|\s/g, ' '), step.id).not.toMatch(/[&=<>×¢%+−|]/);
        expect(LINES[step.id], step.id).not.toMatch(/\dbp\b|(^|\s)-\d/);
      }
  });

  it('says a sign the way a person reading the step aloud would', () => {
    expect(speak('Click Open P&L in the parts list.')).toBe('Click Open P and L in the parts list.');
    expect(speak('Set its Value to -20: worse than 20 bp, which is 0.2%.')).toBe(
      'Set its Value to minus 20: worse than 20 basis points, which is 0.2 percent.',
    );
    expect(speak('It arrives reading “Open P&L > 0bp”.')).toBe(
      'It arrives reading “Open P and L is above 0 basis points”.',
    );
    expect(speak('so “Position = 0%” buys back, and “Signal age (A) < 2 ticks” passes')).toBe(
      'so “Position equals 0 percent” buys back, and “Signal age (A) is below 2 ticks” passes',
    );
    expect(speak('Press Ctrl+Z, or Ctrl+Shift+Z.')).toBe('Press Control Z, or Control Shift Z.');
    expect(speak('A fee of 0.3¢ a share, 1¢ ahead, 3¢ either side, 1 bp.')).toBe(
      'A fee of 0.3 cents a share, 1 cent ahead, 3 cents either side, 1 basis point.',
    );
    expect(speak('Set the speed to 1000×: 1× is real time. Press × to hide it.')).toBe(
      'Set the speed to 1000 times: 1 times is real time. Press the cross to hide it.',
    );
    expect(speak('on a scale from −100 to +100')).toBe('on a scale from minus 100 to plus 100');
    // What reads well as it stands is left alone: money, counts, times of day, and words with a hyphen.
    const plain = 'Right-click it: a one-sided run cost $13,700 by 9:30, with 1,200 points at stake.';
    expect(speak(plain)).toBe(plain);
    // A title is a sentence of its own.
    expect(spoken({ title: 'Undo it', body: 'Changed your mind?' })).toBe('Undo it. Changed your mind?');
    expect(spoken({ title: 'Why minus one?', body: 'Every take pays a fee.' })).toBe(
      'Why minus one? Every take pays a fee.',
    );
  });

  it('keeps a lab’s opener and the cues short: they have no words of their own on screen', () => {
    for (const id of Object.keys(LINES)) {
      if (!STEPS.has(id)) expect(words(id).length, id).toBeLessThanOrEqual(26);
    }
  });

  it('turns a beat into a pause the voice takes, never into a word', () => {
    expect(LINES.a12).toContain('|');
    expect(words('a12')).not.toContain('|');
    const text = takeRequest('a12', { ...VOICE, reasoning: false }).text;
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
      // A beat has to fit the move it is said over. A step is read through, however long its words are.
      expect(clip?.secs, id).toBeGreaterThan(0.3);
      expect(clip?.secs, id).toBeLessThan(STEPS.has(id) ? 40 : 14);
      expect(existsSync(new URL(clip?.file ?? 'missing', DIR)), id).toBe(true);
    }
  });

  it('keeps no recording that no line uses', () => {
    expect(Object.keys(CLIPS).sort()).toEqual(Object.keys(LINES).sort());
    const used = Object.values(CLIPS).map((c) => c?.file);
    expect(readdirSync(DIR).sort()).toEqual([...used].sort());
  });
});
