import { defineConfig } from '@playwright/test';

/**
 * End-to-end tests load the unpacked Chromium build from `dist/chrome-mv3`.
 * Run `npm run build` first. Tests that need a logged-in service are tagged
 * `@live` and skipped unless SYP_LIVE=1 (never in CI).
 */
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  // Each test runs its own browser and profile.
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: { trace: 'retain-on-failure' },
  grepInvert: process.env.SYP_LIVE ? undefined : /@live/,
});
