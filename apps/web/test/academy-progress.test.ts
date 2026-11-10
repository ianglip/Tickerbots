import { describe, expect, it } from 'vitest';
import { leastTried, lessonState } from '../src/academy/progress.ts';

const goal = { metric: 'mean', op: '>=', value: 0, label: 'Profit' } as const;
const param = (id: string, label: string) => ({
  id,
  label,
  unit: '%',
  min: 0,
  max: 10,
  step: 1,
  start: 1,
  hint: '',
});
const lesson = {
  predict: { question: '?', options: ['a', 'b'], answer: 0, why: '' },
  explore: 4,
  goals: [goal, { ...goal, label: 'Safe' }],
  params: [param('stop', 'Stop'), param('size', 'Size')],
};

describe('lessonState', () => {
  it('starts on the prediction with an empty bar', () => {
    const s = lessonState(lesson, { tried: [], passed: false }, 0, true);
    expect(s.focus).toBe('predict');
    expect(s.percent).toBe(0);
    expect(s.stages.map((x) => x.id)).toEqual(['predict', 'explore', 'pass']);
  });

  it('counts experiments up to the number the lesson asks for', () => {
    const tried = ['stop=1&size=1', 'stop=2&size=1', 'stop=3&size=1', 'stop=4&size=1', 'stop=5&size=1'];
    const s = lessonState(lesson, { tried, predicted: 1, passed: false }, 1, true);
    expect(s.stages[1]).toMatchObject({ done: 4, of: 4 });
    expect(s.focus).toBe('goal');
    // 1 prediction + 4 experiments + 1 of 2 goals, out of 7.
    expect(s.percent).toBe(86);
  });

  it('points at a knob while layers are still closed', () => {
    const s = lessonState(lesson, { tried: ['stop=1&size=1'], predicted: 0, passed: false }, 0, true);
    expect(s.focus).toBe('knob');
    expect(s.coach).toContain('Stop');
  });

  it('is full once passed and explored, and points onward', () => {
    const tried = ['stop=1&size=1', 'stop=2&size=1', 'stop=3&size=1', 'stop=4&size=1'];
    const s = lessonState(lesson, { tried, predicted: 0, passed: true }, 0, true);
    expect(s.percent).toBe(100);
    expect(s.focus).toBe('next');
    expect(lessonState(lesson, { tried, predicted: 0, passed: true }, 0, false).focus).toBe('done');
  });

  it('skips the predict stage for lessons without one', () => {
    const s = lessonState({ ...lesson, predict: undefined }, { tried: [], passed: false }, 0, true);
    expect(s.stages.map((x) => x.id)).toEqual(['explore', 'pass']);
    expect(s.focus).toBe('knob');
  });
});

describe('leastTried', () => {
  it('picks the knob with the fewest distinct values', () => {
    const tried = ['stop=1&size=1', 'stop=2&size=1', 'stop=3&size=1'];
    expect(leastTried(lesson.params, tried)).toBe('size');
    expect(leastTried(lesson.params, [])).toBe('stop');
  });
});
