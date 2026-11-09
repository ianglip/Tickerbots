/**
 * Campaign chapter 1, "First Bell": five levels that each teach one idea.
 *
 * Every level runs on a practice market modelled on a real session (the real
 * replay takes over once the data feed is connected). Stars: ★ the objective on
 * the shown window, ★★ a craft goal, ★★★ robustness on hidden windows the
 * player never sees — the anti-overfitting lesson every quant learns.
 */
import {
  FillKind,
  type FrameSeries,
  Match,
  type MatchConfig,
  RETAIL,
  results,
  type SynthSymbol,
  synthSeries,
  UNITS_PER_DOLLAR,
  type UnitClass,
} from '@tb/engine';
import { act, compile, controllerFor, nodeCount, type Playbook, playbook, s, when } from '@tb/playbook';
import { jitter, RIVAL_BY_ID } from './rivals.ts';

export interface RealWindow {
  date: string;
  symbol: string;
  /** America/New_York, "HH:MM". */
  start: string;
  minutes: number;
}

export interface ScenarioDef {
  /** What the practice market is modelled on. */
  modelledOn: string;
  real: RealWindow;
  ticks: number;
  synth: SynthSymbol;
  /** Hidden windows randomise these so one memorised path cannot pass ★★★. */
  hidden: { flipEvents: boolean; driftRangePpm: number };
}

export type StarKind =
  | 'profit'
  | 'pnlAtLeast'
  | 'nodesAtMost'
  | 'passiveAtLeastPct'
  | 'inventoryWithin'
  | 'noLosingSnipes'
  | 'snipedAtMost'
  | 'hiddenMinPnlUsd'
  | 'hiddenMeanAtLeast'
  | 'hiddenWinsAtLeast';

export interface StarDef {
  kind: StarKind;
  value: number;
  label: string;
}

export interface LevelDef {
  id: string;
  title: string;
  lesson: string;
  brief: string;
  cls: UnitClass;
  tier: number;
  budget: number;
  capitalUsd: number;
  rivals: string[];
  scenario: ScenarioDef;
  starter: Playbook;
  stars: [StarDef, StarDef, StarDef];
  hiddenWindows: number;
}

export interface RunMetrics {
  pnlUsd: number;
  scoreUsd: number;
  nodes: number;
  passivePct: number;
  maxAbsPos: number;
  sniped: number;
  losingSnipes: number;
  fills: number;
}

export const LEVELS: LevelDef[] = [
  {
    id: 'L1',
    title: 'Ring the Bell',
    lesson: 'Your bot acts on rules, not hunches. Positions win or lose with the real price.',
    brief:
      'A headline is about to hit and the market will rip higher. Your starter bot buys once and holds. Run it, then make sure it can survive the days when the headline goes the other way.',
    cls: 'scalper',
    tier: 0,
    budget: 6,
    capitalUsd: 1_000_000,
    rivals: [],
    scenario: {
      modelledOn: 'SPY on 9 April 2025, 13:00–13:40 ET, around the tariff-pause headline',
      real: { date: '2025-04-09', symbol: 'SPY', start: '13:00', minutes: 40 },
      ticks: 480,
      synth: {
        symbol: 'SPY',
        price: 5_200_000,
        volumePerTick: 30_000,
        sigmaPpm: 180,
        events: [{ at: 216, movePpm: 18_000, sigmaMult: 3, ticks: 120 }],
        driftPpm: 8,
      },
      hidden: { flipEvents: true, driftRangePpm: 20 },
    },
    starter: playbook('l1-starter', 'Buy and hold', 'scalper', [
      when(s('position'), '==', '0', [act('take', { side: 'buy', size: '25' })], { note: 'if flat, buy' }),
    ]),
    stars: [
      { kind: 'profit', value: 0, label: 'Finish with a profit' },
      { kind: 'nodesAtMost', value: 4, label: 'Use at most 4 nodes' },
      { kind: 'hiddenMinPnlUsd', value: -1_500, label: 'Lose no more than $1,500 on any hidden day' },
    ],
    hiddenWindows: 10,
  },
  {
    id: 'L2',
    title: 'Spread Bites',
    lesson: 'Taking liquidity costs the spread every time. Posting lets others pay it to you.',
    brief:
      'A quiet midday. The starter bot flips in and out by taking, and the spread eats it alive. Stop the bleeding: get your fills by posting instead.',
    cls: 'scalper',
    tier: 1,
    budget: 8,
    capitalUsd: 1_000_000,
    rivals: ['ned'],
    scenario: {
      modelledOn: 'AAPL on a quiet afternoon',
      real: { date: '2025-06-18', symbol: 'AAPL', start: '12:30', minutes: 20 },
      ticks: 240,
      synth: { symbol: 'AAPL', price: 2_300_000, volumePerTick: 9_000, sigmaPpm: 110 },
      hidden: { flipEvents: false, driftRangePpm: 6 },
    },
    starter: playbook('l2-starter', 'Churn', 'scalper', [
      when(s('position'), '<=', '0', [act('take', { side: 'buy', size: '20' })]),
      act('take', { side: 'sell', size: '20' }),
    ]),
    stars: [
      {
        kind: 'pnlAtLeast',
        value: -2_000,
        label: 'Lose less than $2,000 (the churn bot loses about $13,700)',
      },
      { kind: 'passiveAtLeastPct', value: 60, label: 'Get at least 60% of your fills passively' },
      { kind: 'hiddenMeanAtLeast', value: -1_000, label: 'Average a loss under $1,000 on hidden days' },
    ],
    hiddenWindows: 10,
  },
  {
    id: 'L3',
    title: 'Quote Machine',
    lesson: 'A market maker earns the spread but carries inventory. Width and skew are the levers.',
    brief:
      'You are a Maker now: quote both sides and let retail pay you the spread. Halfway through, volatility triples. Keep earning without drowning in inventory.',
    cls: 'maker',
    tier: 2,
    budget: 10,
    capitalUsd: 1_000_000,
    rivals: ['wade', 'ned'],
    scenario: {
      modelledOn: 'MSFT through a 30-minute volatility burst',
      real: { date: '2025-04-30', symbol: 'MSFT', start: '15:30', minutes: 30 },
      ticks: 360,
      synth: {
        symbol: 'MSFT',
        price: 4_200_000,
        volumePerTick: 6_000,
        sigmaPpm: 140,
        events: [{ at: 180, movePpm: 0, sigmaMult: 3, ticks: 90 }],
      },
      hidden: { flipEvents: false, driftRangePpm: 10 },
    },
    starter: playbook('l3-starter', 'Street-width quotes', 'maker', [
      act('quote', { width: '1', skew: '0', size: '20' }),
    ]),
    stars: [
      { kind: 'profit', value: 0, label: 'Finish with a profit' },
      { kind: 'inventoryWithin', value: 300, label: 'Never hold more than 300 shares either way' },
      { kind: 'hiddenWinsAtLeast', value: 7, label: 'Profit on at least 7 of 10 hidden days' },
    ],
    hiddenWindows: 10,
  },
  {
    id: 'L4',
    title: 'Sniper',
    lesson: 'Quotes that are not refreshed go stale when the real price jumps. Stale quotes are free money.',
    brief:
      'Lazy Larry only updates his quotes every few ticks, and this open is jumpy. Watch for his quotes left on the wrong side of the real price and take them before the arb does. Then get out without handing the spread straight back.',
    cls: 'scalper',
    tier: 3,
    budget: 10,
    capitalUsd: 1_000_000,
    rivals: ['larry', 'ned'],
    scenario: {
      modelledOn: 'TSLA at the open on 5 August 2024',
      real: { date: '2024-08-05', symbol: 'TSLA', start: '09:30', minutes: 30 },
      ticks: 360,
      synth: { symbol: 'TSLA', price: 1_900_000, volumePerTick: 12_000, sigmaPpm: 420 },
      hidden: { flipEvents: false, driftRangePpm: 30 },
    },
    starter: playbook('l4-starter', 'Waiting', 'scalper', [act('hold')]),
    stars: [
      { kind: 'profit', value: 0, label: 'Finish with a profit' },
      { kind: 'noLosingSnipes', value: 0, label: 'No snipe that loses after fees' },
      { kind: 'hiddenWinsAtLeast', value: 8, label: 'Beat a jittered Larry on 8 of 10 hidden days' },
    ],
    hiddenWindows: 10,
  },
  {
    id: 'L5',
    title: 'Don’t Be Larry',
    lesson: 'Now you are the prey. Memory and randomness make you harder to read and harder to pick off.',
    brief:
      'Quick Quinn is in the pit and she snipes any quote the real price leaves behind. Your Maker from Quote Machine has to survive a gap-down open without feeding her.',
    cls: 'maker',
    tier: 4,
    budget: 14,
    capitalUsd: 1_000_000,
    rivals: ['quinn', 'ned', 'wade'],
    scenario: {
      modelledOn: 'NVDA at the open on 27 January 2025',
      real: { date: '2025-01-27', symbol: 'NVDA', start: '09:30', minutes: 30 },
      ticks: 360,
      synth: { symbol: 'NVDA', price: 1_240_000, volumePerTick: 40_000, sigmaPpm: 480, driftPpm: -18 },
      hidden: { flipEvents: false, driftRangePpm: 25 },
    },
    starter: playbook('l5-starter', 'Street-width quotes', 'maker', [
      act('quote', { width: '1', skew: '50', size: '15' }),
    ]),
    stars: [
      { kind: 'profit', value: 0, label: 'Finish with a profit' },
      { kind: 'snipedAtMost', value: 3, label: 'Get sniped no more than 3 times' },
      { kind: 'hiddenWinsAtLeast', value: 7, label: 'Profit on at least 7 of 10 hidden days' },
    ],
    hiddenWindows: 10,
  },
];

export const LEVEL_BY_ID = new Map(LEVELS.map((l) => [l.id, l]));

/**
 * The practice series for a level. variant 0 is the shown window; variants
 * 1..N are hidden windows with fresh noise, re-drawn drift and (optionally)
 * flipped scripted events.
 */
export function levelSeries(level: LevelDef, variant = 0): FrameSeries {
  const sc = level.scenario;
  let spec: SynthSymbol = sc.synth;
  if (variant > 0) {
    const r = (variant * 2_654_435_761) >>> 0;
    const flip = sc.hidden.flipEvents && (r & 1) === 1;
    const drift = ((r >>> 3) % (2 * sc.hidden.driftRangePpm + 1)) - sc.hidden.driftRangePpm;
    spec = {
      ...spec,
      driftPpm: drift,
      events: spec.events?.map((e) => ({
        ...e,
        movePpm: flip ? -e.movePpm : e.movePpm,
        at: e.at + ((r >>> 9) % 60) - 30,
      })),
    };
  }
  return synthSeries({
    seed: 1_000 + variant * 7_919 + level.id.charCodeAt(1),
    ticks: sc.ticks,
    symbols: [spec],
  });
}

export interface LevelRun {
  match: Match;
  metrics: RunMetrics;
  playerUnit: number;
}

export interface RunOptions {
  /** Keep the engine's per-tick recording (traces, series, fills). */
  record?: boolean;
  /** Called after every tick, e.g. to capture books for a viewer. */
  onTick?: (m: Match) => void;
}

/** Run a level's window with the player's playbook. Variant > 0 also jitters the rivals. */
export function runLevel(level: LevelDef, pb: Playbook, variant = 0, opts: RunOptions = {}): LevelRun {
  const record = opts.record ?? false;
  const series = levelSeries(level, variant);
  const capital = level.capitalUsd * UNITS_PER_DOLLAR;
  const cfg: MatchConfig = {
    seed: 77 + variant,
    series,
    pits: [{ symbol: level.scenario.synth.symbol }],
    funds: [
      {
        name: 'You',
        units: [{ name: pb.name, cls: level.cls, pit: 0, capital, controller: controllerFor(compile(pb)) }],
      },
      ...level.rivals.map((id, k) => {
        const rv = RIVAL_BY_ID.get(id)!;
        const rpb = variant > 0 ? jitter(rv.playbook, variant * 31 + k) : rv.playbook;
        return {
          name: rv.name,
          npc: true,
          units: [{ name: rv.name, cls: rv.cls, pit: 0, capital, controller: controllerFor(compile(rpb)) }],
        };
      }),
    ],
    record,
  };
  const m = new Match(cfg);
  const unit = 0;
  let maxAbsPos = 0;
  let sniped = 0;
  let losingSnipes = 0;
  const fee = m.params.fees.takerPerShare;
  while (m.step()) {
    opts.onTick?.(m);
    const u = m.units[unit]!;
    maxAbsPos = Math.max(maxAbsPos, Math.abs(u.pos));
    for (const f of m.tickFills) {
      if (f.maker === unit && f.taker !== RETAIL && f.kind !== FillKind.FLATTEN) {
        if (-f.side * (f.r - f.px) < 0) sniped += 1;
      }
      if (
        f.taker === unit &&
        f.kind === FillKind.TAKE &&
        f.side * (f.r - f.px) - fee < 0 &&
        isSnipe(f.px, f.r, f.side)
      ) {
        losingSnipes += 1;
      }
    }
  }
  const res = results(m).find((r) => r.id === 0)!;
  const u = res.units[0]!;
  const traded = u.passiveQty + u.takenQty;
  return {
    match: m,
    playerUnit: unit,
    metrics: {
      pnlUsd: Math.round(res.pnl / UNITS_PER_DOLLAR),
      scoreUsd: Math.round(res.score / UNITS_PER_DOLLAR),
      nodes: nodeCount(pb),
      passivePct: traded > 0 ? Math.round((u.passiveQty * 100) / traded) : 0,
      maxAbsPos,
      sniped,
      losingSnipes,
      fills: u.fills,
    },
  };
}

/** A take counts as a snipe when it was aimed at a quote on the wrong side of R. */
function isSnipe(px: number, r: number, side: 1 | -1): boolean {
  return side === 1 ? px <= r : px >= r;
}

export interface StarResult {
  def: StarDef;
  earned: boolean;
  detail: string;
}

/**
 * Evaluate all three stars. Stars judged on hidden windows use `hidden` when given:
 * the metrics of variants 1…hiddenWindows, in order. Otherwise those windows are run
 * here, and only when a hidden star needs them.
 */
export function evaluateStars(
  level: LevelDef,
  pb: Playbook,
  shown: RunMetrics,
  hidden?: RunMetrics[],
): StarResult[] {
  if (hidden && hidden.length !== level.hiddenWindows) {
    throw new Error(`${level.id}: expected ${level.hiddenWindows} hidden windows, got ${hidden.length}`);
  }
  const hiddenRuns = () => {
    hidden ??= Array.from({ length: level.hiddenWindows }, (_, k) => runLevel(level, pb, k + 1).metrics);
    return hidden;
  };
  return level.stars.map((def) => {
    switch (def.kind) {
      case 'profit':
        return {
          def,
          earned: shown.pnlUsd > def.value,
          detail: `P&L $${shown.pnlUsd.toLocaleString('en-US')}`,
        };
      case 'pnlAtLeast':
        return {
          def,
          earned: shown.pnlUsd >= def.value,
          detail: `P&L $${shown.pnlUsd.toLocaleString('en-US')}`,
        };
      case 'nodesAtMost':
        return { def, earned: shown.nodes <= def.value, detail: `${shown.nodes} nodes` };
      case 'passiveAtLeastPct':
        return { def, earned: shown.passivePct >= def.value, detail: `${shown.passivePct}% passive` };
      case 'inventoryWithin':
        return { def, earned: shown.maxAbsPos <= def.value, detail: `max ${shown.maxAbsPos} shares` };
      case 'noLosingSnipes':
        return {
          def,
          earned: shown.losingSnipes === 0 && shown.fills > 0,
          detail: `${shown.losingSnipes} losing snipes`,
        };
      case 'snipedAtMost':
        return { def, earned: shown.sniped <= def.value, detail: `sniped ${shown.sniped} times` };
      case 'hiddenMinPnlUsd': {
        const worst = Math.min(...hiddenRuns().map((h) => h.pnlUsd));
        return {
          def,
          earned: worst >= def.value,
          detail: `worst hidden day $${worst.toLocaleString('en-US')}`,
        };
      }
      case 'hiddenMeanAtLeast': {
        const hs = hiddenRuns();
        const mean = Math.round(hs.reduce((a, h) => a + h.pnlUsd, 0) / hs.length);
        return { def, earned: mean >= def.value, detail: `hidden average $${mean.toLocaleString('en-US')}` };
      }
      case 'hiddenWinsAtLeast': {
        const wins = hiddenRuns().filter((h) => h.pnlUsd > 0).length;
        return { def, earned: wins >= def.value, detail: `${wins} of ${level.hiddenWindows} hidden days` };
      }
      default:
        return { def, earned: false, detail: `unknown star ${String(def.kind)}` };
    }
  });
}
