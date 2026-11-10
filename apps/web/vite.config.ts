import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { voiceLab } from '../../scripts/voice-lab.ts';

export default defineConfig({
  // voiceLab is dev-only and temporary: it lets the narrator be auditioned live (scripts/voice-lab.ts).
  plugins: [react(), voiceLab()],
  worker: { format: 'es' },
  server: {
    port: 5317,
    strictPort: true,
    // The local alpha server (npm run server) owns live sessions.
    proxy: {
      '/api': 'http://127.0.0.1:5318',
      '/ws': { target: 'ws://127.0.0.1:5318', ws: true },
    },
  },
});
