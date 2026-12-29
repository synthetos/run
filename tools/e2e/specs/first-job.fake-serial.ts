import { expect, test } from './fixtures.ts';
import { connect, next, open, step } from './wizardPage.ts';
import type { Page } from '@playwright/test';

async function demo(page: Page, skipFirmware = false) {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { worker } = await open(page);
  await next(page).click();
  await page.locator('.wizard-select select').selectOption('shapeoko');
  await connect(worker);
  await next(page).click();
  await expect(step(page, 3)).toContainText('450.06');
  await expect(step(page, 3).locator('[data-action=wizard-update]')).toBeVisible();
  await expect(step(page, 3)).toContainText('Firmware update available');
  if (skipFirmware) await page.locator('[data-action=wizard-skip]').click();
  else await next(page).click();
  await page.locator('input[name="wizard-homing"][value="none"]').check();
  await next(page).click();
  await next(page).click();
  await next(page).click();
  await expect(step(page, 7)).toBeVisible();
  await next(page).click();
  await expect(page.locator('[data-job-step=check]')).toContainText('File checked');
  await expect(page.getByRole('button', { name: 'X+', exact: true, includeHidden: true }).first()).toBeEnabled();
  await expect(page.locator('[data-region=position]')).toContainText('Not homed');
}

test('Set work zero first transfers focus out of C41 to the XYZ control', async ({ page }) => {
  await demo(page);
  await expect(page.locator('[data-region=firmware-offer]')).toHaveCount(0);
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

test('a skipped optional firmware offer stays dismissed through Done', async ({ page }) => {
  await demo(page, true);
  await expect(page.locator('.wizard')).toHaveCount(0);
  await expect(page.locator('[data-region=firmware-offer]')).toHaveCount(0);
});

test('no limit switches keeps homing setup out of the matching Job controls', async ({ page }) => {
  await demo(page);
  await expect(page.locator('[data-region=home-quick]')).toBeAttached();
  await expect(page.locator('[data-action=homing-setup]')).toHaveCount(0);
});

test('Done opens Place and the demo keeps its declared zero through Check and Run', async ({ page }) => {
  await demo(page);
  await expect(page.locator('[data-job-step=place]')).toHaveAttribute('aria-current', 'step');
  await expect(page.locator('[data-place=file-zero]')).toContainText('front-left corner of the stock top');
  await page.locator('[data-job-step=check]').click();
  await expect(page.locator('[data-job-panel=check]')).toContainText('front-left corner of the stock top');
  await page.locator('[data-job-step=run]').click();
  await page.locator('[data-job=confirm-start-box]').check();
  await page.locator('[data-action=start-job]').click();
  await expect(page.locator('[data-action=travel-zero]')).toBeVisible();
  await expect(page.locator('[data-safety=C41]').first()).not.toContainText("Your work zero isn't where you planned it.");
  await page.locator('[data-action=travel-start]').click();
  await page.locator('[data-safety=C30] summary').click();
  await expect(page.locator('[data-full=C31]')).toContainText('front-left corner of the top of the stock');
});
