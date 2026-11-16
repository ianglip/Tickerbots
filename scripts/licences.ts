/**
 * Write the licence notices of what the game is built with to apps/web/public/licences.txt.
 *
 * The game's files carry fonts and code that others made (apps/web/src/ui/credits.ts lists them), and
 * their licences ask that the copyright notice and the licence's text travel with every copy. A built
 * script has its comments stripped, so the notices go in one plain file of the site, which the Credits
 * list in the options links to. Each notice is the package's own licence file, word for word.
 *
 * Run it after adding, removing or updating one of those packages: `node scripts/licences.ts`.
 * `npm test` fails while the file is behind what is installed.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODE, type Credit, FONTS, ORGAN } from '../apps/web/src/ui/credits.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** Where a package of the web client is installed: its own folder, or the repository's. */
const HOMES = ['apps/web/node_modules', 'node_modules'];

const RULE = '='.repeat(78);

const APACHE = 'Apache License 2.0';
/** Whether a notice holds the Apache licence's whole text, not only the short form that points at it. */
const whole = (notice: string): boolean => notice.includes('TERMS AND CONDITIONS FOR USE');

function home(pkg: string): string {
  const dir = HOMES.map((h) => join(ROOT, h, pkg)).find((d) => existsSync(join(d, 'package.json')));
  if (!dir) throw new Error(`"${pkg}" is not installed.`);
  return dir;
}

/** The version of a package as it is installed. */
export function versionOf(pkg: string): string {
  return (JSON.parse(readFileSync(join(home(pkg), 'package.json'), 'utf8')) as { version: string }).version;
}

/** A package's own licence file, with line ends and trailing space evened out. */
function noticeOf(pkg: string): string {
  const dir = home(pkg);
  const file = readdirSync(dir).find((f) => /^licen[cs]e(\.(md|txt))?$/i.test(f));
  if (!file) throw new Error(`"${pkg}" has no licence file.`);
  return readFileSync(join(dir, file), 'utf8')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();
}

function section(credit: Credit): string {
  const head = [
    RULE,
    credit.name,
    credit.pkgs.map((p) => `${p} ${versionOf(p)}`).join(', '),
    credit.licence,
    RULE,
  ];
  // Packages of one project mostly share one notice: it is printed once, under the packages it covers.
  const notices = new Map<string, string[]>();
  for (const pkg of credit.pkgs) {
    const text = noticeOf(pkg);
    notices.set(text, [...(notices.get(text) ?? []), pkg]);
  }
  const body = [...notices].map(([text, pkgs]) =>
    notices.size > 1 ? `${pkgs.join(', ')}:\n\n${text}` : text,
  );
  // A package may ship only the short form of the Apache licence, which points at its text: the text
  // is in this file under the package that ships it whole.
  if (credit.licence === APACHE && !body.some(whole)) {
    const other = CODE.find((c) => c.licence === APACHE && c.pkgs.some((p) => whole(noticeOf(p))));
    if (!other) throw new Error(`No package ships the text of the ${APACHE}.`);
    body.push(`(The full text of the ${APACHE} is in this file, under ${other.name}.)`);
  }
  return `${head.join('\n')}\n\n${body.join('\n\n')}\n`;
}

export function licencesText(): string {
  const intro = [
    'Tickerbots: licence notices',
    '',
    'The game is built with fonts and code that others made. Their licences ask that these notices',
    'travel with every copy of it. Each one below is the text its makers ship, word for word.',
    'The Credits list in the game (Options, Credits) names them all.',
    '',
    `The organ in the music is a ${ORGAN.name}, from`,
    `${ORGAN.from}, released under ${ORGAN.licence}, which asks for`,
    'no notice.',
    '',
    '',
  ];
  return `${intro.join('\n')}${[...FONTS, ...CODE].map(section).join('\n\n')}`;
}

export const LICENCES_PATH = join(ROOT, 'apps/web/public/licences.txt');

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(LICENCES_PATH, licencesText());
  const n = [...FONTS, ...CODE].reduce((sum, c) => sum + c.pkgs.length, 0);
  console.log(`Licence notices of ${n} packages written to apps/web/public/licences.txt.`);
}
