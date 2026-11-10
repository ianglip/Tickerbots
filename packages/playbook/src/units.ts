/**
 * Value units. Players write constants in display units; the engine works in
 * integers. Each unit has an internal scale per display unit.
 */
import { divFloor, mulDivRound, parseUnits } from '@tb/engine';

export type ValueUnit = 'cents' | 'bps' | 'pct' | 'shares' | 'ticks' | 'count' | 'usd' | 'x';

/** Internal integers per one display unit. */
export const UNIT_SCALE: Record<ValueUnit, number> = {
  cents: 100, // price distances: 1 cent = 100 units of $0.0001
  bps: 100, // relative moves: 1 bp = 100 ppm
  pct: 100, // shares of a whole: 1% = 100 bps
  shares: 1,
  ticks: 1,
  count: 1,
  usd: 10_000,
  x: 100, // multiples: 1× = 100
};

export const UNIT_LABEL: Record<ValueUnit, string> = {
  cents: '¢',
  bps: 'bp',
  pct: '%',
  shares: 'sh',
  ticks: 'ticks',
  count: '',
  usd: '$',
  x: '×',
};

/** Parse a display decimal ("1.5") into the unit's internal integer, exactly. */
export function parseValue(s: string, unit: ValueUnit): number {
  return mulDivRound(parseUnits(s), UNIT_SCALE[unit], 10_000);
}

/** Parse a plain decimal multiplier ("1.5") into 1/10,000ths. */
export function parseFactor(s: string): number {
  return parseUnits(s);
}

/** Format an internal integer back to a display string with up to `places` decimals. */
export function formatValue(v: number, unit: ValueUnit, places = 2): string {
  const scale = UNIT_SCALE[unit];
  if (scale === 1) return String(v);
  const neg = v < 0;
  const a = neg ? -v : v;
  const whole = divFloor(a, scale);
  let frac = String(a - whole * scale).padStart(String(scale).length - 1, '0');
  frac = frac.slice(0, places).replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}
