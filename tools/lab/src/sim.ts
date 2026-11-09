/**
 * One lab match: a serialisable spec in, a compact outcome out. Runs in the
 * main thread (tests, --workers 0) or inside a pool worker.
 */
import {
  FillKind,
  type FundConfig,
  Match,
  type MatchConfig,
  RETAIL,
  results,
  STREET,
  scaledVolume,
  UNITS_PER_DOLLAR,
  type UnitClass,
} from '@tb/engine';
import { entrant, rivalController } from './entrants.ts';
import { applyOverrides, type Overrides } from './overrides.ts';
import { loadWindow, type WindowSpec } from './series.ts';
import { type Histogram, histAdd, histogram } from './stats.ts';

export interface MatchSpec {
  window: WindowSpec;
  /** Match seed: retail flow, tie-breaks, Chance nodes. */
  seed: number;
  /** Entrant ids; each is a single-unit fund, placed before the field. */
  entrants: string[];
  /** Unit class per entrant (defaults to each entrant's own class). */
  classes?: UnitClass[];
  /** NPC rival ids fielded behind the entrants. */
  field: string[];
  /** Jitter seed for the field NPCs; null = canonical constants. */
  jitterSeed: number | null;
  /** Capital per unit, dollars. */
  capitalUsd: number;
  params?: Overrides | null;
  /** Collect fill and Street statistics (calibration). */
  stats?: boolean;
}

export interface Split {
  spread: number;
  swept: number;
  take: number;
  weather: number;
  fees: number;
  rebates: number;
  closeFees: number;
}

export const SPLIT_KEYS = ['spread', 'swept', 'take', 'weather', 'fees', 'rebates', 'closeFees'] as const;

export interface FundOutcome {
  /** Entrant id for entrant funds, `npc:<rival id>` for field NPCs. */
  key: string;
  npc: boolean;
  /** Dollars. score = pnl - risk. */
  score: number;
  pnl: number;
  risk: number;
  split: Split;
  passiveQty: number;
  takenQty: number;
  fills: number;
  /** Maker quoting obligation met (bps of ticks), -1 for non-makers. */
  obligationBps: number;
}

export interface MatchStats {
  ticks: number;
  /** Consolidated real volume over the window, shares. */
  realVolume: number;
  /** |fill px - R| in bps, share-weighted, every non-flatten fill. */
  dev: Histogram;
  /** Same, only fills with a player unit on at least one side. */
  devPlayer: Histogram;
  /** |fill px - R| in Street half-spreads at the time of the fill, share-weighted. */
  devHalf: Histogram;
  qty: {
    /** Bot Take orders (aggressor is a unit). */
    botTake: number;
    /** Retail market orders. */
    retail: number;
    /** Retail shares that filled against player quotes rather than the Street. */
    retailVsPlayers: number;
    /** Player quotes swept by the arb. */
    sweep: number;
    /** New posts crossing each other. */
    cross: number;
    /** Passive shares filled by the Street / by player quotes (Take + Sweep + Cross). */
    streetPassive: number;
    playerPassive: number;
    flatten: number;
  };
  sweeps: number;
  /** Street: per-tick sums for averages. */
  halfBps: number;
  sigmaBps: number;
  /** Σ half / (σ·R) over ticks with σ > 0, and how many such ticks. */
  halfOverSigma: number;
  sigmaTicks: number;
  /** Ticks on which the σ term sat below the half-spread floor. */
  floorTicks: number;
  /** Realised per-tick variance of R, bps², summed over ticks. */
  realizedVarBps2: number;
  /** Window return in bps (last R vs first R). */
  returnBps: number;
}

export interface MatchOutcome {
  hash: number;
  /** First and last reference price of the window, units. */
  r0: number;
  rEnd: number;
  /** Realised per-tick volatility of R over the window, ppm. */
  sigmaPpm: number;
  funds: FundOutcome[];
  stats: MatchStats | null;
}

const toUsd = (u: number) => u / UNITS_PER_DOLLAR;

export async function buildConfig(spec: MatchSpec): Promise<MatchConfig> {
  const series = await loadWindow(spec.window);
  const capital = spec.capitalUsd * UNITS_PER_DOLLAR;
  const funds: FundConfig[] = spec.entrants.map((id, i) => {
    const def = entrant(id);
    return {
      name: id,
      units: [{ name: id, cls: spec.classes?.[i] ?? def.cls, pit: 0, capital, controller: def.make() }],
    };
  });
  spec.field.forEach((id, k) => {
    const rival = entrantRival(id);
    funds.push({
      name: `npc:${id}`,
      npc: true,
      units: [
        {
          name: rival.name,
          cls: rival.cls,
          pit: 0,
          capital,
          controller: rivalController(id, spec.jitterSeed, k),
        },
      ],
    });
  });
  return {
    seed: spec.seed >>> 0,
    series,
    pits: [{ symbol: spec.window.symbol }],
    funds,
    params: applyOverrides(spec.params),
  };
}

function entrantRival(id: string): { name: string; cls: UnitClass } {
  const e = entrant(id);
  if (e.kind === 'baseline') throw new Error(`field NPCs must be content rivals or variants, got "${id}"`);
  return e;
}

function newStats(): MatchStats {
  return {
    ticks: 0,
    realVolume: 0,
    dev: histogram(0.25, 800),
    devPlayer: histogram(0.25, 800),
    devHalf: histogram(0.02, 500),
    qty: {
      botTake: 0,
      retail: 0,
      retailVsPlayers: 0,
      sweep: 0,
      cross: 0,
      streetPassive: 0,
      playerPassive: 0,
      flatten: 0,
    },
    sweeps: 0,
    halfBps: 0,
    sigmaBps: 0,
    halfOverSigma: 0,
    sigmaTicks: 0,
    floorTicks: 0,
    realizedVarBps2: 0,
    returnBps: 0,
  };
}

function collect(m: Match, st: MatchStats, prevR: number): void {
  const pit = m.pits[0]!;
  const sp = m.params.street;
  st.ticks += 1;
  st.realVolume += scaledVolume(m.series.cols[pit.col]!, m.i - 1);
  st.halfBps += (pit.half / pit.r) * 1e4;
  st.sigmaBps += pit.sigmaPpm / 100;
  const sigmaUnits = (pit.r * pit.sigmaPpm) / 1e6;
  if (sigmaUnits > 0) {
    st.halfOverSigma += pit.half / sigmaUnits;
    st.sigmaTicks += 1;
  }
  if ((sigmaUnits * sp.kSigmaQ16) / 65_536 < Math.max(sp.minHalf, pit.baseHalf)) st.floorTicks += 1;
  if (prevR > 0) {
    const retBps = ((pit.r - prevR) / prevR) * 1e4;
    st.realizedVarBps2 += retBps * retBps;
  }
  for (const f of m.tickFills) {
    if (f.kind === FillKind.FLATTEN) {
      st.qty.flatten += f.qty;
      continue;
    }
    const dev = (Math.abs(f.px - f.r) / f.r) * 1e4;
    histAdd(st.dev, dev, f.qty);
    histAdd(st.devHalf, Math.abs(f.px - f.r) / pit.half, f.qty);
    if (f.taker >= 0 || f.maker >= 0) histAdd(st.devPlayer, dev, f.qty);
    if (f.kind === FillKind.SWEEP) {
      st.qty.sweep += f.qty;
      st.sweeps += 1;
    } else if (f.kind === FillKind.CROSS) st.qty.cross += f.qty;
    else if (f.taker === RETAIL) {
      st.qty.retail += f.qty;
      if (f.maker >= 0) st.qty.retailVsPlayers += f.qty;
    } else if (f.taker >= 0) st.qty.botTake += f.qty;
    if (f.maker === STREET) st.qty.streetPassive += f.qty;
    else if (f.maker >= 0) st.qty.playerPassive += f.qty;
  }
}

export function realizedSigmaPpm(r: Float64Array): number {
  let s2 = 0;
  for (let i = 1; i < r.length; i++) {
    const x = (r[i]! - r[i - 1]!) / r[i - 1]!;
    s2 += x * x;
  }
  return r.length > 1 ? Math.sqrt(s2 / (r.length - 1)) * 1e6 : 0;
}

/** Run one match to the end of its window. */
export async function runMatch(spec: MatchSpec): Promise<MatchOutcome> {
  const m = new Match(await buildConfig(spec));
  let stats: MatchStats | null = null;
  if (spec.stats) {
    stats = newStats();
    const r0 = m.series.cols[m.pits[0]!.col]!.r[0]!;
    let prev = 0;
    while (m.step()) {
      collect(m, stats, prev);
      prev = m.pits[0]!.r;
    }
    stats.returnBps = ((m.pits[0]!.r - r0) / r0) * 1e4;
  } else m.run();
  const funds = results(m).map((f, i): FundOutcome => {
    let oblig = -1;
    for (const x of f.units) if (x.obligationBps > oblig) oblig = x.obligationBps;
    return {
      key: i < spec.entrants.length ? spec.entrants[i]! : f.name,
      npc: f.npc,
      score: toUsd(f.score),
      pnl: toUsd(f.pnl),
      risk: toUsd(f.risk),
      split: {
        spread: toUsd(f.split.spread),
        swept: toUsd(f.split.swept),
        take: toUsd(f.split.take),
        weather: toUsd(f.split.weather),
        fees: toUsd(f.split.fees),
        rebates: toUsd(f.split.rebates),
        closeFees: toUsd(f.split.closeFees),
      },
      passiveQty: f.units.reduce((s, x) => s + x.passiveQty, 0),
      takenQty: f.units.reduce((s, x) => s + x.takenQty, 0),
      fills: f.units.reduce((s, x) => s + x.fills, 0),
      obligationBps: oblig,
    };
  });
  const col = m.series.cols[m.pits[0]!.col]!;
  return { hash: m.hash, r0: col.r[0]!, rEnd: m.pits[0]!.r, sigmaPpm: realizedSigmaPpm(col.r), funds, stats };
}
