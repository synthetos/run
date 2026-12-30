/** A new job's stock is MDF, not aluminium (first-time walk 2026-11-08, C14). */
import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';

test('a fresh draft plans on MDF, and Analyze says so', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.locator('[data-job-step="stock"]').click();
  const material = page.locator('[data-job-panel="stock"] select').filter({ hasText: 'MDF' }).first();
  await expect(material.locator('option:checked')).toHaveText('MDF');
  await page.locator('[data-region="rail"] [data-view="analyze"]').click();
  await expect(page.locator('[data-screen="analyze"]')).toContainText('Stock: MDF');
  await expect(page.locator('[data-screen="analyze"]')).not.toContainText('Aluminium');
});

test('typing over a grouped stock dimension replaces the selected digits', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.locator('[data-job-step=stock]').click();
  const width = page.locator('[data-job-panel=stock] .decimal-field[data-size=drawing] input').first();
  for (const [raw, grouped] of [['1800', '1\u2009800'], ['10000', '10\u2009000']] as const) {
    await width.fill(raw);
    await width.press('Tab');
    await expect(width).toHaveValue(grouped);
    await page.keyboard.press('Shift+Tab');
    await expect(width).toBeFocused();
    await page.keyboard.type('1700');
    await expect(width).toHaveValue('1700');
    await width.press('ArrowLeft');
    await width.press('Backspace');
    await page.keyboard.type('2');
    await expect(width).toHaveValue('1720');
  }
});
