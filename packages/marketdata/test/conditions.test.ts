import { describe, expect, it } from 'vitest';
import {
  CTA_CONDITIONS,
  classifyTrade,
  defaultListingExchange,
  describeConditions,
  UTP_CONDITIONS,
} from '../src/conditions.ts';

const cta = (c: string[], oddLotsSetR?: boolean) =>
  classifyTrade(c, 'A', oddLotsSetR === undefined ? {} : { oddLotsSetR });
const utp = (c: string[], oddLotsSetR?: boolean) =>
  classifyTrade(c, 'C', oddLotsSetR === undefined ? {} : { oddLotsSetR });

describe('trade conditions', () => {
  it('regular sales set R and count volume on both plans', () => {
    for (const c of [
      [],
      [' '],
      ['@'],
      ['@', 'F'],
      [' ', 'F'],
      ['@', 'X'],
      ['@', 'O'],
      ['@', '6'],
      ['@', '5'],
    ]) {
      expect(cta(c)).toMatchObject({ r: true, vol: true });
      expect(utp(c)).toMatchObject({ r: true, vol: true });
    }
    expect(utp(['@', 'Y'])).toMatchObject({ r: true, vol: true }); // yellow flag regular
    expect(utp(['@', '1'])).toMatchObject({ r: true, vol: true }); // stopped stock
    expect(cta([' ', 'E'])).toMatchObject({ r: true, vol: true }); // automatic execution
    expect(cta([' ', 'K'])).toMatchObject({ r: true, vol: true }); // rule 127/155
    expect(utp(['@', 'L'])).toMatchObject({ r: true, vol: true }); // sold last (in sequence)
  });

  it('excludes non-last-sale prints from R but keeps their volume', () => {
    const excluded: Array<[string, string[]]> = [
      ['average price (CTA B)', [' ', 'B']],
      ['cash (CTA C)', ['C']],
      ['next day (CTA N)', ['N']],
      ['seller (CTA R)', ['R']],
      ['prior reference price (CTA P)', [' ', 'P']],
      ['Form T (CTA T)', [' ', 'T']],
      ['extended hours out of sequence (CTA U)', [' ', 'U']],
      ['sold out of sequence (CTA Z)', [' ', 'Z']],
      ['derivatively priced (CTA 4)', [' ', '4']],
      ['QCT (CTA 7)', [' ', '7']],
      ['contingent (CTA V)', [' ', 'V']],
      ['price variation (CTA H)', [' ', 'H']],
    ];
    for (const [name, c] of excluded) expect(cta(c), name).toMatchObject({ r: false, vol: true });
    for (const c of [
      ['W'],
      ['C'],
      ['G'],
      ['P'],
      ['@', 'T'],
      ['@', 'U'],
      ['@', 'Z'],
      ['@', '4'],
      ['@', '7'],
      ['V'],
    ]) {
      expect(utp(c), c.join()).toMatchObject({ r: false, vol: true });
    }
  });

  it('official open/close and corrected close are neither R nor volume', () => {
    for (const code of ['M', 'Q', '9']) {
      expect(cta([' ', code])).toMatchObject({ r: false, vol: false });
      expect(utp(['@', code])).toMatchObject({ r: false, vol: false });
    }
  });

  it('odd lots always count toward volume and set R only behind the option', () => {
    expect(cta([' ', 'I'])).toMatchObject({ r: true, vol: true });
    expect(cta([' ', 'I'], false)).toMatchObject({ r: false, vol: true });
    expect(utp(['@', 'F', 'I'], false)).toMatchObject({ r: false, vol: true });
    expect(utp(['@', 'T', 'I'])).toMatchObject({ r: false, vol: true }); // still Form T
  });

  it('letters mean different things per plan', () => {
    expect(cta(['B'])).toMatchObject({ r: false, vol: true }); // CTA: average price
    expect(utp(['B'])).toMatchObject({ r: true, vol: true }); // UTP: bunched trade
    expect(cta([' ', 'E']).r).toBe(true); // CTA: automatic execution
    expect(utp(['@', 'E'])).toMatchObject({ r: false, vol: true }); // UTP: placeholder
    expect(classifyTrade(['B'], 'B').r).toBe(false); // tape B follows CTA
  });

  it('flags unknown codes conservatively', () => {
    expect(utp(['@', '%'])).toEqual({ r: false, vol: true, open: false, close: false, unknown: '%' });
  });

  it('marks opening and closing prints', () => {
    expect(utp(['@', 'O'])).toMatchObject({ open: true, close: false });
    expect(cta([' ', '6'])).toMatchObject({ open: false, close: true });
    expect(cta([' ', 'Q'])).toMatchObject({ open: true, r: false, vol: false });
    expect(defaultListingExchange('A')).toBe('N');
    expect(defaultListingExchange('C')).toBe('Q');
  });

  it('describes codes from the official tables', () => {
    expect(describeConditions(['@', 'F'], 'C')).toEqual(['Regular Sale', 'Intermarket Sweep']);
    expect(CTA_CONDITIONS['4']!.last).toBe('only');
    expect(UTP_CONDITIONS.L!.last).toBe('cond');
    expect(UTP_CONDITIONS['9']).toMatchObject({ highLow: true, volume: false });
  });
});
