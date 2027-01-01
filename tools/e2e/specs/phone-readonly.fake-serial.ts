import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, TABS } from './boardSetup.ts';

const sizes = [[320, 568], [360, 640], [390, 844]] as const;

async function readOnly(page: Page, fb = 450.9) {
  await connect(page, { build: { fb, fv: 0.97, hv: 8, layout: 10002 } });
  await expect(page.locator('[data-action=notice-backup]')).toBeEnabled();
  await page.evaluate(() => document.fonts.ready);
}

async function reachable(control: Locator) {
  await control.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }));
  const result = await control.evaluate(el => {
    const box = el.getBoundingClientRect();
    const containers: DOMRect[] = [];
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(p).overflowY)) containers.push(p.getBoundingClientRect());
    }
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    const spare = Math.min(innerHeight, ...containers.map(r => r.bottom)) - box.bottom;
    return { box: box.toJSON(), containers: containers.map(r => r.toJSON()), viewport: [innerWidth, innerHeight], spare, clear: el.contains(hit) };
  });
  const detail = `${control} ${JSON.stringify(result)}`;
  expect(result.spare, detail).toBeGreaterThanOrEqual(16);
  expect(result.clear, detail).toBe(true);
  await expect(control, detail).toBeInViewport({ ratio: 1 });
  expect(result.box.left, detail).toBeGreaterThanOrEqual(0);
  expect(result.box.right, detail).toBeLessThanOrEqual(result.viewport[0]!);
  return result.box;
}

test('the read-only notice gives the text a full row above both actions', async ({ page }) => {
  await readOnly(page, 449.01);
  await page.locator('[data-action=ui-level-advanced]').click();
  const notice = page.locator('[data-region=read-only-notice]');
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    for (const tab of TABS.filter(id => id !== 'backups')) {
      await page.locator(`[data-board-tab="${tab}"]`).click();
      const text = await notice.locator('p').boundingBox();
      expect(text?.width, JSON.stringify({ text, width, height, tab })).toBeGreaterThanOrEqual(width - 72);
      const buttons = notice.locator('button');
      await expect(buttons).toHaveCount(2);
      const first = await reachable(buttons.first());
      const last = await reachable(buttons.last());
      expect([first.height, last.height, first.y], JSON.stringify({ first, last })).toEqual([44, 44, last.y]);
    }
  }
});

for (const level of ['simple', 'advanced']) {
  test(`read-only firmware releases and update actions scroll into view in ${level}`, async ({ page }) => {
    await readOnly(page, 440.20);
    await page.locator(`[data-action=ui-level-${level}]`).click();
    await page.locator('[data-board-tab=firmware]').click();
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      const release = page.locator('.release-list .fw-sheet');
      await expect(release).toHaveCount(1);
      const title = await reachable(release.locator('[data-release-title]'));
      expect(title.width, JSON.stringify({ title, width, height })).toBeGreaterThanOrEqual(120);
      await reachable(release.locator('[data-action=update-release]'));
      if (level === 'advanced') await reachable(page.locator('.fw-options > summary'));
    }
  });
}

test('the tool catalog filters and rows stay reachable on a short phone with an approved board', async ({ page }) => {
  await connect(page);
  await page.locator('[data-region=rail] [data-view=library]').click();
  await page.locator('#library-tab-catalog').click();
  const catalog = page.locator('.library-view .catalog-view');
  const actions = catalog.locator('tbody button');
  await expect(actions.first()).toBeAttached();
  for (const [width, height] of [[300, 568], ...sizes] as const) {
    await page.setViewportSize({ width, height });
    const table = catalog.locator('.tool-table-wrap');
    const bounds = await table.evaluate(el => ({ height: el.clientHeight, width: el.clientWidth, content: el.scrollWidth }));
    const detail = JSON.stringify({ bounds, width, height });
    expect(bounds.height, detail).toBeGreaterThan(0);
    expect(bounds.content, detail).toBeLessThanOrEqual(bounds.width + 1);
    for (const control of await catalog.locator('.catalog-filters :is(input, select, button)').all()) {
      await reachable(control);
    }
    await reachable(actions.first());
    await reachable(actions.last());
  }
});

test('read-only settings backups show a full heading and both actions', async ({ page }) => {
  await readOnly(page);
  await page.locator('[data-board-tab=backups]').click();
  const header = page.locator('[data-region=backups-hub] .hub-head');
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    const title = await reachable(header.locator('h2'));
    expect(title.width, JSON.stringify({ title, width, height })).toBeGreaterThanOrEqual(120);
    await reachable(header.locator('button'));
    await reachable(header.locator('.file-pick'));
  }
});
