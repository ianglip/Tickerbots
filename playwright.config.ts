import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'apps/web/e2e',
  timeout: 60_000,
  // Every test has a browser profile and a saved game of its own, so they run side by side: the
  // lessons alone are 28 tests of half a minute each. E2E_WORKERS sets how many at once.
  fullyParallel: true,
  workers: Number(process.env.E2E_WORKERS ?? 8),
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5317',
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: 'npm run dev -w @tb/web',
    url: 'http://localhost:5317',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
