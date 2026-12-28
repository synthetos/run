import { expectFullView } from './layoutEvidence.ts';
import type { Locator } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { machineWorker } from './machineWorker.ts';
import { connect } from './wizardPage.ts';

async function inside(element: Locator, parent: Locator) {
  const inner = (await element.boundingBox())!;
  const outer = (await parent.boundingBox())!;
  expect(inner.x, JSON.stringify({ inner, outer })).toBeGreaterThanOrEqual(outer.x);
  expect(inner.y, JSON.stringify({ inner, outer })).toBeGreaterThanOrEqual(outer.y);
  expect(inner.x + inner.width, JSON.stringify({ inner, outer })).toBeLessThanOrEqual(outer.x + outer.width);
  expect(inner.y + inner.height, JSON.stringify({ inner, outer })).toBeLessThanOrEqual(outer.y + outer.height);
  await expectFullView(element);
}

for (const [width, height] of [[1280, 720], [1280, 800], [390, 844]] as const) {
  test(`connected tool editor keeps row and tool actions visible at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await connect(await machineWorker(page));
    await expect(page.locator('[data-readout]').first()).toBeVisible();
    await page.locator('[data-region="rail"] [data-view="library"]').click();
    await page.locator('#library-tab-tools').click();
    await page.locator('[data-action="add-tool"]').click();
    const modal = page.locator('.tool-modal');
    const actions = modal.locator('.dialog-actions');
    const strip = (await page.locator('[data-region="machine-strip"]').boundingBox())!;
    expect((await modal.boundingBox())!.y, JSON.stringify({ strip })).toBeGreaterThanOrEqual(strip.y + strip.height);
    for (const id of ['shape', 'details', 'buy', 'cutting']) {
      const tab = modal.locator('#tool-tab-' + id);
      await inside(tab, modal);
      await tab.click();
      const pane = modal.locator('#tool-pane-' + id);
      await inside(pane, modal);
      if (id === 'cutting') {
        await pane.locator('[data-action="cutting-row-add"]').click();
        await pane.locator('[data-cutting-field="material"]').selectOption('builtin.mdf');
        await pane.locator('[data-cutting-field="fz"]').fill('-1');
        await expect(pane.getByRole('alert')).toContainText('positive');
        await inside(pane.locator('[data-action="cutting-row-apply"]'), pane);
        await inside(pane.locator('[data-action="cutting-row-cancel"]'), pane);
      }
      const shots = process.env['RUN_SCREENSHOTS_DIR'];
      if (shots) await page.screenshot({ path: `${shots}/editor-${width}-${height}-${id}.png`, animations: 'disabled' });
      await inside(actions, modal);
      await inside(actions.locator('[data-action="cancel-tool"]'), actions);
      await inside(actions.locator('[data-action="save-tool"]'), actions);
      expect(await page.evaluate(() => document.documentElement.scrollHeight), JSON.stringify({ height, viewport: page.viewportSize() })).toBeLessThanOrEqual(height);
    }
  });
}
