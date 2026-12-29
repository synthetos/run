/** Setup edits use the same draft across machine, stock and workholding. */
import { pageSize } from './layoutEvidence.ts';
import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';

for (const theme of ['light', 'dark'] as const) {
  test(`Setup preserves dimensions and the fixture corner across steps (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/');
    await ready(page);
    for (const step of ['machine', 'stock'] as const) {
      await page.locator(`[data-job-step="${step}"]`).click();
      const panel = page.locator(`[data-job-panel="${step}"]`);
      await expect(panel).toBeVisible();
      const dimensions = await pageSize(page);
      expect(dimensions.scrollWidth > dimensions.innerWidth || dimensions.scrollHeight > dimensions.innerHeight, JSON.stringify(dimensions)).toBe(false);
      const dir = process.env['RUN_VIEW_SHOTS'];
      if (dir) {
        await page.evaluate(() => document.fonts.ready);
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${dir}/setup-${step}-${theme}.png`, animations: 'disabled' });
      }
    }
    const stock = page.locator('[data-setup-section="stock"]');
    await expect(stock.getByRole('combobox')).toHaveValue('builtin.mdf');
    await stock.getByRole('button', { name: 'Round', exact: true }).click();
    const diameter = stock.getByRole('spinbutton', { name: /Diameter/ });
    await diameter.fill('45');
    await diameter.blur();
    const fixture = page.locator('[data-setup-section="fixture"]');
    await fixture.getByRole('button', { name: 'Remove the fixture' }).click();
    await fixture.getByRole('button', { name: 'Use the sample plate' }).click();
    const x = fixture.getByRole('spinbutton', { name: /Corner X/ });
    const height = fixture.getByRole('spinbutton', { name: /Height/ });
    expect(Math.abs((await height.boundingBox())!.width - (await x.boundingBox())!.width)).toBeLessThan(1);
    await x.fill('27');
    await x.blur();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="80mm" viewBox="0 0 100 80"><rect x="0" y="0" width="100" height="80"/></svg>';
    await fixture.locator('[data-action="fixture-file"]').setInputFiles({ name: 'plate.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
    await expect(fixture.locator('[data-setup="upload-status"]')).toContainText('Read plate.svg: 100 × 80 mm, 0 holes.');
    await page.locator('[data-job-step="machine"]').click();
    await page.locator('[data-job-step="stock"]').click();
    await expect(diameter).toHaveValue('45');
    await expect(x).toHaveValue('27');
    await expect(fixture.locator('.fixture-item strong')).toHaveText('plate');
  });
}
