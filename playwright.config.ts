import { defineConfig, devices } from '@playwright/test';

/**
 * GitHub sets CI on its runners (.github/workflows/ci.yml). A runner has two to four slow cores and
 * shares them, so there a test gets three times as long, and one that fails is tried twice more: a
 * lesson played from its first step to its last takes most of a minute on a fast machine, and a few
 * tests hold the page to a time (a key answered within 50 ms), which a machine that stalls can miss.
 * A test that passes only on a later try is listed as flaky.
 */
const CI = !!process.env.CI;

export default defineConfig({
  testDir: 'apps/web/e2e',
  timeout: CI ? 180_000 : 60_000,
  retries: CI ? 2 : 0,
  // Every test has a browser profile and a saved game of its own, so they run side by side: the
  // lessons alone are 28 tests of half a minute each. E2E_WORKERS sets how many at once.
  fullyParallel: true,
  workers: Number(process.env.E2E_WORKERS ?? 8),
  // On a runner a failure is also marked on the commit, beside the line that failed.
  reporter: CI ? [['list'], ['github']] : [['list']],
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
