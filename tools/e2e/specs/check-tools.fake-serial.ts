import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';

test('Check shows the spindle speeds in mounting plate tool order', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await ready(page);
  await page.locator('[data-job-step="place"]').click();
  await page.locator('[data-sample="mounting-plate"]').click();
  await expect(page.locator('[data-preview="file-name"]')).toHaveText('mounting-plate.nc');
  await page.locator('[data-job-step="check"]').click();
  const row = page.locator('[data-check="tools"]');
  await row.scrollIntoViewIfNeeded();
  const fits = await row.evaluate(el => el.getBoundingClientRect().right <= el.parentElement!.getBoundingClientRect().right + 1);
  expect(fits).toBe(true);
  const dir = process.env['RUN_VIEW_SHOTS'];
  if (dir) {
    await page.mouse.move(1000, 600);
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.evaluate(t => { document.documentElement.dataset['theme'] = t; }, theme);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `${dir}/tools-${theme}.png`, animations: 'disabled' });
    }
  }
  await expect(row).toContainText('T5 · 10 000 rpm\nT1 · 18 000 rpm');
});
