/**
 * Write the lessons' marks afresh: play every lesson and every level's hints in a browser and keep the
 * fund each step begins with, in apps/web/src/guide/marks.json. A lesson picked up part-way, and a step
 * started again (in a lesson or in a level's hints), begin from these. Run it after changing what the
 * steps build: `npm run e2e` fails while a lesson or a level's hints no longer build what their marks say.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WALKS } from '../apps/web/src/guide/walks/index.ts';

// Written aside and put in place at the end: a file that changes under the dev server reloads the
// page a lesson is being played on.
const aside = mkdtempSync(join(tmpdir(), 'tickerbots-marks-'));
const run = spawnSync('npx', ['playwright', 'test', 'apps/web/e2e/lessons.spec.ts'], {
  stdio: 'inherit',
  env: { ...process.env, LESSON_MARKS: aside },
});
if (run.status !== 0) process.exit(run.status ?? 1);

// In the order the game lists them, a lesson or a level's hints to a block. A tour with no level
// builds nothing of its own, and keeps no marks.
const lessons: string[] = [];
for (const walk of WALKS) {
  const file = join(aside, `${walk.id}.json`);
  if (!existsSync(file)) throw new Error(`The lesson "${walk.id}" wrote no marks.`);
  const text = readFileSync(file, 'utf8').trim();
  const funds = (JSON.parse(text) as { funds: { drafts: object; setups: object }[] }).funds;
  const builds = funds.some((f) => Object.keys(f.drafts).length + Object.keys(f.setups).length > 0);
  if (builds) lessons.push(`${JSON.stringify(walk.id)}: ${text}`);
}
writeFileSync(
  fileURLToPath(new URL('../apps/web/src/guide/marks.json', import.meta.url)),
  `{\n${lessons.join(',\n')}\n}\n`,
);
console.log(`Marks of ${lessons.length} lessons written to apps/web/src/guide/marks.json.`);

// The house bots are the funds the lessons end with: write them afresh from the new marks.
const house = spawnSync('node', [fileURLToPath(new URL('./house.ts', import.meta.url))], {
  stdio: 'inherit',
});
if (house.status !== 0) process.exit(house.status ?? 1);
