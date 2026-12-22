import type { Page } from '@playwright/test';
import { expect, test } from './extension';
import { MockYtmusic, type MockTrack } from './mock-ytmusic';

const TRACKS: MockTrack[] = [
  { id: 'mockvideo01', title: 'Paper Lanterns', artist: 'Ada Vale', album: 'Dusk', length: '3:12' },
  { id: 'mockvideo02', title: 'Slow Harbor', artist: 'The Tides', album: 'Tidal', length: '4:01' },
  { id: 'mockvideo03', title: 'Northbound', artist: 'Kilo Pine', album: 'Miles', length: '2:48' },
];

test.use({ grantedHosts: ['https://music.youtube.com/*'] });

let ytm: MockYtmusic;
test.beforeEach(async ({ context }) => {
  ytm = new MockYtmusic();
  ytm.catalog = TRACKS;
  ytm.playlists = [{ id: 'PLmine', name: 'Evening Mix', tracks: TRACKS, privacy: 'PRIVATE' }];
  await ytm.attach(context);
});

async function openApp(page: Page, extensionId: string) {
  await page.goto(`chrome-extension://${extensionId}/app.html#/`);
}

/** Goes through the wizard up to (not including) Start: YouTube Music playlist to CSV. */
async function prepareExport(page: Page) {
  await page.locator('.service-card', { hasText: 'YouTube Music' }).click();
  await page.getByRole('cell', { name: 'Evening Mix' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'CSV', exact: true }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
}

/** Imports a plain list and starts copying it to YouTube Music. */
async function startImport(page: Page) {
  await page.setInputFiles('input[type=file]', {
    name: 'mine.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(TRACKS.map((t) => `${t.artist} - ${t.title}`).join('\n')),
  });
  await page.getByRole('button', { name: 'Next' }).click();
  await page.locator('.service-card', { hasText: 'YouTube Music' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByLabel(/Accept uncertain matches/).check();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByLabel('I understand').check();
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page).toHaveURL(/#\/jobs\//);
}

const status = (page: Page, text: string) =>
  expect(page.locator('h1 + .badge')).toHaveText(text, { timeout: 40_000 });

test('recovers when YouTube Music briefly answers as signed out', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await openApp(page, extensionId);
  await prepareExport(page);
  const loads = ytm.pageLoads;
  ytm.signedOutReads = 1;
  await page.getByRole('button', { name: 'Start' }).click();
  await status(page, 'Done');
  await expect(page.getByText('3 / 3 read')).toBeVisible();
  expect(ytm.pageLoads).toBe(loads + 1);
});

test('pauses with a clear reason when the session is really gone', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await openApp(page, extensionId);
  await prepareExport(page);
  ytm.signedOutReads = 1000;
  await page.getByRole('button', { name: 'Start' }).click();
  await status(page, 'Paused');
  await expect(page.getByText('The session expired')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open YouTube Music' })).toBeVisible();
  // Signing in again and resuming is enough.
  ytm.signedOutReads = 0;
  await page.getByRole('button', { name: 'Resume' }).click();
  await status(page, 'Done');
});

test('says so when a playlist is no longer available', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await openApp(page, extensionId);
  await prepareExport(page);
  ytm.hidden.add('PLmine');
  await page.getByRole('button', { name: 'Start' }).click();
  await status(page, 'Failed');
  await expect(page.locator('.banner.bad')).toContainText('did not return this playlist');
  await expect(page.locator('.banner.bad')).not.toContainText('may have changed');
});

test('does not add tracks twice when closed after sending them', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await openApp(page, extensionId);
  const closed = new Promise<void>((resolve) => {
    ytm.onAdded = async () => {
      ytm.onAdded = undefined;
      await page.close();
      resolve();
    };
  });
  await startImport(page);
  const url = page.url();
  await closed;

  const again = await context.newPage();
  await again.goto(url);
  await status(again, 'Interrupted');
  await again.getByRole('button', { name: 'Resume' }).click();
  await status(again, 'Done');
  await expect(again.getByText('3 existing')).toBeVisible();

  const created = ytm.playlists.filter((p) => p.id !== 'PLmine');
  expect(created).toHaveLength(1);
  expect(created[0]!.privacy).toBe('PRIVATE');
  expect(created[0]!.tracks.map((t) => t.id)).toEqual(TRACKS.map((t) => t.id));
  expect(ytm.adds).toHaveLength(1);
});
