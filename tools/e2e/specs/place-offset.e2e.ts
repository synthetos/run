/**
 * Place job's offset (owner, 2026-11-09): after picking a corner, "Shift right" X and Y move the job
 * inward; the margins to each stock edge and (in Advanced) the planned zero follow at once, and the offset comes back
 * with the job after a reload.
 */
import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';
import { ownTools } from './ownTools.ts';

test.beforeEach(({ page }) => ownTools(page));

// T1 (3.175 mm) cuts a 20 × 10 mm rectangle from the zero.
const FILE = ['G21 G90', 'T1 M6', 'G0 Z5', 'G0 X0 Y0', 'G1 Z-1 F300', 'G1 X20', 'G1 Y10', 'G1 X0', 'G1 Y0', 'G0 Z5', 'M30'].join('\n');

test('an offset from the corner moves the job in: the margins and the planned zero follow, and it is kept', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.locator('[data-region="preview"] [data-preview="file"]').setInputFiles({ name: 'rect.nc', mimeType: 'text/plain', buffer: Buffer.from(FILE) });
  await expect(page.locator('[data-preview="file-name"]')).toHaveText('rect.nc');
  await page.locator('[data-job-step="zero"]').click();
  const place = page.locator('[data-job-panel="zero"]');
  await place.getByRole('radio', { name: 'front left', exact: true }).click();
  const offset = place.locator('[data-setup="place-offset"]');
  await place.locator('.job-more > button').click();
  await expect(offset).toContainText('Shift right');
  await expect(offset).toContainText('Shift back');
  const margins = place.locator('[data-place="margins"] .edge');
  // At the corner the cut's edge, less the 1.6 mm radius, runs past the stock.
  await expect(margins).toHaveText(['−1.6', '178.4', '128.4', '−1.6']);
  await expect(place.locator('[data-place="mismatch"]')).toContainText('The cut goes 1.6 mm past the left and front edges.');
  await expect(place.locator('[data-place="margins"]')).not.toContainText('to the tool’s centre');
  await expect(place.locator('[data-job="planned-zero"]')).toBeVisible();
  await page.locator('[data-action="ui-level-advanced"]').click();
  const zeroBefore = await place.locator('[data-job="planned-zero"]').innerText();
  const x = offset.getByLabel('Shift right');
  await x.fill('5');
  await x.press('Tab');
  const y = offset.getByLabel('Shift back');
  await y.fill('5');
  await y.press('Tab');
  await expect(margins).toHaveText(['3.4', '173.4', '123.4', '3.4']);
  await expect(place.locator('[data-place="mismatch"]')).toHaveCount(0);
  const zeroAfter = await place.locator('[data-job="planned-zero"]').innerText();
  const xOf = (t: string): number => Number(/X (-?[\d.]+)/.exec(t)?.[1]);
  expect(xOf(zeroAfter) - xOf(zeroBefore)).toBeCloseTo(5, 2);
  // Kept with the job.
  await page.reload();
  await ready(page);
  await page.locator('[data-job-step="zero"]').click();
  await expect(page.locator('[data-job-panel="zero"] [data-setup="place-offset"]').getByLabel('Shift right')).toHaveValue('5');
  await expect(page.locator('[data-job-panel="zero"] [data-job="planned-zero"]')).toHaveText(zeroAfter);
  // The centre moves in machine directions.
  await page.locator('[data-job-panel="zero"]').getByRole('radio', { name: 'center', exact: true }).click();
  await expect(page.locator('[data-job-panel="zero"] [data-setup="place-offset"]')).toContainText('A minus moves the other way.');
  const clamps = page.locator('#panel-help-zero [data-place="clamps"]');
  await expect(clamps).toBeAttached();
  await expect(clamps).toBeHidden();
  await page.locator('[aria-describedby="panel-help-zero"]').focus();
  await expect(clamps).toBeVisible();
  await expect(clamps).toHaveText('Clamp clearance is not checked. Look before you start.');
  await expect(page.locator('[data-job-panel="zero"] [data-place="travel"]')).toHaveCount(0);
});
