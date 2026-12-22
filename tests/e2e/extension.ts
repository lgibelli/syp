import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test as base, chromium, type BrowserContext } from '@playwright/test';

const EXTENSION_PATH = path.resolve('dist/chrome-mv3');

/** Launches Chromium with the unpacked build loaded. Run `npm run build` first. */
export const test = base.extend<{
  /** Service hosts granted at install, because tests cannot answer Chrome's permission prompt. */
  grantedHosts: string[];
  context: BrowserContext;
  extensionId: string;
}>({
  grantedHosts: [[], { option: true }],
  context: async ({ grantedHosts }, use) => {
    if (!fs.existsSync(path.join(EXTENSION_PATH, 'manifest.json'))) {
      throw new Error(`No build at ${EXTENSION_PATH}. Run "npm run build" first.`);
    }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'syp-e2e-'));
    let extension = EXTENSION_PATH;
    if (grantedHosts.length > 0) {
      extension = path.join(tmp, 'extension');
      fs.cpSync(EXTENSION_PATH, extension, { recursive: true });
      const file = path.join(extension, 'manifest.json');
      const manifest = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
      manifest.host_permissions = grantedHosts;
      fs.writeFileSync(file, JSON.stringify(manifest));
    }
    const context = await chromium.launchPersistentContext(path.join(tmp, 'profile'), {
      channel: 'chromium',
      args: [
        `--disable-extensions-except=${extension}`,
        `--load-extension=${extension}`,
        // Tests never reach the real services: only routed requests get an answer.
        '--host-resolver-rules=MAP * ~NOTFOUND',
      ],
    });
    await use(context);
    await context.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  },
  extensionId: async ({ context }, use) => {
    let [worker] = context.serviceWorkers();
    worker ??= await context.waitForEvent('serviceworker');
    await use(worker.url().split('/')[2]!);
  },
});

export const expect = test.expect;
