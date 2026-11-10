/**
 * Glossary words in running text: the right words are found, everyday uses of
 * the same words are left alone, and no text is lost on the way.
 */
import { describe, expect, it } from 'vitest';
import { LESSONS } from '../src/academy/lessons.ts';
import { GLOSSARY } from '../src/analyst/glossary.ts';
import { splitTerms } from '../src/analyst/terms.ts';
import { WALKS } from '../src/guide/walks/index.ts';

const found = (text: string) =>
  splitTerms(text)
    .filter((p) => p.term)
    .map((p) => `${p.text}=${p.term}`);

describe('splitTerms', () => {
  it('finds the words a new player meets first', () => {
    expect(found('Mark to market')).toEqual(['Mark to market=mark']);
    expect(found('It buys 480 SPY shares at the bell.')).toEqual([
      'SPY=spy',
      'shares=shares',
      'the bell=bell',
    ]);
    expect(found('Each tick it reads from Start.')).toEqual(['tick=tick']);
    expect(found('Positions still open are closed.')).toEqual(['Positions=position']);
  });

  it('keeps every character, in order', () => {
    const text = 'A 10 bp stop is usually hit long before the headline, so the bot pays the spread twice.';
    const pieces = splitTerms(text);
    expect(pieces.map((p) => p.text).join('')).toBe(text);
    for (const p of pieces) expect(text.slice(p.at, p.at + p.text.length)).toBe(p.text);
  });

  it('marks a term once per text', () => {
    expect(found('The spread is a toll. Wide spreads cost more than a narrow spread.')).toEqual([
      'spread=spread',
    ]);
  });

  it('prefers the longer phrase', () => {
    expect(found('a share of your position cap')).toEqual(['position cap=cap']);
    expect(found('The risk charge grows.')).toEqual(['risk charge=risk']);
    expect(found('a stop becomes a market order')).toEqual(['stop=stop', 'market order=marketOrder']);
    expect(found('it never pays the taker fee')).toEqual(['taker fee=fees']);
    expect(found('then cross the spread')).toEqual(['cross the spread=crossing']);
  });

  it('matches whole words only', () => {
    expect(found('The ticket was capped at a capital letter.')).toEqual(['ticket=ticket', 'capital=capital']);
    expect(found('Noisy Ned is stopping by, shortly.')).toEqual([]);
    expect(found('f* = μ ÷ σ² and σ_v ÷ (2σ_u), with σ alone')).toEqual(['σ=sigma']);
  });

  it('respects capitals where they carry the meaning', () => {
    expect(found('a quiet street, and the Street’s price')).toEqual(['the Street=street']);
    expect(found('The market moves. Compare Market moves with Fees.')).toEqual([
      'Market moves=weather',
      'Fees=fees',
    ]);
    expect(found('spy on a rival')).toEqual([]);
  });

  it('leaves everyday uses alone', () => {
    expect(found('Stop the bleeding, in order to win, as long as you can.')).toEqual([]);
    expect(found('the gap between the two curves')).toEqual([]);
    expect(found('a short-term move and a long record')).toEqual([]);
    expect(found('sells them if the open loss reaches 10 bp')).toEqual(['open loss=upnl', 'bp=bp']);
    expect(found('Loose stops cannot stop gaps.')).toEqual(['stops=stop', 'gaps=gap']);
    expect(found('whatever the market offers')).toEqual([]);
    expect(found('In exchange you pay no spread, as a share of all your trades.')).toEqual(['spread=spread']);
    expect(found('the price move per share of net order flow')).toEqual(['share=shares', 'order flow=flow']);
  });

  it('knows long from short only as positions', () => {
    expect(found('When you are long, skew lowers both quotes.')).toEqual([
      'are long=long',
      'skew=skew',
      'quotes=quote',
    ]);
    expect(found('It builds a short position')).toEqual(['short position=short']);
  });

  it('points only at terms the glossary defines', () => {
    const texts = [
      ...WALKS.flatMap((w) => [w.blurb, ...w.steps.flatMap((s) => [s.title, s.body])]),
      ...LESSONS.flatMap((l) => [
        l.title,
        l.skill,
        ...(l.predict ? [l.predict.question, l.predict.why] : []),
        ...l.params.map((p) => p.hint ?? ''),
        ...l.tiers.flatMap((t) => t.paragraphs),
        ...l.goals.map((g) => g.label),
      ]),
    ];
    let marked = 0;
    for (const text of texts) {
      const pieces = splitTerms(text);
      expect(pieces.map((p) => p.text).join('')).toBe(text);
      for (const p of pieces) {
        if (!p.term) continue;
        marked++;
        expect(GLOSSARY[p.term].what.length).toBeGreaterThan(20);
      }
    }
    // Every lesson explains several of its words.
    expect(marked).toBeGreaterThan(LESSONS.length * 10);
  });
});
