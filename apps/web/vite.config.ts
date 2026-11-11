import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { voiceLab } from '../../scripts/voice-lab.ts';

/**
 * Where the local server listens: TB_PORT, the same setting the server reads. TB_WEB_PORT moves this
 * dev server. Together they let a second copy of the game run against a second server, for example
 * while the recorder service keeps the usual ports for a live session.
 */
const SERVER = `127.0.0.1:${Number(process.env.TB_PORT ?? 5318)}`;
/** Where the competitive service listens when `npm run dev:alpha` runs it on this computer. */
const LADDER = `127.0.0.1:${Number(process.env.TB_LADDER_PORT ?? 8788)}`;

export default defineConfig({
  // voiceLab is dev-only and temporary: it lets the narrator be auditioned live (scripts/voice-lab.ts).
  plugins: [react(), voiceLab()],
  worker: { format: 'es' },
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
