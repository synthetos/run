import { expect, test } from './fixtures.ts';
import { connect } from './boardSetup.ts';
import { open, settled, zigzag } from './jobFlow.ts';

test('changing placement invalidates the previous work-zero confirmation', async ({ page }) => {
  await connect(page);
  await page.locator('[data-region=rail] [data-view=job]').click();
  await open(page, zigzag(10));
  const box = page.locator('[data-job=confirm-start-box]');
  const start = page.locator('[data-action=start-job]');
  await (await settled(box)).check();
  await expect(start).toBeEnabled();
  await page.locator('[data-job-step=zero]').click();
  await page.getByRole('radio', { name: 'back right', exact: true }).click();
  await page.locator('[data-job-step=run]').click();
  await expect(box).not.toBeChecked({ timeout: 2000 });
  await expect(start).toBeDisabled();
});
