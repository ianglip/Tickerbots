/** Number formatting for whole-dollar game values (DayStats, metrics, deltas), and a level's one-line tag. */
import { type LevelDef, levelBots } from '@tb/content';

const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** $1,234 or −$1,234 (true minus sign). */
export function dollars(n: number): string {
  const r = Math.round(n);
  return `${r < 0 ? '−' : ''}$${nf.format(Math.abs(r))}`;
}

/** +$1,234, −$1,234 or $0: for changes. */
export function signedDollars(n: number): string {
  const r = Math.round(n);
  if (r === 0) return '$0';
  return `${r > 0 ? '+' : '−'}$${nf.format(Math.abs(r))}`;
}

/** Compact dollars for tight spots: $12.3k, −$1.2M. */
export function shortDollars(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e4) return `${sign}$${(a / 1e3).toFixed(0)}k`;
  if (a >= 1e3) return `${sign}$${(a / 1e3).toFixed(1)}k`;
  return dollars(n);
}

export function signed(n: number, digits = 0): string {
  const v = Number(n.toFixed(digits));
  if (v === 0) return '0';
  return `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(digits)}`;
}

export function mean(xs: readonly number[]): number {
  return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${nf.format(n)} ${n === 1 ? one : many}`;
}

/** "scalper", "scalper and maker" or "two scalpers": the classes of bot a level fields. */
export function botsWords(l: LevelDef): string {
  const bots = levelBots(l).map((b) => b.cls);
  return bots.length === 2 && bots[0] === bots[1] ? `two ${bots[0]}s` : bots.join(' and ');
}

/** "SPY, scalper" or "KRNL, scalper and maker": what a level trades and the bots you field in it. */
export function levelTag(l: LevelDef): string {
  return `${l.scenario.synth.symbol}, ${botsWords(l)}`;
}

/** "Apr 9, 2025" from an ISO date (read as a calendar date, not a moment). */
export function shortDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  return d.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
