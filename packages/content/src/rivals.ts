/**
 * NPC personalities and lab archetypes. They are ordinary playbooks, written
 * with the same nodes players use, so a player can read one after beating it.
 * Each session jitters their constants so they cannot be memorised and farmed.
 */
import { type DeskSpec, type NewsItem, reader, runDesk } from '@tb/desk';
import { type FundConfig, Rng, type UnitClass } from '@tb/engine';
import {
  ACTION_BY_ID,
  act,
  chance,
  compile,
  controllerFor,
  type Playbook,
  playbook,
  s,
  when,
} from '@tb/playbook';
import { type AccountId, accountSpec } from './accounts.ts';

export interface RivalDef {
  id: string;
  name: string;
  cls: UnitClass;
  /** One-line scouting report shown before a match. */
  tell: string;
  playbook: Playbook;
  /** Trade type (default: the pit account). */
  account?: AccountId;
  /** A news desk of the rival's own. It only works on a day that has news. */
  desk?: DeskSpec;
}

const BUY = { side: 'buy' };
const SELL = { side: 'sell' };

export const RIVALS: RivalDef[] = [
  {
    id: 'larry',
    name: 'Lazy Larry',
    cls: 'maker',
    tell: 'Quotes a fair spread, but only refreshes every few ticks. When the real price jumps, his quotes are left behind.',
    playbook: playbook('larry', 'Lazy Larry', 'maker', [
      when(s('phase', { n: 4 }), '==', '0', [act('quote', { width: '1.2', skew: '30', size: '6' })], {
        note: 'only every 4th tick',
      }),
      act('hold'),
    ]),
  },
  {
    id: 'quinn',
    name: 'Quick Quinn',
    cls: 'scalper',
    tell: 'Watches every tick for quotes left on the wrong side of the real price and takes them instantly.',
    playbook: playbook('quinn', 'Quick Quinn', 'scalper', [
      when(
        s('edge', { side: -1 }),
        '>',
        '1.5',
        [act('take', { ...BUY, size: '50', vs: 'real', limit: '-1.5' })],
        {
          note: 'a rival ask is below the real price',
        },
      ),
      when(s('edge', { side: 1 }), '>', '1.5', [
        act('take', { ...SELL, size: '50', vs: 'real', limit: '-1.5' }),
      ]),
      when(s('position'), '!=', '0', [act('close', { pct: '100', mode: 'take' })], {
        note: 'get out at once, paying the spread',
      }),
      act('hold'),
    ]),
  },
  {
    id: 'pam',
    name: 'Panic Pam',
    cls: 'scalper',
    tell: 'Buys a little at a time, then sells a lot at once after a sharp drop. Her selling overshoots.',
    playbook: playbook('pam', 'Panic Pam', 'scalper', [
      when(
        s('ret', { n: 6 }),
        '<',
        { s: s('vol'), k: '-5' },
        [when(s('position'), '>', '-50', [act('take', { ...SELL, size: '40', limit: '1' })])],
        { note: 'a move of about 2σ down over 30 s' },
      ),
      when(s('position'), '<', '50', [
        when(s('ret', { n: 24 }), '>', '0', [act('take', { ...BUY, size: '15', limit: '0' })]),
      ]),
      act('hold'),
    ]),
  },
  {
    id: 'maya',
    name: 'Maya',
    cls: 'maker',
    tell: 'A careful maker: quotes widen when she is being picked off or volatility rises, and lean against her inventory.',
    playbook: playbook('maya', 'Maya', 'maker', [
      when(s('markout', { n: 12 }), '<', '-1', [act('quote', { width: '2.5', skew: '80', size: '10' })], {
        note: 'being picked off: widen',
      }),
      when(s('vol'), '>', '6', [act('quote', { width: '2', skew: '60', size: '12' })]),
      act('quote', { width: '1.1', skew: '60', size: '15' }),
    ]),
  },
  {
    id: 'pete',
    name: 'Penny Pete',
    cls: 'maker',
    tell: 'Never the widest, never the tightest: he steps one cent in front of whoever is quoting best. Quote wide and he takes your flow; quote tight and he follows you to widths where quotes are picked off.',
    playbook: playbook('pete', 'Penny Pete', 'maker', [
      act('quote', { vs: 'rival', improve: '1', floor: '1', width: '1.3', skew: '60', size: '10' }),
    ]),
  },
  {
    id: 'sam',
    name: 'Sly Sam',
    cls: 'scalper',
    tell: 'A patient sniper. He takes stale quotes like Quinn, then waits at the Street price to get out instead of paying the spread.',
    playbook: playbook('sam', 'Sly Sam', 'scalper', [
      when(s('edge', { side: -1 }), '>', '2', [act('take', { ...BUY, size: '30', vs: 'real', limit: '-2' })]),
      when(s('edge', { side: 1 }), '>', '2', [act('take', { ...SELL, size: '30', vs: 'real', limit: '-2' })]),
      when(s('position'), '!=', '0', [act('close', { pct: '100', mode: 'street' })], {
        note: 'exit patiently',
      }),
      act('hold'),
    ]),
  },
  {
    id: 'wade',
    name: 'Wide Wade',
    cls: 'maker',
    tell: 'Always quotes wide and big. Safe from snipers, but he rarely trades.',
    playbook: playbook('wade', 'Wide Wade', 'maker', [act('quote', { width: '3', skew: '50', size: '20' })]),
  },
  {
    id: 'ned',
    name: 'Noisy Ned',
    cls: 'scalper',
    tell: 'Trades at random, with no view on the price: someone has to be on the other side of him.',
    playbook: playbook('ned', 'Noisy Ned', 'scalper', [
      chance('6', [
        chance('50', [act('take', { ...BUY, size: '10', limit: '0' })]),
        act('take', { ...SELL, size: '10', limit: '0' }),
      ]),
      when(s('ticks_left'), '<', '3', [act('close', { pct: '100', mode: 'take' })]),
      act('hold'),
    ]),
  },
  {
    id: 'mo',
    name: 'Momentum Mo',
    cls: 'scalper',
    tell: 'Chases moves that already happened: he buys after a rise and sells after a fall.',
    playbook: playbook('mo', 'Momentum Mo', 'scalper', [
      when(s('ret', { n: 12 }), '>', '6', [
        when(s('position'), '<=', '0', [act('take', { ...BUY, size: '50', limit: '0' })]),
      ]),
      when(s('ret', { n: 12 }), '<', '-6', [
        when(s('position'), '>=', '0', [act('take', { ...SELL, size: '50', limit: '0' })]),
      ]),
      act('hold'),
    ]),
  },
  {
    id: 'hank',
    name: 'Headline Hank',
    cls: 'scalper',
    tell: 'Counts good and bad words in every headline and trades the moment one lands. Fast, and fooled by tricky wording and by loud stories about nothing.',
    desk: {
      readers: [reader({ id: 'hank-wire', model: 'lexicon', source: 'wire', minScore: 20, channel: 0 })],
    },
    playbook: playbook('hank', 'Headline Hank', 'scalper', [
      when(
        s('signal_age', { ch: 0 }),
        '<',
        '3',
        [
          when(s('signal', { ch: 0 }), '>', '30', [act('take', { ...BUY, size: '40' })]),
          when(s('signal', { ch: 0 }), '<', '-30', [act('take', { ...SELL, size: '40' })]),
        ],
        { note: 'a headline just landed' },
      ),
      when(s('signal_age', { ch: 0 }), '>', '30', [
        when(s('position'), '!=', '0', [act('close', { pct: '100', mode: 'take' })], {
          note: 'the story is old: get out',
        }),
      ]),
      act('hold'),
    ]),
  },
];

export const RIVAL_BY_ID = new Map(RIVALS.map((r) => [r.id, r]));

const DECIMAL = /^-?\d+(\.\d{1,4})?$/;

/** Scale a decimal string by (10000 + bps) / 10000, keeping at most 2 decimals. */
function scaleDecimal(x: string, bps: number): string {
  const v = Number(x);
  const scaled = Math.round(v * (10_000 + bps)) / 10_000;
  return String(Math.round(scaled * 100) / 100);
}

/**
 * Jitter a rival's constants by up to ±maxBps (default ±20%), deterministically
 * from a seed. Structure, sides and modes never change; only magnitudes do, and
 * action parameters stay inside their catalog ranges.
 */
export function jitter(pb: Playbook, seed: number, maxBps = 2_000): Playbook {
  const rng = new Rng(seed >>> 0, 0, 0x717);
  const out = JSON.parse(JSON.stringify(pb)) as Playbook;
  let draw = 0;
  const wiggle = (x: string): string => {
    if (!DECIMAL.test(x) || Number(x) === 0) return x;
    const bps = rng.below(2 * maxBps + 1, 0, 0, 9, draw++) - maxBps;
    return scaleDecimal(x, bps);
  };
  for (const node of Object.values(out.nodes)) {
    if (node.kind === 'if' && 'c' in node.rhs) node.rhs = { c: wiggle(node.rhs.c) };
    if (node.kind === 'chance') node.p = wiggle(node.p);
    if (node.kind === 'act' && node.p) {
      const specs = ACTION_BY_ID.get(node.a)?.params ?? [];
      for (const k of Object.keys(node.p)) {
        const spec = specs.find((x) => x.name === k);
        if (spec?.kind !== 'decimal') continue;
        let v = Number(wiggle(node.p[k]!));
        if (spec.min !== undefined) v = Math.max(spec.min, v);
        if (spec.max !== undefined) v = Math.min(spec.max, v);
        node.p[k] = String(v);
      }
    }
  }
  return out;
}

/** The news a desk can work on: the day's items, the stock traded and the session length. */
export interface NewsDay {
  news: readonly NewsItem[];
  symbol: string;
  ticks: number;
}

/** A rival as a fund of one unit, with its own desk's signals when the day has news. */
export function rivalFund(rival: RivalDef, pb: Playbook, capital: number, day?: NewsDay): FundConfig {
  return {
    name: rival.name,
    npc: true,
    units: [
      {
        name: rival.name,
        cls: rival.cls,
        pit: 0,
        capital,
        controller: controllerFor(compile(pb)),
        account: rival.account ? accountSpec(rival.account) : undefined,
      },
    ],
    signals:
      rival.desk && day
        ? runDesk(rival.desk, day.news, { symbol: day.symbol, ticks: day.ticks }).signals
        : undefined,
  };
}
