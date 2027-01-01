import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect } from './boardSetup.ts';
import { FIRMWARE_CATALOG } from './firmwareCatalogFixture.ts';

async function phone(page: Page, width = 390, height = 844) {
  await connect(page, { eeprom: { __layout: 10003, xsx: 2 } });
  await page.setViewportSize({ width, height });
}

async function fits(child: Locator, parent: Locator) {
  const outer = (await parent.boundingBox())!;
  const inner = (await child.boundingBox())!;
  const message = JSON.stringify({ child: String(child), inner, outer, viewport: child.page().viewportSize() });
  expect(inner.x, message).toBeGreaterThanOrEqual(outer.x - 1);
  expect(inner.y, message).toBeGreaterThanOrEqual(outer.y - 1);
  expect(inner.x + inner.width, message).toBeLessThanOrEqual(outer.x + outer.width + 1);
  expect(inner.y + inner.height, message).toBeLessThanOrEqual(outer.y + outer.height + 1);
}

test('the pending bar keeps the risk and both actions in reach on a phone', async ({ page }) => {
  await phone(page);
  await page.locator('[data-action=ui-level-advanced]').click();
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
  await page.locator('[data-action=ui-level-advanced]').click();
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
    const row = page.locator('.fw-sheet');
    await expect(row).toHaveAttribute('data-release', FIRMWARE_CATALOG.releases[0]!.file);
    for (const item of await row.locator('[data-release-title], [data-action=update-release], .installed').all()) {
      await fits(item, row);
      expect(await item.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await item.scrollIntoViewIfNeeded();
      await expect(item).toBeInViewport({ ratio: 1 });
    }
    // Whole at any strip height: the page's scroll area can start and end inside a pixel.
    const column = page.locator('.fw-column');
    const button = row.locator('[data-action=update-release]');
    for (const strip of [48, 48.2, 48.4, 48.6, 48.8, 49]) {
      await page.locator('.statebar .readouts').evaluate((el, px) => { (el as HTMLElement).style.setProperty('min-height', `${String(px)}px`); }, strip);
      await column.evaluate(el => { el.scrollTop = 0; });
      await button.scrollIntoViewIfNeeded();
      const over = await button.evaluate(el => el.getBoundingClientRect().bottom - el.closest('.fw-column')!.getBoundingClientRect().bottom);
      expect(over, `the button's lower edge with ${String(strip)} px of values in the strip`).toBeLessThanOrEqual(0);
    }
    const options = page.locator('.fw-options');
    if (level === 'simple') return expect(options).toHaveCount(0);
    await options.locator(':scope > summary').click();
    const installed = options.locator('[data-release-age=installed]');
    await expect(installed).toHaveAttribute('data-release', FIRMWARE_CATALOG.releases[1]!.file);
    const again = installed.getByRole('button', { name: 'Install again' });
    await again.scrollIntoViewIfNeeded();
    await fits(again, installed);
    await expect(again).toBeInViewport({ ratio: 1 });
    await expect(options.locator('[data-release-age=older]')).toHaveCount(0);
  });
}
