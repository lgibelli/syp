import { defineConfig } from '@playwright/test';

/** Renders the Chrome Web Store images: `npm run build && npm run store:assets`. */
export default defineConfig({
  testDir: 'tests/store',
  timeout: 200_000,
  fullyParallel: true,
  reporter: [['list']],
});
