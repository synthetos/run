import { expect, test } from './fixtures.ts';

test('one Job keeps its scene and setup across steps, Library and project reopen', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  const rail = page.locator('[data-region="rail"]');
  await expect(rail.locator('[data-view]')).toHaveText(['Job', 'Library', 'Board', 'Projects', 'Analyze', 'Preferences', 'Safety']);
  await expect(page.locator('[data-job-step]')).toHaveCount(5);
  await rail.locator('[data-view="library"]').click();
  await page.locator('[data-tab="catalogue"]').click();
  await page.locator('[data-template="xcarve"] [data-action="copy-machine"]').click();
  await page.locator('[data-action="job-use-machine"]').click();
  await expect(page.locator('[data-screen="job"]')).toBeVisible();
  await expect(page.locator('.topbar button.crumb')).toContainText('My X-Carve');
  await page.locator('[data-job-step="file"]').click();
  await page.locator('[data-sample="test-square"]').click();
  await expect(page.locator('[data-preview="file-name"]')).toHaveText('test-square.nc');
  const canvas = page.locator('[data-screen="job"] [data-preview="canvas"], [data-screen="job"] [data-preview="svg"]');
  await expect(canvas).toHaveCount(1);
  await canvas.evaluate((el) => { el.setAttribute('data-retained', 'yes'); });
  await page.locator('[data-preview="view-top"]').click();
  await page.locator('[data-job-step="stock"]').click();
  const stock = page.locator('[data-job-panel="stock"]');
  await stock.getByLabel('Width').fill('240');
  await stock.getByLabel('Width').press('Tab');
  await page.locator('[data-job-step="zero"]').click();
  await page.getByRole('radio', { name: 'front left', exact: true }).click();
  // Simple shows the margins; the planned zero in machine mm is Advanced.
  await expect(page.locator('[data-place="margins"]')).toBeVisible();
  await page.locator('[data-job-step="check"]').click();
  await expect(page.locator('[data-preview="summary"]')).toBeVisible();
  await page.locator('[data-job-step="run"]').click();
  await expect(page.locator('[data-action="start-job"]')).toBeVisible();
  await expect(page.locator('[data-action="start-job"]')).toBeDisabled();
  await expect(canvas).toHaveAttribute('data-retained', 'yes');
  await expect(page.locator('[data-preview="view-top"]')).toHaveAttribute('aria-pressed', 'true');
  const stopBox = await page.locator('[data-region="stop-controls"]').boundingBox();
  await rail.locator('[data-view="projects"]').click();
  await page.locator('[data-action="project-new"]').click();
  await rail.locator('[data-view="job"]').click();
  // Save to project sits with the file at step 1; the saved file is then in the Projects view.
  await page.locator('[data-job-step="file"]').click();
  await page.getByRole('button', { name: 'More · save to project' }).click();
  await page.locator('[data-job="save-target"]').selectOption({ index: 1 });
  await page.locator('[data-action="job-save-to-project"]').click();
  await expect(page.locator('[data-job="project"]')).toHaveText('Project 1');
  await rail.locator('[data-view="projects"]').click();
  await page.locator('[data-project-tab=files]').click();
  await expect(page.locator('[data-project-file="test-square.nc"]')).toBeVisible();
  await page.locator('[data-action="project-new"]').click();
  await expect(page.locator('[data-project-row="Project 2"]')).toHaveAttribute('aria-current', 'true');
  await rail.locator('[data-view="job"]').click();
  await expect(canvas).toHaveAttribute('data-retained', 'yes');
  expect(await page.locator('[data-region="stop-controls"]').boundingBox(), JSON.stringify({ stopBox })).toEqual(stopBox);
  await page.locator('[data-job-step="stock"]').click();
  await expect(stock.getByLabel('Width')).toHaveValue('240');
  for (const theme of ['dark', 'light']) {
    await page.evaluate((value) => { document.documentElement.dataset['theme'] = value; }, theme);
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`job-${theme}.png`) });
  }
  await page.reload();
  await expect(page.locator('[data-preview="file-name"]')).toHaveText('test-square.nc');
  await page.locator('[data-job-step="stock"]').click();
  await expect(stock.getByLabel('Width')).toHaveValue('240');
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 720 });
    const size = await page.evaluate(() => ({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight, iw: innerWidth, ih: innerHeight }));
    expect(size.w, JSON.stringify({ size })).toBeLessThanOrEqual(size.iw);
    expect(size.h, JSON.stringify({ size })).toBeLessThanOrEqual(size.ih);
    await expect(page.locator('[data-region="stop-controls"]')).toBeVisible();
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`job-${width}.png`) });
  }
});
