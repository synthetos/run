/** A new job's stock is MDF, not aluminium (first-time walk 2026-11-08, C14). */
import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';

test('a fresh draft plans on MDF, and Analyze says so', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.locator('[data-job-step="stock"]').click();
  const material = page.locator('[data-job-panel="stock"] select').filter({ hasText: 'MDF' }).first();
  await expect(material.locator('option:checked')).toHaveText('MDF');
  await page.locator('[data-job-step=file]').click();
  await page.locator('[data-region=job] [data-preview=file]').setInputFiles({
    name: 'cut.nc', mimeType: 'text/plain', buffer: Buffer.from('G21 G90\nG1 X10 F150\nM30\n'),
  });
  await page.locator('[data-region="rail"] [data-view="analyze"]').click();
  await expect(page.locator('[data-screen="analyze"]')).toContainText('Material MDF');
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

test('Go to Stock from an operation with a missing material opens the Stock step', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.locator('[data-job-step=stock]').click();
  // Simulate opening a job whose custom material is no longer in this library.
  await page.evaluate(() => {
    for (const key of ['run.ws.job.active.v1', 'run.ws.job.draft.v1']) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const record = JSON.parse(raw);
      if (!record.value) continue;
      record.value.setup.stock.materialRef.id = 'missing-material';
      localStorage.setItem(key, JSON.stringify(record));
    }
  });
  await page.reload();
  await ready(page);
  await page.locator('[data-job-step=file]').click();
  await page.locator('[data-region=job] [data-preview=file]').setInputFiles({
    name: 'slot.nc', mimeType: 'text/plain', buffer: Buffer.from('G21 G90 G17\nG1 X30 F600\nM30\n'),
  });
  await page.locator('[data-job-step=check]').click();
  await page.locator('[data-action=advisor-open]:visible').click();
  await page.locator('.analyze-index button').filter({ has: page.locator('.analyze-badge').filter({ hasText: /^1$/ }) }).first().click();
  await page.getByRole('button', { name: 'Go to Stock', exact: true }).click();
  await expect(page.locator('[data-job-step=stock]')).toHaveAttribute('aria-current', 'step');
  await expect(page.locator('[data-job-panel=stock]')).toBeVisible();
});
