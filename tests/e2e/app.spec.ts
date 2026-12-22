import path from 'node:path';
import { expect, test } from './extension';

test('the app page renders the wizard and the About notices', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/app.html#/`);
  await expect(page.getByRole('heading', { name: 'New transfer' })).toBeVisible();
  await expect(page.getByText('Spotify', { exact: true })).toBeVisible();
  await expect(page.getByText('YouTube Music', { exact: true })).toBeVisible();
  await page.goto(`chrome-extension://${extensionId}/app.html#/about`);
  await expect(page.getByText('ABSOLUTELY NO WARRANTY')).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'GNU Affero General Public License, version 3' }),
  ).toBeVisible();
});

test('imports a SYP file and exports it as CSV without any service', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/app.html#/`);
  await page.setInputFiles('input[type=file]', path.resolve('tests/e2e/fixtures/sample.syp.json'));
  await expect(page.getByText('Read sample.syp.json as syp')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'E2E Mix' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Second List' })).toBeVisible();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'CSV', exact: true }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByText('2 playlists (3 tracks)')).toBeVisible();
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page).toHaveURL(/#\/jobs\//);
  await expect(page.getByText('Done', { exact: true })).toBeVisible({ timeout: 15_000 });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download CSV' }).click(),
  ]);
  const file = await download.path();
  const text = (await import('node:fs')).readFileSync(file!, 'utf8');
  expect(text).toContain('Playlist,Track name,Artist name(s)');
  expect(text).toContain('E2E Mix,Blinding Lights,The Weeknd,After Hours,USUG11904206,200040');
  expect(text).toContain('Second List,Hello,Adele,25');
  await page.goto(`chrome-extension://${extensionId}/app.html#/jobs`);
  await expect(page.getByRole('link', { name: /sample.syp.json → CSV file/ })).toBeVisible();
});

test('settings page toggles persist', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/app.html#/settings`);
  const select = page.getByLabel('Rate preset');
  await expect(select).toHaveValue('gentle');
  await select.selectOption('normal');
  await page.reload();
  await expect(page.getByLabel('Rate preset')).toHaveValue('normal');
});
