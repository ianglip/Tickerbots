/**
 * Put the private alpha online: build the hosted web client (apps/web/src/hosted.ts) and upload it to
 * Cloudflare as the Worker in wrangler.jsonc.
 *
 * It builds in a fresh worktree at HEAD, never in this folder, so edits that are not committed (another
 * session's, or your own) never reach the testers. The checks and the unit tests run there first, and a
 * failure stops the upload.
 *
 * The browser tests (npm run e2e) do not run here. They are CI's job: .github/workflows/ci.yml runs them
 * on GitHub for every push. This script says so, and how to see that commit's run, and leaves it there.
 *
 *   npm run deploy:alpha                check, test, build and upload
 *   npm run deploy:alpha -- --dry-run   check, test and build; upload nothing
 *
 * Wrangler needs a Cloudflare login on this machine first: `npx wrangler login` (docs/alpha.md).
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dry = process.argv.includes('--dry-run');

function run(cmd: string, args: string[], cwd: string): string {
  const r = spawnSync(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
  process.stdout.write(r.stdout ?? '');
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (exit ${r.status ?? r.signal}).`);
  return (r.stdout ?? '').trim();
}

const root = run('git', ['rev-parse', '--show-toplevel'], process.cwd());
const sha = run('git', ['rev-parse', '--short', 'HEAD'], root);
const dir = mkdtempSync(join(tmpdir(), 'tickerbots-alpha-'));
console.log(`Building the alpha from ${sha} in ${dir}`);
/** What this script leaves to CI, said before the work and again after it. */
const CI_NOTE = [
  'The browser tests (npm run e2e) are not run here. They are CI’s job: GitHub runs them on every push',
  '(.github/workflows/ci.yml). To see how they went for this commit:',
  '  gh run list --workflow ci.yml --commit $(git rev-parse HEAD)',
].join('\n');
console.log(CI_NOTE);
run('git', ['worktree', 'add', '--detach', dir, 'HEAD'], root);
let failed = false;
try {
  run('npm', ['ci', '--no-audit', '--no-fund'], dir);
  run('npm', ['run', 'check'], dir);
  run('npm', ['test'], dir);
  run('npm', ['run', 'build:alpha'], dir);
  run('npx', ['wrangler', 'deploy', ...(dry ? ['--dry-run'] : ['--message', `alpha ${sha}`])], dir);
  console.log(dry ? `Built ${sha}; nothing uploaded (--dry-run).` : `The alpha now runs ${sha}.`);
  console.log(CI_NOTE);
} catch (err) {
  failed = true;
  console.error((err as Error).message);
} finally {
  run('git', ['worktree', 'remove', '--force', dir], root);
}
process.exit(failed ? 1 : 0);
