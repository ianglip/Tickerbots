/**
 * Calibration: does the virtual exchange behave like a market, and do the
 * baselines land where the design says they must?
 *
 * - Virtual fill price vs R: p50 / p95 of |px − R| in bps (share-weighted).
 * - Street half-spread vs per-tick σ, and how often the 0.5¢ floor binds.
 * - Retail share of virtual volume and of real volume; arb sweep rate.
 * - Baselines: idle P&L exactly 0; buy & hold ≈ real return − costs; momentum ≤ 0;
 *   a skilled maker > 0; the median fund > 0.
 */
import { UNITS_PER_DOLLAR } from '@tb/engine';
import type { SessionsResult } from './sessions.ts';
import type { MatchStats } from './sim.ts';
import { corr, histQuantile, mean, se } from './stats.ts';

export interface Check {
  name: string;
  value: string;
  target: string;
  ok: boolean;
  /** Raw numbers behind the check. */
  data?: Record<string, number>;
}

export interface MarketCalibration {
  sessions: number;
  ticks: number;
  devP50: number;
  devP95: number;
  devPlayerP50: number;
  devPlayerP95: number;
  /** |px − R| in Street half-spreads at fill time. */
  devHalfP50: number;
  devHalfP95: number;
  halfBps: number;
  sigmaBps: number;
  realizedSigmaBps: number;
  halfOverSigma: number;
  floorShare: number;
  /** Retail shares / all non-flatten virtual volume. */
  retailShare: number;
  /** Retail shares / real consolidated volume. */
  retailParticipation: number;
  /** Retail shares that player quotes captured (vs the Street). */
  retailToPlayers: number;
  /** Player passive shares that were arb sweeps. */
  sweepShare: number;
  sweepsPer100Ticks: number;
  botTakeShare: number;
}

export interface CalibrationResult {
  kind: 'calibration';
  created: string;
  formats: string[];
  market: Record<string, MarketCalibration>;
  checks: Check[];
  violations: number;
}

export function marketCalibration(s: MatchStats, sessions: number): MarketCalibration {
  const q = s.qty;
  const virtual = q.botTake + q.retail + q.sweep + q.cross;
  return {
    sessions,
    ticks: s.ticks,
    devP50: histQuantile(s.dev, 0.5),
    devP95: histQuantile(s.dev, 0.95),
    devPlayerP50: histQuantile(s.devPlayer, 0.5),
    devPlayerP95: histQuantile(s.devPlayer, 0.95),
    devHalfP50: histQuantile(s.devHalf, 0.5),
    devHalfP95: histQuantile(s.devHalf, 0.95),
    halfBps: s.halfBps / s.ticks,
    sigmaBps: s.sigmaBps / s.ticks,
    realizedSigmaBps: Math.sqrt(s.realizedVarBps2 / Math.max(1, s.ticks - sessions)),
    halfOverSigma: s.sigmaTicks ? s.halfOverSigma / s.sigmaTicks : Number.NaN,
    floorShare: s.floorTicks / s.ticks,
    retailShare: virtual ? q.retail / virtual : 0,
    retailParticipation: s.realVolume ? q.retail / s.realVolume : 0,
    retailToPlayers: q.retail ? q.retailVsPlayers / q.retail : 0,
    sweepShare: q.playerPassive ? q.sweep / q.playerPassive : 0,
    sweepsPer100Ticks: (100 * s.sweeps) / s.ticks,
    botTakeShare: virtual ? q.botTake / virtual : 0,
  };
}

const fmt = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : String(x));
const usd = (x: number) => `$${fmt(x, 0)}`;

/** Baseline checks for one format's sessions. */
export function baselineChecks(s: SessionsResult): Check[] {
  const checks: Check[] = [];
  const tag = s.format;
  const det = s.details;
  const idle = det.idle;
  if (idle) {
    // The zero line is about P&L: idle never trades. Its score can still be negative where a
    // format enforces a quoting obligation (sitting out is penalised there by design).
    const nonzero = idle.filter((d) => d.pnl !== 0).length;
    checks.push({
      name: `${tag}: idle P&L exactly 0`,
      value: nonzero ? `${nonzero}/${idle.length} sessions ≠ 0` : `0 in ${idle.length}/${idle.length}`,
      target: '= 0 every session',
      ok: nonzero === 0,
    });
  }
  const bh = det.buyhold;
  if (bh?.length) {
    // Real-return P&L of the position it holds; costs = that minus its actual P&L.
    const real = bh.map((d) => (d.takenQty * (d.rEnd - d.r0)) / UNITS_PER_DOLLAR);
    const pnl = bh.map((d) => d.pnl);
    const notional = bh.map((d) => (d.takenQty * d.r0) / UNITS_PER_DOLLAR);
    const costBps = bh.map((d, i) => (notional[i]! > 0 ? ((real[i]! - d.pnl) / notional[i]!) * 1e4 : 0));
    const c = corr(real, pnl);
    const cost = mean(costBps);
    checks.push({
      name: `${tag}: buy & hold ≈ real return − costs`,
      value: `corr ${fmt(c, 3)}, costs ${fmt(cost, 1)} bps (${fmt(Math.min(...costBps), 1)}–${fmt(Math.max(...costBps), 1)})`,
      target: 'corr ≥ 0.98, costs 0–15 bps',
      ok: c >= 0.98 && cost >= 0 && cost <= 15 && Math.min(...costBps) >= -0.01,
      data: { corr: c, costBps: cost },
    });
  }
  for (const id of ['momentum', 'mo']) {
    const d = det[id];
    if (!d?.length) continue;
    const sc = d.map((x) => x.score);
    const m = mean(sc);
    checks.push({
      name: `${tag}: naive momentum (${id}) ≤ 0`,
      value: `${usd(m)} ± ${usd(se(sc))}`,
      target: 'mean score ≤ 0',
      ok: m <= 0,
      data: { mean: m, se: se(sc) },
    });
  }
  for (const id of ['smart', 'maya']) {
    const d = det[id];
    if (!d?.length) continue;
    const sc = d.map((x) => x.score);
    const m = mean(sc);
    checks.push({
      name: `${tag}: skilled maker (${id}) > 0`,
      value: `${usd(m)} ± ${usd(se(sc))}`,
      target: 'mean score > 0',
      ok: m > 0,
      data: { mean: m, se: se(sc) },
    });
  }
  const med = s.medianFund;
  if (med.length) {
    const m = mean(med);
    const pos = med.filter((x) => x > 0).length / med.length;
    checks.push({
      name: `${tag}: median fund > 0`,
      value: `${usd(m)} mean; > 0 in ${(pos * 100).toFixed(0)}% of sessions`,
      target: 'mean of session medians > 0',
      ok: m > 0,
      data: { mean: m, positiveShare: pos },
    });
  }
  return checks;
}

export function calibrationFrom(sessions: SessionsResult[]): CalibrationResult {
  const market: Record<string, MarketCalibration> = {};
  const checks: Check[] = [];
  for (const s of sessions) {
    if (s.stats) {
      const n = s.pool.length * s.windows.length * s.seeds;
      const mc = marketCalibration(s.stats, n);
      market[s.format] = mc;
      checks.push({
        name: `${s.format}: virtual fill price vs R`,
        value: `p50 ${fmt(mc.devP50)} bps, p95 ${fmt(mc.devP95)} bps (${fmt(mc.devHalfP50)} / ${fmt(mc.devHalfP95)} half-spreads)`,
        target: 'p95 ≤ 2 half-spreads (retail slip cap)',
        ok: mc.devHalfP95 <= 2,
        data: { p50: mc.devP50, p95: mc.devP95, halfP50: mc.devHalfP50, halfP95: mc.devHalfP95 },
      });
    }
    checks.push(...baselineChecks(s));
  }
  return {
    kind: 'calibration',
    created: new Date().toISOString(),
    formats: sessions.map((s) => s.format),
    market,
    checks,
    violations: checks.filter((c) => !c.ok).length,
  };
}
