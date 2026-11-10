import { synthSeries } from '@tb/engine';
import { describe, expect, it } from 'vitest';
import {
  bayesFeatures,
  COMPANIES,
  cleanReading,
  DEFAULT_WIRE,
  type DeskSpec,
  gradeDesk,
  llmRequests,
  MODELS,
  type NewsItem,
  type ReaderGrade,
  type ReaderSpec,
  readAlert,
  readBayes,
  reader,
  readerCost,
  readerLatency,
  readLexicon,
  readNumbers,
  runDesk,
  sameStory,
  synthWire,
  textHash,
  tokens,
} from '../src/index.ts';
import { BAYES, EXP_Q10 } from '../src/weights.ts';

const NOVA = COMPANIES[0]!;
const TICKS = 900;
const day = (seed: number, over: Partial<typeof DEFAULT_WIRE> = {}, company = NOVA) =>
  synthWire({ seed, company, ticks: TICKS, spec: { ...DEFAULT_WIRE, ...over } });

const item = (over: Partial<NewsItem> & Pick<NewsItem, 'id' | 'tick' | 'headline'>): NewsItem => ({
  symbol: 'NOVR',
  source: 'wire',
  kind: 'headline',
  body: '',
  ...over,
});
const ctx = { symbol: 'NOVR', ticks: TICKS };

describe('the synthetic wire', () => {
  it('is the same day for the same seed, and a different day for another', () => {
    expect(day(11)).toEqual(day(11));
    expect(day(11).items.map((i) => i.headline)).not.toEqual(day(12).items.map((i) => i.headline));
  });

  it('keeps items in order, inside the session, with ids in that order', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const d = day(seed, { reports: 1, rumours: 3 });
      expect(d.items.length).toBeGreaterThan(8);
      d.items.forEach((it, i) => {
        expect(it.id).toBe(`n${String(i).padStart(3, '0')}`);
        expect(it.tick).toBeGreaterThanOrEqual(0);
        expect(it.tick).toBeLessThan(TICKS);
        if (i > 0) expect(it.tick).toBeGreaterThanOrEqual(d.items[i - 1]!.tick);
      });
    }
  });

  it('moves the price once per true story, after the story is out', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const d = day(seed, { reports: 1, rumours: 3 });
      const movers = d.items.filter((i) => i.truth && i.truth.dir !== 0);
      // Every event belongs to at least one item, and no item points at a move that is not there.
      for (const m of movers) {
        const ev = d.events.find((e) => e.at === m.truth!.at);
        expect(ev?.movePpm).toBe(m.truth!.movePpm);
        expect(Math.sign(ev!.movePpm)).toBe(m.truth!.dir);
        expect(m.truth!.at).toBeGreaterThan(m.tick);
      }
      for (const e of d.events) expect(movers.some((m) => m.truth!.at === e.at)).toBe(true);
      // Stories never overlap: one move is over before the next begins.
      d.events.forEach((e, i) => {
        if (i > 0) expect(e.at).toBeGreaterThanOrEqual(d.events[i - 1]!.at + (d.events[i - 1]!.ramp ?? 1));
      });
    }
  });

  it('feeds the price series: the move shows up where the story says', () => {
    const d = day(5, { stories: 3, noise: 0, others: 0 });
    const series = synthSeries({
      seed: 5,
      ticks: TICKS,
      symbols: [{ symbol: 'NOVR', price: 500_000, volumePerTick: 20_000, sigmaPpm: 60, events: d.events }],
    });
    const r = series.cols[0]!.r;
    for (const e of d.events) {
      const before = r[e.at - 1]!;
      const after = r[e.at + (e.ramp ?? 1) - 1]!;
      const ppm = ((after - before) / before) * 1e6;
      // Within a third of the scripted size: the rest is ordinary noise over the ramp.
      expect(Math.sign(ppm)).toBe(Math.sign(e.movePpm));
      expect(Math.abs(ppm - e.movePpm)).toBeLessThan(Math.abs(e.movePpm) / 3 + 800);
    }
  });

  it('only ever names made-up companies', () => {
    const names = new Set(COMPANIES.map((c) => c.symbol));
    for (const it of day(3, { others: 6 }).items) expect(names.has(it.symbol)).toBe(true);
  });

  it('writes a true rumour and its confirmation as one story', () => {
    const d = day(9, { stories: 0, noise: 0, others: 0, rumours: 3, truePct: 100, repeatPct: 0 });
    const posts = d.items.filter((i) => i.source === 'chatter');
    expect(posts.length).toBe(3);
    for (const p of posts) {
      const confirmed = d.items.find((i) => i.source === 'wire' && i.truth!.at === p.truth!.at)!;
      expect(confirmed.tick - p.tick).toBeGreaterThanOrEqual(DEFAULT_WIRE.lead[0]);
      expect(confirmed.tick - p.tick).toBeLessThanOrEqual(DEFAULT_WIRE.lead[1]);
      expect(p.headline).toContain('$NOVR');
      expect(confirmed.headline).toContain('Nova Robotics');
    }
  });
});

describe('text helpers', () => {
  it('splits text into lower-case words, numbers and shouting', () => {
    expect(tokens("Nova's profit JUMPS 12.5% -- wow!!!")).toEqual([
      'nova',
      'profit',
      'jumps',
      '12.5',
      'wow',
      '!!',
    ]);
  });

  it('spots a repeat and tells two stories apart', () => {
    const a = tokens('Nova Robotics wins $40 million contract with Atlas Retail');
    expect(sameStory(a, tokens('Update: Nova Robotics wins $40 million contract with Atlas Retail'))).toBe(
      true,
    );
    expect(sameStory(a, tokens('Nova Robotics loses key contract with Atlas Retail'))).toBe(false);
  });

  it('hashes text the same way every time', () => {
    expect(textHash('abc')).toBe(textHash('abc'));
    expect(textHash('abc')).not.toBe(textHash('abd'));
    expect(textHash('abc')).toMatch(/^[0-9a-f]{8}$/);
  });

  it('drops filler words from classifier features but keeps the ones that flip a headline', () => {
    expect(bayesFeatures('will not renew the contract')).toEqual([
      'not',
      'not renew',
      'renew',
      'renew contract',
      'contract',
    ]);
  });
});

describe('the in-house models', () => {
  it('"any news" has no opinion and full confidence', () => {
    expect(readAlert()).toEqual({ score: 0, conf: 100 });
  });

  it('the word counter reads plain news', () => {
    expect(readLexicon('Nova Robotics wins $40 million contract with Atlas Retail').score).toBeGreaterThan(
      20,
    );
    expect(
      readLexicon('Nova Robotics recalls 12,000 warehouse robots units over safety fault').score,
    ).toBeLessThan(-20);
    expect(readLexicon('Nova Robotics opens new office in Leeds')).toEqual({ score: 0, conf: 0 });
  });

  it('the word counter is fooled by tricky wording and by loud noise', () => {
    expect(
      readLexicon('Nova Robotics fails to win approval for warehouse robots').score,
    ).toBeGreaterThanOrEqual(0);
    expect(readLexicon('Court dismisses lawsuit against Nova Robotics').score).toBeLessThan(0);
    expect(readLexicon('Nova Robotics wins best employer award in Leeds').score).toBeGreaterThan(20);
  });

  it("the word counter takes the player's own words over the house list", () => {
    const text = 'Atlas Retail doubles its warehouse robots order with Nova Robotics';
    expect(readLexicon(text).score).toBe(0);
    expect(readLexicon(text, { up: ['doubles'], down: [] }).score).toBeGreaterThan(20);
    // A house "good" word the player lists as bad counts as bad.
    expect(readLexicon('record run', { up: [], down: ['record'] }).score).toBeLessThan(0);
  });

  it('the report reader compares the numbers with what was expected', () => {
    const beat =
      'Revenue $2.10 billion vs. $2.00 billion expected. Earnings per share $1.30 vs. $1.21 expected.';
    const miss =
      'Revenue $1.90 billion vs. $2.00 billion expected. Earnings per share $1.10 vs. $1.21 expected.';
    expect(readNumbers(`${beat} Full-year sales outlook kept at $8.00 billion.`).score).toBeGreaterThan(0);
    expect(readNumbers(`${miss} Full-year sales outlook kept at $8.00 billion.`).score).toBeLessThan(0);
    // The outlook outweighs the quarter: a beat with a cut is bad news.
    const cut = readNumbers(`${beat} Full-year sales outlook cut to $7.60 billion from $8.00 billion.`);
    expect(cut.score).toBeLessThan(-20);
    expect(cut.conf).toBe(90);
    expect(
      readNumbers(`${miss} Full-year sales outlook raised to $8.40 billion from $8.00 billion.`).score,
    ).toBeGreaterThan(20);
    expect(readNumbers('Nova Robotics opens new office in Leeds')).toEqual({ score: 0, conf: 0 });
  });

  it('the classifier reads the phrases the word counter gets backwards', () => {
    expect(readBayes('Nova Robotics fails to win approval for warehouse robots').score).toBeLessThan(-20);
    expect(readBayes('Court dismisses lawsuit against Nova Robotics').score).toBeGreaterThan(20);
    expect(Math.abs(readBayes('Nova Robotics wins best employer award in Leeds').score)).toBeLessThan(20);
    expect(readBayes('zzz qqq')).toEqual({ score: 0, conf: 0 });
  });

  it('the classifier falls back on the word lists for words it never met', () => {
    expect(BAYES.feats.slashes).toBeUndefined();
    expect(
      readBayes('Nova Robotics slashes sales forecast on poor warehouse robots demand').score,
    ).toBeLessThan(-20);
  });

  it('ships a sane weight table', () => {
    expect(Object.keys(BAYES.feats).length).toBeGreaterThan(500);
    expect(EXP_Q10.length % 2).toBe(1);
    expect(EXP_Q10[(EXP_Q10.length - 1) >> 1]).toBe(1024);
    for (const row of Object.values(BAYES.feats)) expect(Math.max(...row)).toBe(0);
  });

  it("tidies a language model's answer into a legal reading", () => {
    expect(cleanReading({ score: 250.7, conf: -3 })).toEqual({ score: 100, conf: 0 });
    expect(cleanReading({ score: Number.NaN, conf: 55.9 })).toEqual({ score: 0, conf: 55 });
  });
});

describe('running a desk', () => {
  const news: NewsItem[] = [
    item({ id: 'a', tick: 10, headline: 'Nova Robotics wins $40 million contract with Atlas Retail' }),
    item({
      id: 'b',
      tick: 20,
      headline: 'Helix Bio recalls 12,000 heart drug units over safety fault',
      symbol: 'HLXB',
    }),
    item({ id: 'c', tick: 30, headline: 'Nova Robotics opens new office in Leeds' }),
    item({
      id: 'd',
      tick: 45,
      headline: 'Update: Nova Robotics wins $40 million contract with Atlas Retail',
    }),
    item({
      id: 'e',
      tick: 60,
      headline: '$NOVR to the moon!!! huge news coming, trust me',
      source: 'chatter',
      kind: 'post',
    }),
    item({ id: 'f', tick: 899, headline: 'Nova Robotics loses key contract with Atlas Retail' }),
  ];
  const one = (r: ReaderSpec) => runDesk({ readers: [r] }, news, ctx);

  it("delivers a reading after the model's delay and bills for it", () => {
    const run = one(reader({ id: 'w', model: 'lexicon', channel: 2 }));
    const first = run.signals[0]!;
    expect(first.tick).toBe(10 + MODELS.lexicon.latency);
    expect(first.ch).toBe(2);
    expect(first.score).toBeGreaterThan(0);
    expect(first.cost).toBe(MODELS.lexicon.cost);
    expect(run.bill).toBe(run.signals.reduce((s, e) => s + (e.cost ?? 0), 0));
  });

  it('charges double and takes a tick longer to read the whole item', () => {
    const head = reader({ id: 'h', model: 'bayes' });
    const full = reader({ id: 'f', model: 'bayes', part: 'full' });
    expect(readerLatency(full)).toBe(readerLatency(head) + 1);
    expect(readerCost(full)).toBe(readerCost(head) * 2);
    // The report reader always reads the whole item; "any news" never pays to.
    expect(readerLatency(reader({ id: 'n', model: 'numbers' }))).toBe(1);
    expect(readerLatency(reader({ id: 'a', model: 'alert', part: 'full' }))).toBe(0);
  });

  it('skips other companies for free when told to read only this stock', () => {
    const only = one(reader({ id: 'w', model: 'lexicon' }));
    expect(only.reads.find((r) => r.item === 'b')).toMatchObject({ status: 'other', cost: 0 });
    const all = one(reader({ id: 'w', model: 'lexicon', symbolOnly: false }));
    expect(all.reads.find((r) => r.item === 'b')).toMatchObject({ status: 'signal' });
    expect(all.signals.some((s) => s.tick === 21 && s.score < 0)).toBe(true);
  });

  it('applies the word filters before the model, for free', () => {
    const run = one(reader({ id: 'w', model: 'lexicon', include: ['contract'] }));
    expect(run.reads.filter((r) => r.status === 'filtered').map((r) => r.item)).toEqual(['c']);
    const hype = one(reader({ id: 'c', model: 'lexicon', source: 'chatter', exclude: ['!!'] }));
    expect(hype.reads).toEqual([expect.objectContaining({ item: 'e', status: 'filtered', cost: 0 })]);
    expect(hype.signals).toEqual([]);
  });

  it('drops a repeat inside the window and reads it outside', () => {
    expect(
      one(reader({ id: 'w', model: 'lexicon', dedupe: 40 })).reads.find((r) => r.item === 'd')!.status,
    ).toBe('repeat');
    expect(
      one(reader({ id: 'w', model: 'lexicon', dedupe: 30 })).reads.find((r) => r.item === 'd')!.status,
    ).toBe('signal');
    expect(one(reader({ id: 'w', model: 'lexicon' })).reads.find((r) => r.item === 'd')!.status).toBe(
      'signal',
    );
  });

  it('bills for a weak reading but hands the bots nothing', () => {
    const run = one(reader({ id: 'w', model: 'lexicon', minScore: 20 }));
    const weak = run.reads.find((r) => r.item === 'c')!;
    expect(weak).toMatchObject({ status: 'weak', cost: MODELS.lexicon.cost });
    expect(run.signals.find((s) => s.tick === weak.at)).toMatchObject({ ch: -1, cost: MODELS.lexicon.cost });
    const sure = one(reader({ id: 'w', model: 'lexicon', minConf: 101 }));
    expect(sure.signals.every((s) => s.ch === -1)).toBe(true);
  });

  it('drops a reading that would arrive after the bell', () => {
    const run = one(reader({ id: 'w', model: 'lexicon' }));
    expect(run.reads.find((r) => r.item === 'f')).toMatchObject({ status: 'late', cost: 0 });
    expect(run.signals.every((s) => s.tick < TICKS)).toBe(true);
  });

  it('keeps signals in tick order across readers', () => {
    const desk: DeskSpec = {
      readers: [
        reader({ id: 'slow', model: 'bayes', part: 'full' }),
        reader({ id: 'fast', model: 'alert', channel: 1 }),
      ],
    };
    const run = runDesk(desk, news, ctx);
    run.signals.forEach((s, i) => {
      if (i > 0) expect(s.tick).toBeGreaterThanOrEqual(run.signals[i - 1]!.tick);
    });
    expect(run.signals.filter((s) => s.ch === 1).length).toBe(4);
  });

  it('never reads more than four readers', () => {
    const many = Array.from({ length: 6 }, (_, i) => reader({ id: `r${i}`, model: 'alert' }));
    expect(new Set(runDesk({ readers: many }, news, ctx).reads.map((r) => r.reader)).size).toBe(4);
  });

  it('leaves a language model reader silent until its answers arrive', () => {
    const llm = reader({
      id: 'big',
      model: 'llm',
      source: 'chatter',
      llm: { provider: 'openai', key: 'house' },
    });
    const desk = { readers: [llm] };
    const silent = runDesk(desk, news, ctx);
    expect(silent).toMatchObject({ signals: [], bill: 0, unread: 1 });
    expect(llmRequests(desk, news, ctx)).toEqual([
      {
        reader: 'big',
        llm: llm.llm,
        items: [{ id: 'e', text: '$NOVR to the moon!!! huge news coming, trust me' }],
      },
    ]);
    const answered = runDesk(desk, news, { ...ctx, readings: { big: { e: { score: -4.2, conf: 180 } } } });
    expect(answered.signals).toEqual([
      { tick: 60 + MODELS.llm.latency, ch: 0, score: -4, conf: 100, cost: MODELS.llm.cost },
    ]);
    expect(answered.unread).toBe(0);
  });

  it('asks a language model only for what survives the transformers', () => {
    const llm = reader({ id: 'big', model: 'llm', dedupe: 40, llm: { provider: 'anthropic', key: 'own' } });
    const [req] = llmRequests({ readers: [llm] }, news, ctx);
    expect(req!.items.map((i) => i.id)).toEqual(['a', 'c']);
  });
});

describe('how good each model is on game days', () => {
  const sum = (r: ReaderSpec, days: number, over: Partial<typeof DEFAULT_WIRE> = {}): ReaderGrade => {
    const t: ReaderGrade = {
      reader: r.id,
      calls: 0,
      right: 0,
      wrong: 0,
      falseAlarms: 0,
      missed: 0,
      leadTicksX10: 0,
      bill: 0,
    };
    for (let seed = 1; seed <= days; seed++) {
      const company = COMPANIES[seed % COMPANIES.length]!;
      const d = day(1_000 + seed, { reports: 1, rumours: 3, ...over }, company);
      const desk = { readers: [r] };
      const g = gradeDesk(
        desk,
        d.items,
        runDesk(desk, d.items, { symbol: company.symbol, ticks: TICKS }),
      )[0]!;
      t.calls += g.calls;
      t.right += g.right;
      t.wrong += g.wrong;
      t.falseAlarms += g.falseAlarms;
      t.missed += g.missed;
    }
    return t;
  };

  it('the classifier beats the word counter on the wire, and removing repeats pays', () => {
    const words = sum(reader({ id: 'w', model: 'lexicon', dedupe: 80 }), 80);
    const bayes = sum(reader({ id: 'b', model: 'bayes', dedupe: 80 }), 80);
    const bayesRaw = sum(reader({ id: 'b', model: 'bayes' }), 80);
    expect(bayes.right).toBeGreaterThan(words.right);
    expect(bayes.wrong * 3).toBeLessThan(words.wrong);
    expect(bayes.falseAlarms * 2).toBeLessThan(words.falseAlarms);
    expect(bayes.falseAlarms * 3).toBeLessThan(bayesRaw.falseAlarms);
    // Not perfect: phrases it never trained on still catch it out now and then.
    expect(bayes.wrong + bayes.missed).toBeGreaterThan(0);
    expect(bayes.right * 100).toBeGreaterThan((bayes.right + bayes.wrong + bayes.missed) * 93);
  });

  it('the report reader is never wrong about a filing, and is ahead of the wire', () => {
    const g = sum(reader({ id: 'n', model: 'numbers', source: 'filings' }), 80);
    expect(g.wrong).toBe(0);
    expect(g.falseAlarms).toBe(0);
    expect(g.right).toBeGreaterThan(55);
  });

  it('chatter pays only a reader that can tell detail from noise', () => {
    const naive = sum(reader({ id: 'c', model: 'lexicon', source: 'chatter' }), 80);
    const picky = sum(
      reader({
        id: 'c',
        model: 'lexicon',
        source: 'chatter',
        exclude: ['!!', 'moon', 'trust', 'guaranteed'],
      }),
      80,
    );
    expect(naive.falseAlarms).toBeGreaterThan(naive.right);
    expect(picky.right).toBe(naive.right);
    expect(picky.falseAlarms * 2).toBeLessThan(naive.falseAlarms);
  });
});
