import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

const testRoots = ['packages/*/test', 'apps/*/test', 'tools/*/test', 'scripts/test'];

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: testRoots.map((root) => `${root}/**/*.test.ts`),
          exclude: ['**/node_modules/**', '**/*.browser.test.ts'],
        },
      },
      {
        // Determinism guard: the same engine code must produce bit-identical
        // results in every JS engine a player might use.
        test: {
          name: 'browser',
          include: testRoots.map((root) => `${root}/**/*.browser.test.ts`),
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: 'chromium' }, { browser: 'firefox' }, { browser: 'webkit' }],
          },
        },
      },
    ],
  },
});
