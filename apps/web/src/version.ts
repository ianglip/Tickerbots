/**
 * The version of the game a player can read and quote: the commit this copy was built from and the day
 * of that commit. The build puts them in (vite.config.ts); a copy that was not built from a commit is
 * a development copy.
 */
export interface Build {
  /** The commit's short hash, or "dev". */
  hash: string;
  /** The commit's day as an ISO date ("2026-11-16"), or "". */
  date: string;
}

/** Put in by the build. It is not there when the code runs outside one, as the unit tests do. */
declare const __TB_BUILD__: Build | undefined;

export const BUILD: Build = typeof __TB_BUILD__ === 'undefined' ? { hash: 'dev', date: '' } : __TB_BUILD__;

/** "Version 33c84d3 of 16 November 2026", as the options and the crash screen show it. */
export function versionLine(build: Build = BUILD): string {
  if (build.hash === 'dev') return 'A development copy of the game';
  const day = new Date(`${build.date}T12:00:00Z`);
  if (Number.isNaN(day.getTime())) return `Version ${build.hash}`;
  const date = day.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return `Version ${build.hash} of ${date}`;
}
