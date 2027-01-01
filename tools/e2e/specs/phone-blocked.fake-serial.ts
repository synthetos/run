import { visitSettings } from './boardSetup.ts';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { selectRotaryProfile } from './rotaryProfile.ts';
import { session } from './jobFlow.ts';
import { connect } from './boardSetup.ts';

async function phone(page: Page) {
  const worker = await connect(page, { eeprom: { __layout: 10003, xjm: 0, xsx: 2 } });
  await page.setViewportSize({ width: 390, height: 844 });
  return worker;
}

async function clear(item: Locator) {
  await expect(item).toBeVisible();
  await item.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await expect.poll(() => item.evaluate(el => {
    const b = el.getBoundingClientRect();
    return b.left >= 0 && b.right <= innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1
      && el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
  })).toBe(true);
}

for (const level of ['simple', 'advanced']) {
  test(`phone All settings shows a complete row and the readout directions in ${level}`, async ({ page }) => {
    await phone(page);
    await page.locator('[data-action=ui-level-' + level + ']').click();
    if (level === 'simple') await visitSettings(page);
    else await page.locator('[data-board-tab=settings]').click();
    const pane = page.locator('#board-pane-settings');
    const box = pane.locator('.settings-page');
    const row = box.locator('tbody tr').first();
    await expect(row).toBeVisible();
    await expect.poll(() => box.evaluate(el => el.clientHeight >= el.scrollHeight - 1)).toBe(true);
    await clear(row);
    await clear(pane.locator('[data-settings-desc]'));
    await pane.locator('[data-action=settings-page-next]').click();
    await clear(box.locator('tr[data-key]'));
    await pane.getByRole('searchbox').fill('units');
    await clear(box.locator('tr[data-group]'));
    await clear(box.locator('tr[data-key]'));
  });
}

test('phone machine switch groups expose all five choices at each end of every axis', async ({ page }) => {
  await selectRotaryProfile(page);
  const worker = await phone(page);
  await expect.poll(() => session(worker)).toMatchObject({ rotaryAvailable: true });
  await page.locator('[data-region=rail] [data-view=library]').first().click();
  await page.locator('#mach-tab-settings').click();
  const groups = page.locator('.guided-settings .segmented').filter({ hasText: 'Probe' });
  await expect(groups).toHaveCount(8);
  for (const group of await groups.all()) {
    await clear(group);
    const choices = group.locator('[data-value]');
    await expect(choices).toHaveCount(5);
    for (const item of await choices.all()) await clear(item);
  }
});

test('phone PWM tables fit without overlapping labels or values', async ({ page }) => {
  await phone(page);
  await page.locator('[data-action=ui-level-advanced]').click();
  await page.locator('[data-board-tab=io]').click();
  await page.locator('[data-subtab=pwm]').click();
  const pwm = page.locator('[data-region=pwm]');
  await clear(pwm.locator('.pwm-columns'));
  const tables = pwm.locator('.pwm-table');
  await expect(tables).toHaveCount(3);
  for (const table of await tables.all()) {
    await clear(table);
    for (const cell of await table.locator('th, td').all()) await clear(cell);
  }
});

test('phone settings readout directions fit in full', async ({ page }) => {
  await phone(page);
  await page.locator('[data-action=ui-level-advanced]').click();
  await page.locator('[data-board-tab=settings]').click();
  await clear(page.locator('#board-pane-settings [data-settings-desc]'));
});
