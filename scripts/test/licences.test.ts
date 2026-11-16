import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CODE, FONTS, NOTICES, ORGAN } from '../../apps/web/src/ui/credits.ts';
import { LICENCES_PATH, licencesText, versionOf } from '../licences.ts';

const WEB = fileURLToPath(new URL('../../apps/web/package.json', import.meta.url));
const credited = [...FONTS, ...CODE];

describe('the credits', () => {
  it('name every package the web client ships with', () => {
    const { dependencies } = JSON.parse(readFileSync(WEB, 'utf8')) as {
      dependencies: Record<string, string>;
    };
    const named = new Set(credited.flatMap((c) => c.pkgs));
    for (const pkg of Object.keys(dependencies)) expect(named, pkg).toContain(pkg);
    // No package is credited twice.
    expect(named.size).toBe(credited.reduce((n, c) => n + c.pkgs.length, 0));
  });

  it('say each licence by its own name', () => {
    for (const c of credited) {
      expect(c.licence, c.name).toMatch(
        /^(MIT License|ISC License|Apache License 2\.0|SIL Open Font License 1\.1)$/,
      );
      expect(c.use, c.name).not.toMatch(/\.$/);
    }
    expect(ORGAN.licence).toBe('CC0 1.0');
  });
});

describe('the licence notices', () => {
  const text = readFileSync(LICENCES_PATH, 'utf8');

  it('are the installed packages’ own: run `node scripts/licences.ts` after one changes', () => {
    expect(text).toBe(licencesText());
  });

  it('are the file the credits link to', () => {
    expect(LICENCES_PATH.endsWith(`/public${NOTICES}`)).toBe(true);
  });

  it('carry every package’s version and the text its licence asks to travel with it', () => {
    for (const c of credited) {
      for (const pkg of c.pkgs) expect(text, pkg).toContain(`${pkg} ${versionOf(pkg)}`);
    }
    // Each kind of licence is there in full.
    expect(text).toContain('Permission is hereby granted, free of charge, to any person obtaining a copy');
    expect(text).toContain('Permission to use, copy, modify, and/or distribute this software');
    expect(text).toContain('TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION');
    expect(text).toContain('SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007');
    for (const c of credited) expect(text, c.name).toContain(c.by);
  });
});
