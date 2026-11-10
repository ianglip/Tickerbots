/**
 * The synthetic wire: a day of news for one made-up company, and the price moves that news causes.
 *
 * The generator returns the items and, separately, the scripted moves to hand to `synthSeries`. A story
 * published at tick n starts to move the price a few ticks later and the move takes several ticks, so a
 * desk that reads quickly and correctly is ahead of the price. That lead is a rule of the game's
 * practice days. Real news days make no such promise.
 */
import { divFloor, Rng, Stream, type SynthSymbol } from '@tb/engine';
import * as T from './templates.ts';
import type { NewsItem, NewsKind, NewsSource, NewsTruth } from './types.ts';

export type SynthEvent = NonNullable<SynthSymbol['events']>[number];

export interface WireSpec {
  /** Wire stories that move the price. */
  stories: number;
  /** Of those, how many in a hundred are worded to fool a word counter. */
  trickyPct: number;
  /** Quarterly reports: a filing, then a wire headline two ticks later. */
  reports: number;
  /** Items about this company that move nothing. */
  noise: number;
  /** Of the noise, how many in a hundred use loud words. */
  loudPct: number;
  /** Items about other companies. */
  others: number;
  /** Posts on social chatter. */
  rumours: number;
  /** Of the rumours, how many in a hundred are true. */
  truePct: number;
  /** How many moving stories in a hundred are repeated later, when the move is over. */
  repeatPct: number;
  /** Smallest and largest move, in parts per million. */
  move: [number, number];
  /** Ticks from a wire headline to the first price move. */
  lag: [number, number];
  /** Ticks the move takes. */
  ramp: [number, number];
  /** Ticks a true rumour runs ahead of the wire. */
  lead: [number, number];
  /** Quiet ticks at each end of the day. */
  margin: number;
  /** Use the phrases the house classifier never trained on. True on game days. */
  fresh: boolean;
}

export const DEFAULT_WIRE: WireSpec = {
  stories: 4,
  trickyPct: 25,
  reports: 0,
  noise: 4,
  loudPct: 50,
  others: 2,
  rumours: 0,
  truePct: 30,
  repeatPct: 40,
  move: [8_000, 22_000],
  lag: [2, 4],
  ramp: [6, 10],
  lead: [10, 20],
  margin: 30,
  fresh: true,
};

export interface WireDay {
  items: NewsItem[];
  events: SynthEvent[];
}

interface Draft {
  tick: number;
  seq: number;
  symbol: string;
  source: NewsSource;
  kind: NewsKind;
  headline: string;
  body: string;
  truth: NewsTruth;
}

type Mover = 'story' | 'report' | 'rumour';

const money = (millions: number): string => {
  const cents = divFloor(millions, 10);
  return `$${divFloor(cents, 100)}.${String(cents % 100).padStart(2, '0')} billion`;
};
const dollars = (cents: number): string => `$${divFloor(cents, 100)}.${String(cents % 100).padStart(2, '0')}`;

/** A day of news for `company`, and the moves it causes. The same arguments always give the same day. */
export function synthWire(opts: {
  seed: number;
  company: T.Company;
  ticks: number;
  spec: WireSpec;
}): WireDay {
  const { company, ticks, spec } = opts;
  const rng = new Rng(opts.seed, 0, 0x4e455753);
  let n = 0;
  const below = (k: number): number => (k <= 1 ? 0 : rng.below(k, n++, 0, Stream.TEST));
  const between = (r: [number, number]): number => r[0] + below(r[1] - r[0] + 1);
  const pick = (list: readonly string[]): string => {
    const pool = spec.fresh ? list : list.filter((p) => !p.startsWith('*'));
    const p = pool[below(pool.length)]!;
    return p.startsWith('*') ? p.slice(1) : p;
  };
  const others = T.COMPANIES.filter((c) => c.symbol !== company.symbol);
  /** Fill a phrase's slots. `{$sym}` and `{$m}` are the same slots with a dollar sign in front. */
  const fill = (phrase: string, co: T.Company = company): string => {
    const partner = T.PARTNERS[below(T.PARTNERS.length)]!;
    const bank = T.BANKS[below(T.BANKS.length)]!;
    const city = T.CITIES[below(T.CITIES.length)]!;
    const m = String(40 + below(900));
    const k = String(5 + below(90));
    return phrase
      .replaceAll('{co}', co.name)
      .replaceAll('{$sym}', () => `$${co.symbol}`)
      .replaceAll('{sym}', co.symbol)
      .replaceAll('{product}', co.product)
      .replaceAll('{partner}', partner)
      .replaceAll('{bank}', bank)
      .replaceAll('{city}', city)
      .replaceAll('{$m}', () => `$${m}`)
      .replaceAll('{m}', m)
      .replaceAll('{k}', k);
  };
  const body = (dir: number): string => {
    const list = dir > 0 ? T.BODY_UP : dir < 0 ? T.BODY_DOWN : T.BODY_FLAT;
    const a = below(list.length);
    const b = (a + 1 + below(list.length - 1)) % list.length;
    return dir !== 0 && below(2) === 0 ? `${list[a]} ${list[b]}` : list[a]!;
  };

  const drafts: Draft[] = [];
  const events: SynthEvent[] = [];
  const add = (d: Omit<Draft, 'seq'>): void => {
    if (d.tick >= 0 && d.tick < ticks) drafts.push({ ...d, seq: drafts.length });
  };
  const still = (tick: number): NewsTruth => ({ dir: 0, movePpm: 0, at: tick });
  const wireStory = (tick: number, headline: string, truth: NewsTruth, text: string): void => {
    add({ tick, symbol: company.symbol, source: 'wire', kind: 'headline', headline, body: text, truth });
    if (below(100) < spec.repeatPct) {
      const later = tick + 20 + below(40);
      const prefix = below(2) === 0 ? 'Update: ' : 'Recap: ';
      add({
        tick: later,
        symbol: company.symbol,
        source: 'wire',
        kind: 'headline',
        headline: prefix + headline,
        body: text,
        truth: still(later),
      });
    }
  };

  // The stories that move the price each get a stretch of the day to themselves, in a shuffled order.
  const trueRumours = Math.min(spec.rumours, divFloor(spec.rumours * spec.truePct + 50, 100));
  const movers: Mover[] = [
    ...Array<Mover>(spec.stories).fill('story'),
    ...Array<Mover>(spec.reports).fill('report'),
    ...Array<Mover>(trueRumours).fill('rumour'),
  ];
  for (let i = movers.length - 1; i > 0; i--) {
    const j = below(i + 1);
    const tmp = movers[i]!;
    movers[i] = movers[j]!;
    movers[j] = tmp;
  }
  const span = Math.max(1, ticks - 2 * spec.margin);
  const slot = movers.length > 0 ? divFloor(span, movers.length) : span;
  // Room an episode needs after its first item: rumour lead, filing gap, lag, the move, and a pause.
  const tail = spec.lead[1] + 2 + spec.lag[1] + spec.ramp[1] + 12;

  movers.forEach((kind, i) => {
    const start = spec.margin + i * slot + below(Math.max(1, slot - tail));
    const dir: 1 | -1 = below(2) === 0 ? 1 : -1;
    const lag = between(spec.lag);
    const ramp = between(spec.ramp);
    let size = between(spec.move);
    let headTick = start;
    let headline: string;

    if (kind === 'report') {
      // Guidance decides the direction when it changes; otherwise the profit surprise does.
      const g = below(100);
      const guide = g < 35 ? 1 : g < 70 ? -1 : 0;
      const beat: 1 | -1 = guide === 0 ? dir : below(2) === 0 ? 1 : -1;
      const way: 1 | -1 = guide === 0 ? beat : guide > 0 ? 1 : -1;
      size = divFloor(size * (guide === 0 ? 7 : guide === beat ? 13 : 8), 10);
      const epsExp = 80 + below(270);
      const eps = epsExp + beat * Math.max(2, divFloor(epsExp * (2 + below(11)), 100));
      const revExp = 2_000 + below(8_000);
      const revWay = below(100) < 80 ? beat : -beat;
      const rev = revExp + revWay * divFloor(revExp * (5 + below(36)), 1_000);
      const outlookWas = revExp * 4;
      const outlook = outlookWas + guide * divFloor(outlookWas * (2 + below(5)), 100);
      const outlookLine =
        guide === 0
          ? `Full-year sales outlook kept at ${money(outlookWas)}.`
          : `Full-year sales outlook ${guide > 0 ? 'raised' : 'cut'} to ${money(outlook)} from ${money(outlookWas)}.`;
      const truth: NewsTruth = { dir: way, movePpm: way * size, at: start + 2 + lag };
      add({
        tick: start,
        symbol: company.symbol,
        source: 'filings',
        kind: 'report',
        headline: `${company.name} files quarterly report`,
        body: `Revenue ${money(rev)} vs. ${money(revExp)} expected. Earnings per share ${dollars(eps)} vs. ${dollars(epsExp)} expected. ${outlookLine}`,
        truth,
      });
      const verb = beat > 0 ? 'beats' : 'misses';
      headline =
        guide === 0
          ? `${company.name} ${beat > 0 ? 'tops' : 'falls short of'} quarterly profit estimates`
          : `${company.name} ${verb} profit estimates ${guide === beat ? 'and' : 'but'} ${guide > 0 ? 'raises' : 'cuts'} outlook`;
      headTick = start + 2;
      wireStory(headTick, headline, truth, body(way));
      events.push({ at: truth.at, movePpm: truth.movePpm, ramp, sigmaMult: 2, ticks: ramp + 10 });
      return;
    }

    if (kind === 'rumour') {
      headTick = start + between(spec.lead);
      const truth: NewsTruth = { dir, movePpm: dir * size, at: headTick + lag };
      // One fill for both halves, so the rumour and its confirmation name the same partner and sums.
      const [post, confirmed] = fill(pick(dir > 0 ? T.RUMOUR_TRUE_UP : T.RUMOUR_TRUE_DOWN)).split(
        T.CONFIRMED_BY,
      );
      add({
        tick: start,
        symbol: company.symbol,
        source: 'chatter',
        kind: 'post',
        headline: post!,
        body: '',
        truth,
      });
      headline = confirmed!;
      wireStory(headTick, headline, truth, body(dir));
      events.push({ at: truth.at, movePpm: truth.movePpm, ramp, sigmaMult: 2, ticks: ramp + 10 });
      return;
    }

    const tricky = below(100) < spec.trickyPct;
    headline = fill(
      pick(dir > 0 ? (tricky ? T.UP_TRICKY : T.UP_PLAIN) : tricky ? T.DOWN_TRICKY : T.DOWN_PLAIN),
    );
    const truth: NewsTruth = { dir, movePpm: dir * size, at: headTick + lag };
    wireStory(headTick, headline, truth, body(dir));
    events.push({ at: truth.at, movePpm: truth.movePpm, ramp, sigmaMult: 2, ticks: ramp + 10 });
  });

  const anywhere = (): number => spec.margin + below(span);
  for (let i = 0; i < spec.noise; i++) {
    const tick = anywhere();
    const loud = below(100) < spec.loudPct;
    add({
      tick,
      symbol: company.symbol,
      source: 'wire',
      kind: 'headline',
      headline: fill(pick(loud ? T.NOISE_LOUD : T.NOISE_PLAIN)),
      body: body(0),
      truth: still(tick),
    });
  }
  for (let i = 0; i < spec.others; i++) {
    const tick = anywhere();
    const other = others[below(others.length)]!;
    const up = below(2) === 0;
    add({
      tick,
      symbol: other.symbol,
      source: 'wire',
      kind: 'headline',
      headline: fill(pick(up ? T.UP_PLAIN : T.DOWN_PLAIN), other),
      body: body(up ? 1 : -1),
      truth: still(tick),
    });
  }
  for (let i = 0; i < spec.rumours - trueRumours; i++) {
    const tick = anywhere();
    add({
      tick,
      symbol: company.symbol,
      source: 'chatter',
      kind: 'post',
      headline: fill(pick(T.RUMOUR_FALSE)),
      body: '',
      truth: still(tick),
    });
  }

  drafts.sort((a, b) => a.tick - b.tick || a.seq - b.seq);
  events.sort((a, b) => a.at - b.at);
  const items = drafts.map(
    (d, i): NewsItem => ({
      id: `n${String(i).padStart(3, '0')}`,
      tick: d.tick,
      symbol: d.symbol,
      source: d.source,
      kind: d.kind,
      headline: d.headline,
      body: d.body,
      truth: d.truth,
    }),
  );
  return { items, events };
}
