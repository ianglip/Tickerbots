import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { sitePages } from '../../scripts/site-pages.ts';
import { voiceLab } from '../../scripts/voice-lab.ts';

/**
 * Where the local server listens: TB_PORT, the same setting the server reads. TB_WEB_PORT moves this
 * dev server. Together they let a second copy of the game run against a second server, for example
 * while the recorder service keeps the usual ports for a live session.
 */
const SERVER = `127.0.0.1:${Number(process.env.TB_PORT ?? 5318)}`;
/** Where the competitive service listens when `npm run dev:alpha` runs it on this computer. */
const LADDER = `127.0.0.1:${Number(process.env.TB_LADDER_PORT ?? 8788)}`;

/**
 * The address a build is served from, such as "https://example.com" (`npm run build:alpha` sets it).
 * A link preview is fetched by another computer, so its picture's address has to be whole.
 */
const SITE = (process.env.TB_SITE_URL ?? '').replace(/\/+$/, '');

const file = (name: string) => fileURLToPath(new URL(name, import.meta.url));

/**
 * The commit this copy of the game is built from, and its date: what the player reads as the game's
 * version (src/version.ts). Away from the repository, or without git, it is "dev".
 */
function build(): { hash: string; date: string } {
  try {
    const [hash, date] = execFileSync('git', ['log', '-1', '--format=%h %cs'], {
      cwd: file('.'),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .trim()
      .split(' ');
    if (hash) return { hash, date: date ?? '' };
  } catch {
    // No git here: a development copy.
  }
  return { hash: 'dev', date: '' };
}

export default defineConfig({
  // voiceLab is dev-only and temporary: it lets the narrator be auditioned live (scripts/voice-lab.ts).
  // sitePages gives every page of the game its own title and description at its own address, and
  // answers any other address with 404.html (scripts/site-pages.ts).
  plugins: [react(), voiceLab(), sitePages({ hosted: process.env.VITE_HOSTED === '1', site: SITE })],
  worker: { format: 'es' },
  // A constant in the code, not a script in the page: the hosted build's headers forbid inline script.
  define: { __TB_BUILD__: JSON.stringify(build()) },
  // Two files are built: the game, and the "page not found" page.
  build: { rolldownOptions: { input: [file('./index.html'), file('./404.html')] } },
  server: {
    port: Number(process.env.TB_WEB_PORT ?? 5317),
    strictPort: true,
    // The local alpha server (npm run server) owns live sessions and the news desk's language models.
    // Competitive play is a service of its own, so its rule comes first: the first rule that fits wins.
    proxy: {
      '/api/ladder': `http://${LADDER}`,
      '/api': `http://${SERVER}`,
      '/ws': { target: `ws://${SERVER}`, ws: true },
    },
  },
});
