/** The version a player can read: the commit a copy of the game was built from, and that commit's day. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUILD, versionLine } from '../src/version.ts';

describe('the version line', () => {
  it('names the commit and its day in words', () => {
    expect(versionLine({ hash: '33c84d3', date: '2026-11-16' })).toBe('Version 33c84d3 of 16 November 2026');
    // A day is a calendar day wherever the player is: it never slips to the day before.
    expect(versionLine({ hash: 'abc1234', date: '2026-01-01' })).toBe('Version abc1234 of 1 January 2026');
  });

  it('says so when the copy was not built from a commit', () => {
    expect(versionLine({ hash: 'dev', date: '' })).toBe('A development copy of the game');
    expect(versionLine({ hash: 'abc1234', date: '' })).toBe('Version abc1234');
    // Outside a build nothing puts the constant in: the unit tests are such a copy.
    expect(BUILD).toEqual({ hash: 'dev', date: '' });
  });

  it('is put in by the build as a constant, never as a script in the page', () => {
    const config = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8');
    expect(config).toContain('define: { __TB_BUILD__: JSON.stringify(build()) }');
    expect(readFileSync(new URL('../index.html', import.meta.url), 'utf8')).not.toContain('__TB_BUILD__');
  });
});
