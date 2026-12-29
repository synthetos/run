import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';

async function materials(page: Page) {
  await page.goto('/');
  await ready(page);
  await page.locator('[data-region=rail] [data-view=library]').click();
  await page.locator('#library-tab-materials').click();
  return page.locator('[data-action=new-material]');
}

test('stock and cutting data distinguish grades of the same material', async ({ page }) => {
  const open = await materials(page);
  for (const grade of ['soft', 'hard']) {
    await open.click();
    const basics = page.locator('#mform-pane-basics');
    await basics.getByLabel('Name', { exact: true }).fill('Shop stock');
    await basics.getByLabel('Grade', { exact: true }).fill(grade);
    await page.locator('[data-action=save-material]').click();
  }
  const choices = page.getByRole('option', { name: /^Shop stock/ });
  const labels = ['Shop stock · hard', 'Shop stock · soft'];
  await page.locator('[data-region=rail] [data-view=job]').click();
  await page.locator('[data-action=job-step-stock]').click();
  await expect(choices).toHaveCount(2);
  expect.soft((await choices.allTextContents()).sort()).toEqual(labels);
  await page.locator('[data-region=rail] [data-view=library]').click();
  await page.locator('#library-tab-tools').click();
  await page.locator('[data-action=add-tool]').click();
  await page.locator('#tool-tab-cutting').click();
  await page.locator('[data-action=cutting-row-add]').click();
  await expect(choices).toHaveCount(2);
  expect((await choices.allTextContents()).sort()).toEqual(labels);
});

test('Escape preserves a changed material until discarded and ignores reverted edits', async ({ page }) => {
  const open = await materials(page);
  await open.click();
  const name = page.locator('#mform-pane-basics').getByLabel('Name', { exact: true });
  await name.fill('Shop stock');
  await page.keyboard.press('Escape');
  await page.locator('[data-action=dialog-keep-editing]').click({ timeout: 3000 });
  await expect(name).toHaveValue('Shop stock');
  await page.keyboard.press('Escape');
  await page.locator('[data-action=dialog-discard]').click();
  await expect(open).toBeFocused();
  await open.click();
  await expect(name).toHaveValue('');
  await name.fill('Temp');
  await name.clear();
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
});

test('material dialog keeps focus and restores the opener on Escape and close', async ({ page }) => {
  const open = await materials(page);
  await open.click();
  const first = page.locator('[data-action=close-material]');
  const last = page.locator('[data-action=save-material]');
  await first.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(last).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(first).toBeFocused();
  await open.focus();
  await expect(first).toBeFocused();
  await page.locator('[data-region=rail] [data-view=job]').evaluate(el => (el as HTMLElement).click());
  await expect(first).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  await open.click();
  await first.click();
  await expect(open).toBeFocused();
});
