/** Setup edits use the same draft across machine, stock and workholding. */
import { pageSize } from './layoutEvidence.ts';
import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';
import { PORT, session } from './jobFlow.ts';
import { machineWorker, request } from './machineWorker.ts';

for (const theme of ['light', 'dark'] as const) {
  test(`Stock shows the plan, keeps the fixture visible and preserves the corner across steps (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/');
    await ready(page);
    await page.locator('[data-sample="mounting-plate"]').click();
    await expect(page.locator('.job-source-card')).toBeVisible();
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
    await expect(stock.locator('svg[data-stock-plan]')).toBeVisible();
    await expect(stock.locator('[data-action="fixture-file"]')).toHaveCount(0);
    await expect(stock.locator('[data-stock-fixture]')).toContainText('12 mm');
    const fit = async () => {
      const spare = await stock.evaluate(el => {
        const panel = el.closest('.job-panel-scroll')!;
        return panel.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom;
      });
      expect(spare).toBeGreaterThanOrEqual(20);
      expect((await pageSize(page)).scrollHeight).toBeLessThanOrEqual(800);
    };
    await fit();
    // Press the exposed left end of the line. The value well covers its centre.
    const hit = await stock.locator('[data-dimension="width"]').evaluate(el => {
      const group = el as SVGGElement;
      const { x, y, height } = group.getBBox();
      const point = new DOMPoint(x + 20, y + height - 6).matrixTransform(group.getScreenCTM()!);
      return { x: point.x, y: point.y };
    });
    await page.mouse.click(hit.x, hit.y);
    await expect(stock.getByRole('textbox', {name: /Width/})).toBeFocused();
    await stock.getByRole('button', {name: /More/}).click();
    await fit();
    await stock.getByRole('button', { name: 'Round', exact: true }).click();
    const diameter = stock.getByRole('textbox', { name: /Diameter/ });
    await diameter.fill('45');
    await diameter.blur();
    const x = stock.getByRole('textbox', { name: /^X/ });
    await x.fill('27');
    await x.blur();
    await page.locator('[data-job-step="file"]').click();
    await page.locator('[data-job-step="stock"]').click();
    await expect(diameter).toHaveValue('45');
    await expect(x).toHaveValue('27');
    await stock.getByRole('button', { name: 'Remove fixture', exact: true }).click();
    await expect(stock.locator('[data-stock-fixture]')).toHaveCount(0);
  });
}

for (const label of ['Width', 'X']) {
  test(`Stock keeps the draft in ${label} across incoming board reports`, async ({ page }) => {
    const worker = await machineWorker(page);
    expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
    await expect.poll(async () => (await session(worker)).reports.phase).toBe('done');
    await page.locator('[data-job-step="stock"]').click();
    if (label === 'X') await page.locator('[data-setup-section="stock"]').getByRole('button', {name: /More/}).click();
    const input = page.locator('[data-setup-section="stock"]').getByRole('textbox', { name: new RegExp('^' + label) });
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

test('only the first file can size a fresh draft, and File still reports the program dimensions', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  const open = async (width: number) => {
    await page.locator('[data-job-step=file]').click();
    await page.locator('[data-region=job] input[data-preview=file]').setInputFiles({
      name: 'part-' + width + '.nc', mimeType: 'text/plain',
      buffer: Buffer.from('(Stock ' + width + ' x 80 x 9)\nG21 G90\nG0 Z5\nG1 X12 Z-1 F300\nM30'),
    });
    await expect(page.locator('.job-source-readout')).toContainText(width + ' × 80 × 9');
    await page.locator('[data-job-step=stock]').click();
  };
  await open(130);
  const stock = page.locator('.stock-panel');
  const width = stock.getByRole('textbox', { name: /Width/ });
  await expect(width).toHaveValue('130');
  await expect(stock.locator('[data-stock-fixture]')).toHaveCount(0);
  await width.fill('145');
  await width.blur();
  await open(180);
  await expect(width).toHaveValue('145');
  await expect(stock).toContainText('180 × 80 × 9');
});
