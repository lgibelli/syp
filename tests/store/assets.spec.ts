import path from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { expect, test } from '../e2e/extension';
import { MockYtmusic, type MockTrack } from '../e2e/mock-ytmusic';

/** Invented artists, songs and playlists: no real catalogue, no real account. */
const track = (n: number, title: string, artist: string, album: string, length: string) =>
  ({ id: `mockvideo${String(n).padStart(2, '0')}`, title, artist, album, length }) as MockTrack;
const CATALOG: MockTrack[] = [
  track(1, 'Paper Lanterns', 'Ada Vale', 'Dusk Letters', '3:12'),
  track(2, 'Slow Harbor', 'The Tidewater Five', 'Low Season', '4:01'),
  track(3, 'Northbound', 'Kilo Pine', 'Mile Markers', '2:48'),
  track(4, 'Glass Orchard', 'Mira Solane', 'Glass Orchard', '3:35'),
  track(5, 'Copper Sky', 'Juno & the Lights', 'Afterglow', '3:57'),
  track(6, 'Second Summer', 'Ola Brandt', 'Second Summer', '3:20'),
  track(7, 'Night Ferry', 'Harbor Lights Trio', 'Crossings', '5:04'),
  track(8, 'Little Satellites', 'Pico Rey', 'Orbit', '2:59'),
];
const REVIEW: MockTrack[] = [
  track(21, 'Midnight Garden', 'Mira Solane', 'Night Bloom (Deluxe)', '3:58'),
  track(22, 'Midnight Garden (Live in Lisbon)', 'Mira Solane', 'Live in Lisbon', '4:26'),
  track(23, 'Midnight Garden', 'Lullaby Covers', 'Sleepy Hits', '3:20'),
];

const out = (name: string) => path.resolve('store-assets', name);

test.use({ grantedHosts: ['https://music.youtube.com/*'] });

let ytm: MockYtmusic;
let page: Page;
test.beforeEach(async ({ context, extensionId }) => {
  ytm = new MockYtmusic();
  ytm.catalog = [...CATALOG, ...REVIEW];
  const list = (id: string, name: string, count: number) => ({
    id,
    name,
    privacy: 'PRIVATE',
    tracks: Array.from({ length: count }, (_, i) => CATALOG[i % CATALOG.length]!),
  });
  ytm.playlists = [
    list('PLa', 'Evening Mix', 42),
    list('PLb', 'Road Trip 2026', 118),
    list('PLe', 'Rainy Sundays', 27),
  ];
  await ytm.attach(context);
  page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto(`chrome-extension://${extensionId}/app.html#/`);
});

async function copyToYoutubeMusic(playlists: Record<string, MockTrack[]>) {
  const rows = Object.entries(playlists).flatMap(([name, tracks]) =>
    tracks.map((t) => {
      const [m, s] = t.length.split(':').map(Number);
      return `${name},${t.title},${t.artist},${t.album},${(m! * 60 + s!) * 1000}`;
    }),
  );
  await page.setInputFiles('input[type=file]', {
    name: 'My playlists.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      ['Playlist,Track name,Artist name(s),Album,Duration (ms)', ...rows].join('\n'),
    ),
  });
  await page.getByRole('button', { name: 'Next' }).click();
  await page.locator('.service-card', { hasText: 'YouTube Music' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByLabel('I understand').check();
  await page.getByRole('button', { name: 'Start' }).click();
}

const status = (text: string) =>
  expect(page.locator('h1 + .badge')).toHaveText(text, { timeout: 170_000 });

test('choose playlists', async () => {
  await page.locator('.service-card', { hasText: 'YouTube Music' }).click();
  await expect(page.getByRole('cell', { name: 'Rainy Sundays' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('loading…')).toBeHidden({ timeout: 30_000 });
  for (const name of ['Evening Mix', 'Road Trip 2026', 'Rainy Sundays'])
    await page.getByRole('cell', { name }).click();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(500);
  await page.screenshot({ path: out('screenshot-1-choose-playlists-1280x800.png') });
});

test('review uncertain matches', async () => {
  const wanted = track(20, 'Midnight Garden', 'Mira Solane', 'Glass Orchard', '3:41');
  await copyToYoutubeMusic({ 'Evening Mix': [...CATALOG, wanted] });
  await status('Needs review');
  await page.screenshot({ path: out('screenshot-2-review-1280x800.png') });
});

test('finished copy', async () => {
  // Two playlists: the pause between creations makes this the slow one (about 90 s).
  await copyToYoutubeMusic({ 'Evening Mix': CATALOG, 'Road Trip 2026': CATALOG.slice(2) });
  await status('Done');
  await page.locator('summary', { hasText: 'Log' }).click();
  // Let the progress bar finish its transition.
  await page.waitForTimeout(1000);
  await page.screenshot({ path: out('screenshot-3-done-1280x800.png') });
});

test('promo tile', async () => {
  const browser = await chromium.launch();
  const tile = await browser.newPage({ viewport: { width: 440, height: 280 } });
  await tile.goto(`file://${path.resolve('store-assets/promo/small.html')}`);
  await tile.screenshot({ path: out('promo-small-440x280.png') });
  await browser.close();
});
