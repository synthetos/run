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
