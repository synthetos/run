import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect } from './boardSetup.ts';
import { FIRMWARE_CATALOG } from './firmwareCatalogFixture.ts';

async function phone(page: Page, width = 390, height = 844) {
  await connect(page, { eeprom: { __layout: 10002, xsx: 2 } });
  await page.setViewportSize({ width, height });
}

async function fits(child: Locator, parent: Locator) {
  const outer = (await parent.boundingBox())!;
  const inner = (await child.boundingBox())!;
  expect(inner.x).toBeGreaterThanOrEqual(outer.x - 1);
  expect(inner.y).toBeGreaterThanOrEqual(outer.y - 1);
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width + 1);
  expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height + 1);
}

test('the pending bar keeps the risk and both actions in reach on a phone', async ({ page }) => {
  await phone(page);
  await page.locator('[data-board-tab=inputs]').click();
  await page.locator('#board-pane-inputs [data-setting-control=xsx] [data-value="0"]').click();
  const bar = page.locator('[data-region=pending-bar]');
  const review = bar.getByRole('button', { name: 'Review and apply…' });
  for (const item of [bar.getByText('1 high risk'), bar.getByRole('button', { name: 'Discard' }), review]) {
    await expect(item).toBeInViewport({ ratio: 1 });
    await fits(item, bar);
  }
  await review.click();
  await expect(page.locator('[data-region=pending-changes]')).toBeVisible();
});

async function reachableRows(rows: Locator) {
  await expect(rows.first()).toBeVisible();
  for (const row of await rows.all()) {
    await row.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
    const clear = await row.evaluate(el => {
      const box = el.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      const bar = document.querySelector('[data-region=pending-bar]')!;
      return el.contains(hit) && box.bottom <= bar.getBoundingClientRect().top + 1;
    });
    expect.soft(clear, await row.innerText()).toBe(true);
  }
}

test('pending switch changes leave every switch and Homing row reachable', async ({ page }) => {
  await phone(page);
  await page.locator('[data-board-tab=inputs]').click();
  await page.locator('[data-setting-control=xsx] [data-value="0"]').click();
  await expect(page.locator('[data-region=pending-bar]')).toBeVisible();
  await reachableRows(page.locator('.inputs-table tbody tr'));
  await page.locator('[data-subtab=homing]').click();
  await reachableRows(page.locator('[data-region=homing-summary] [data-axis-link]'));
});

for (const [width, height] of [[390, 844], [360, 740]] as const) for (const level of ['simple', 'advanced']) {
  test(`phone firmware pages keep the title, installed note and actions inside each ${level} row at ${width}px`, async ({ page }) => {
    await phone(page, width, height);
    await page.locator(`[data-action=ui-level-${level}]`).click();
    await page.locator('[data-board-tab=firmware]').click();
    const box = page.locator('.releases-page');
    const next = page.locator('[data-action=releases-page-next]');
    for (const [i, release] of FIRMWARE_CATALOG.releases.entries()) {
      const row = box.locator('li[data-release]');
      await expect(row).toHaveAttribute('data-release', release.file);
      await fits(row, box);
      await expect(row.locator('.row-actions > *')).toHaveCount(2);
      await expect(row.locator('[data-release-title]')).toBeInViewport({ ratio: 1 });
      for (const item of await row.locator('[data-release-title], .row-actions > *, .installed').all()) {
        await fits(item, row);
        expect(await item.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      }
      const pager = page.locator('.release-list .pager');
      await expect(pager).toBeInViewport({ ratio: 1 });
      // Keep the pager above the release so longer notes cannot move the controls.
      const bounds = (await pager.boundingBox())!;
      expect(bounds.y + bounds.height).toBeLessThanOrEqual((await row.boundingBox())!.y);
      const spare = await pager.evaluate(el =>
        Math.min(innerHeight, el.closest('.firmware-tab')!.getBoundingClientRect().bottom) - el.getBoundingClientRect().bottom);
      expect(spare).toBeGreaterThanOrEqual(16);
      if (i + 1 < FIRMWARE_CATALOG.releases.length) await next.click();
    }
    await expect(box.getByText('Installed on this board')).toBeVisible();
    await expect(next).toBeDisabled();
    await page.locator('[data-action=releases-page-back]').click();
    await expect(next).toBeEnabled();
  });
}
