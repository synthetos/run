import { expect, test } from './fixtures.ts';
import { memberPage } from './memberFixture.ts';

test('a failed session read keeps the draft open through recovery without reloading', async ({ page }) => {
  const { change, failedRead, view, act } = await memberPage(page, 'light');
  await change('alice', true);
  await view('library');
  await page.locator('#library-tab-tools').click();
  await act('add-tool');
  const field = page.locator('[data-tool-field=diameter]');
  await field.fill('8.765');
  const start = await page.evaluate(() => performance.timeOrigin);
  await failedRead();
  await expect(field).toHaveValue('8.765');
  await expect(page.locator('[data-gate]')).toHaveCount(0);
  const good = page.waitForResponse(r => r.url().endsWith('/api/session') && r.ok());
  await change('alice');
  await (await good).json();
  await expect(field).toHaveValue('8.765');
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(start);
});

test('a failed initial session read binds no guest stores before recovery', async ({ page }) => {
  const { change } = await memberPage(page, 'light');
  await page.route('**/api/session', route => route.abort(), { times: 1 });
  await page.goto('/');
  await expect(page.locator('[data-gate=unavailable]')).toBeVisible();
  const start = await page.evaluate(() => performance.timeOrigin);
  await change('alice');
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(start);
});
