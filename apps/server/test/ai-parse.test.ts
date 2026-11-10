import { describe, expect, it } from 'vitest';
import { parseReading } from '../src/ai/parse.ts';

describe('reading a model reply', () => {
  it.each([
    ['the plain object it was asked for', '{"score": 40, "confidence": 70}', 40, 70],
    ['no spaces', '{"score":-35,"confidence":80}', -35, 80],
    ['confidence first', '{"confidence": 15, "score": 0}', 0, 15],
    ['spread over lines', '{\n  "score": 55,\n  "confidence": 90\n}\n', 55, 90],
    ['a json code fence', '```json\n{"score": -35, "confidence": 80}\n```', -35, 80],
    ['a bare code fence', '```\n{"score": 5, "confidence": 20}\n```', 5, 20],
    [
      'a sentence before and after',
      'Here is my reading: {"score": 12, "confidence": 30}. Tell me if you need more.',
      12,
      30,
    ],
    ['extra fields', '{"score": 12, "confidence": 30, "reason": "a small contract"}', 12, 30],
    ['a wrapper object', '{"result": {"score": 5, "confidence": 10}}', 5, 10],
    ['a wrapper list', '{"readings": [{"score": -60, "confidence": 75}]}', -60, 75],
    ['a bare list', '[{"score": 21, "confidence": 22}]', 21, 22],
    ['quoted numbers', '{"score": "+40", "confidence": "70%"}', 40, 70],
    ['quoted numbers with spaces', '{"score": " -12 ", "confidence": "34"}', -12, 34],
    ['capital letters in the names', '{"Score": 15, "Confidence": 45}', 15, 45],
    ['conf for confidence', '{"score": 15, "conf": 45}', 15, 45],
    ['single quotes', "{'score': 30, 'confidence': 65}", 30, 65],
    ['a trailing comma', '{"score": 30, "confidence": 65,}', 30, 65],
    ['bare names', '{score: -30, confidence: 65}', -30, 65],
    ['a leading plus', '{"score": +30, "confidence": 65}', 30, 65],
    ['a line of prose', 'Score: 40, confidence: 70%', 40, 70],
    ['a sentence', 'The score is -20 and my confidence is 55.', -20, 55],
    ['equals signs', 'score = 8; confidence = 12', 8, 12],
    ['"of"', 'A score of 40 with a confidence of 70 seems right.', 40, 70],
    ['a reply cut off before the closing brace', '{"score": 7, "confidence": 9', 7, 9],
    ['a brace inside a string', '{"note": "a } and a { in text", "score": 9, "confidence": 8}', 9, 8],
    ['a quote inside a string', '{"note": "she said \\"}\\"", "score": 3, "confidence": 4}', 3, 4],
  ])('reads %s', (_what, reply, score, conf) => {
    expect(parseReading(reply)).toEqual({ score, conf });
  });

  it('reads only what follows the thinking', () => {
    const thinking =
      '<think>My first guess is {"score": 90, "confidence": 90}, but the outlook was cut.</think>';
    expect(parseReading(`${thinking}\n{"score": -20, "confidence": 55}`)).toEqual({ score: -20, conf: 55 });
    expect(parseReading(`${thinking.toUpperCase()}score: -20, confidence: 55`)).toEqual({
      score: -20,
      conf: 55,
    });
    expect(parseReading(`${thinking} I would rather not say.`)).toBeNull();
    expect(parseReading(`<think>one</think>{"score": 1, "confidence": 2}<think>two</think>`)).toBeNull();
  });

  it('takes the last answer when there is more than one', () => {
    const reply =
      'At first: {"score": 80, "confidence": 20}. On reflection: {"score": -10, "confidence": 60}';
    expect(parseReading(reply)).toEqual({ score: -10, conf: 60 });
    expect(parseReading('score: 10, confidence: 5. No: score: 20, confidence: 30')).toEqual({
      score: 20,
      conf: 30,
    });
  });

  it('puts together a score and a confidence that came apart', () => {
    expect(parseReading('{"score": 40} {"confidence": 30}')).toEqual({ score: 40, conf: 30 });
    expect(parseReading('{"score": 40}\nconfidence: 30')).toEqual({ score: 40, conf: 30 });
  });

  it('keeps an answer that is followed by an object with no reading in it', () => {
    expect(parseReading('{"score": 25, "confidence": 40} {"note": "done"}')).toEqual({ score: 25, conf: 40 });
    expect(parseReading('{"score": 25, "confidence": 40} {"score": "n/a"}')).toEqual({ score: 25, conf: 40 });
  });

  it('reads fractions as shares of the full scale, when both numbers fit it', () => {
    expect(parseReading('{"score": 0.6, "confidence": 0.85}')).toEqual({ score: 60, conf: 85 });
    expect(parseReading('{"score": -0.25, "confidence": 1}')).toEqual({ score: -25, conf: 100 });
    expect(parseReading('{"score": 0, "confidence": 0.9}')).toEqual({ score: 0, conf: 90 });
    expect(parseReading('{"score": -1, "confidence": 0.5}')).toEqual({ score: -100, conf: 50 });
    expect(parseReading('score: .5, confidence: .75')).toEqual({ score: 50, conf: 75 });
  });

  it('leaves small whole numbers and mixed scales as they are', () => {
    expect(parseReading('{"score": 1, "confidence": 1}')).toEqual({ score: 1, conf: 1 });
    expect(parseReading('{"score": 0, "confidence": 1}')).toEqual({ score: 0, conf: 1 });
    expect(parseReading('{"score": 0, "confidence": 0}')).toEqual({ score: 0, conf: 0 });
    expect(parseReading('{"score": 0.4, "confidence": 60}')).toEqual({ score: 0, conf: 60 });
    expect(parseReading('{"score": 40, "confidence": 0.9}')).toEqual({ score: 40, conf: 1 });
  });

  it('rounds to whole numbers', () => {
    expect(parseReading('{"score": 12.6, "confidence": 49.5}')).toEqual({ score: 13, conf: 50 });
    expect(parseReading('{"score": -12.4, "confidence": 49.4}')).toEqual({ score: -12, conf: 49 });
  });

  it('clamps numbers that are out of range', () => {
    expect(parseReading('{"score": 250, "confidence": 140}')).toEqual({ score: 100, conf: 100 });
    expect(parseReading('{"score": -1000, "confidence": -5}')).toEqual({ score: -100, conf: 0 });
    expect(parseReading('{"score": 100, "confidence": 100}')).toEqual({ score: 100, conf: 100 });
    expect(parseReading('{"score": -100, "confidence": 0}')).toEqual({ score: -100, conf: 0 });
    expect(parseReading('{"score": 1e300, "confidence": 1e300}')).toEqual({ score: 100, conf: 100 });
  });

  it('never answers with a negative zero', () => {
    for (const reply of ['{"score": -0.2, "confidence": 50}', '{"score": -0, "confidence": -0.3}']) {
      const reading = parseReading(reply);
      expect(Object.is(reading?.score, 0)).toBe(true);
      expect(Object.is(reading?.conf, 0) || reading?.conf === 50).toBe(true);
    }
  });

  it.each([
    ['nothing', ''],
    ['white space', ' \n\t '],
    ['a refusal', 'I am not able to give financial advice.'],
    ['an empty object', '{}'],
    ['a score alone', '{"score": 40}'],
    ['a confidence alone', '{"confidence": 40}'],
    ['words for numbers', '{"score": "high", "confidence": "very"}'],
    ['a missing score', '{"score": null, "confidence": 50}'],
    ['true and false', '{"score": true, "confidence": false}'],
    ['numbers with no names', '[40, 70]'],
    ['a number too large to be one', '{"score": 1e9999, "confidence": 5}'],
    ['a number with an exponent in prose', 'score: 4e1, confidence: 70'],
    ['not a number', '{"score": "NaN", "confidence": "Infinity"}'],
    ['another word that ends in score', 'underscore: 5, confidence: 6'],
    ['the names with nothing after them', 'score and confidence'],
    [
      'the format it was shown',
      '{"score": <integer from -100 to 100>, "confidence": <integer from 0 to 100>}',
    ],
  ])('finds no reading in %s', (_what, reply) => {
    expect(parseReading(reply)).toBeNull();
  });

  it('answers with whole numbers in range, whatever it is given', () => {
    const replies = [
      '{"score": 33.333, "confidence": 66.666}',
      '{"score": "-99.5%", "confidence": "100.49"}',
      'score: -0.999, confidence: 0.001',
      '{"score": 5e-324, "confidence": 1e2}',
    ];
    for (const reply of replies) {
      const reading = parseReading(reply);
      expect(reading).not.toBeNull();
      expect(Number.isInteger(reading!.score)).toBe(true);
      expect(Number.isInteger(reading!.conf)).toBe(true);
      expect(Math.abs(reading!.score)).toBeLessThanOrEqual(100);
      expect(reading!.conf).toBeGreaterThanOrEqual(0);
      expect(reading!.conf).toBeLessThanOrEqual(100);
    }
  });
});
