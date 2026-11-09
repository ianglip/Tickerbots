import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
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
