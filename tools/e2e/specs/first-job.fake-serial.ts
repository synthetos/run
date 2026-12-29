import { expect, test } from './fixtures.ts';
import { connect, next, open, step } from './wizardPage.ts';
import type { Page } from '@playwright/test';

async function demo(page: Page) {
  const { worker } = await open(page);
  await next(page).click();
  await page.locator('.wizard-select select').selectOption('shapeoko');
  await connect(worker);
  await next(page).click();
  await expect(step(page, 3)).toContainText('450.06');
  await next(page).click();
  await page.locator('input[name="wizard-homing"][value="none"]').check();
  await next(page).click();
  await next(page).click();
  await next(page).click();
  await expect(step(page, 7)).toBeVisible();
  await next(page).click();
}

test('Set work zero first transfers focus out of C41 to the XYZ control', async ({ page }) => {
  await demo(page);
  const later = page.locator('[data-action=firmware-offer-later]');
  if (await later.isVisible()) await later.click();
  await page.locator('[data-job-step=run]').click();
  await page.locator('[data-job=confirm-start-box]').check();
  await page.locator('[data-action=start-job]').click();
  await page.locator('[data-action=travel-zero]').click();
  await expect(page.locator('[data-safety=C41]')).toHaveCount(0);
  const zero = page.getByRole('button', { name: 'Set X, Y and Z work zero here', exact: true });
  await expect(zero).toBeFocused();
  await expect(zero).toBeInViewport();
  await expect(page.locator('[data-action=start-job]')).not.toBeFocused();
});
