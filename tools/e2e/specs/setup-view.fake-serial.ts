/** Setup edits use the same draft across machine, stock and workholding. */
import { pageSize } from './layoutEvidence.ts';
import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';
import { PORT, session } from './jobFlow.ts';
import { machineWorker, request } from './machineWorker.ts';

for (const theme of ['light', 'dark'] as const) {
  test(`Setup preserves dimensions and the fixture corner across steps (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/');
    await ready(page);
    for (const step of ['file', 'stock'] as const) {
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
    const clamps = page.locator('[data-setup-section="fixture"] button.toggle');
    await expect(clamps).toHaveText('No clamps');
    await clamps.click();
    await expect(clamps).toHaveText('4 clamps');
    const diameter = stock.getByRole('textbox', { name: /Diameter/ });
    await diameter.fill('45');
    await diameter.blur();
    await expect(clamps).toHaveText('2 clamps');
    const fixture = page.locator('[data-setup-section="fixture"]');
    await fixture.getByRole('button', { name: 'Remove the fixture' }).click();
    await fixture.getByRole('button', { name: 'Use the sample plate' }).click();
    const x = fixture.getByRole('textbox', { name: /Corner X/ });
    const height = fixture.getByRole('textbox', { name: /Height/ });
    expect(Math.abs((await height.boundingBox())!.width - (await x.boundingBox())!.width)).toBeLessThan(1);
    await x.fill('27');
    await x.blur();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="80mm" viewBox="0 0 100 80"><rect x="0" y="0" width="100" height="80"/></svg>';
    await fixture.locator('[data-action="fixture-file"]').setInputFiles({ name: 'plate.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
    await expect(fixture.locator('[data-setup="upload-status"]')).toContainText('Read plate.svg: 100 × 80 mm, 0 holes.');
    await page.locator('[data-job-step="file"]').click();
    await page.locator('[data-job-step="stock"]').click();
    await expect(diameter).toHaveValue('45');
    await expect(x).toHaveValue('27');
    await expect(fixture.locator('.fixture-item strong')).toHaveText('plate');
    await fixture.getByRole('button', { name: 'Remove the fixture' }).click();
    await fixture.getByRole('button', { name: 'Use the sample plate' }).click();
    await expect(fixture).not.toContainText('Read plate.svg');
  });
}

for (const label of ['Width X', 'Corner X']) {
  test(`Stock keeps the draft in ${label} across incoming board reports`, async ({ page }) => {
    const worker = await machineWorker(page);
    expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
    await expect.poll(async () => (await session(worker)).reports.phase).toBe('done');
    await page.locator('[data-job-step="stock"]').click();
    const input = page.locator('[data-setup-section="stock"]').getByRole('textbox', { name: new RegExp(label) });
    const received = async () => ((await session(worker)).live as { lastRxAt: number }).lastRxAt;
    const report = async () => {
      const previous = await received();
      expect(await request(worker, { v: 3, kind: 'read', tokens: ['sr'] })).toMatchObject({ ok: true });
      await expect.poll(received).toBeGreaterThan(previous);
      await expect(input).toBeFocused();
    };
    await input.selectText();
    for (const [digit, expected] of [['1', '1'], ['2', '12']] as const) {
      await input.press(digit);
      const before = await received();
      await expect.poll(received).toBeGreaterThan(before);
      await report();
      expect(await input.inputValue()).toBe(expected);
    }
    await input.blur();
    await page.locator('[data-job-step="file"]').click();
    await page.locator('[data-job-step="stock"]').click();
    await expect(input).toHaveValue('12');
    // A reopened panel scrolls to its top. Bring the field into view and
    // focus it before positioning the caret, as a member does.
    await input.click();
    await expect(input).toBeFocused();
    // End scrolls the page on macOS. Collapse the selection at its right edge.
    await input.selectText();
    await input.press('ArrowRight');
    await input.press('ArrowLeft');
    expect(await input.evaluate(el => (el as HTMLInputElement).selectionStart)).toBe(1);
    await report();
    await input.press('3');
    await report();
    expect(await input.inputValue()).toBe('132');
    await input.blur();
    await expect(input).toHaveValue('132');
  });
}
