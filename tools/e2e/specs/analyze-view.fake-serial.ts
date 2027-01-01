/** The empty state and the order of the Analyze sections in both UI levels. */
import { showWorkspace } from './workspace-navigation.ts';
import { pageSize } from './layoutEvidence.ts';
import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';
import { connect } from './boardSetup.ts';
import { expectFit, openCard } from './analyzeFit.ts';

for (const theme of ['light', 'dark'] as const) {
  test(`Connected Analyze results fit the workspace in ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await connect(page, { eeprom: { __layout: 10003, xjm: 0, xsx: 2 } });
    await page.locator('[data-region=rail] [data-view=job]').click();
    await page.locator('[data-job-step=run]').click();
    await page.locator('[data-region=job] [data-preview=file]').setInputFiles({
      name: 'slot.nc', mimeType: 'text/plain', buffer: Buffer.from('G21 G90 G17\nG0 X0 Y0 Z5\nG1 Z-1 F200\nG1 X100 F1500\nG0 Z5\nM30\n'),
    });
    await page.locator('[data-region=rail] [data-view=analyze]').click();
    const panel = page.locator('.analyze-scroll');
    for (const level of ['simple', 'advanced']) {
      await page.locator(`[data-action=ui-level-${level}]`).click();
      await expect(panel.locator('[data-analyze=summary]')).toBeVisible();
      await expect(panel.locator('[data-fact=material]')).toHaveText('Material MDF');
      await expect(panel.locator('.analyze-index').getByText('1 warning', { exact: true })).toBeInViewport();
      await page.evaluate(() => document.fonts.ready);
      await expectFit(panel);
      if (level === 'simple') continue;
      await openCard(panel, 'Details');
      await expect(panel.locator('[data-analyze=histogram]')).toBeVisible();
      await expectFit(panel);
    }
  });

  test(`Analyze replaces its empty state and adds details last in Advanced (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/');
    await ready(page);
    const rail = page.locator('[data-region="rail"]');
    const analyze = rail.locator('[data-view="analyze"]');
    const view = page.locator('[data-screen="analyze"]');
    await analyze.click();
    await expect(view.locator('[data-analyze="empty"] p')).toHaveText(['No file open.']);
    await view.getByRole('button', { name: 'Go to File' }).click();
    await expect(page.locator('[data-job-step="file"]')).toBeFocused();
    const program = 'G21 G90 G17\nG0 X0 Y0 Z5\nG1 Z-1 F200\nG1 X100 F1500\nG0 Z5\nM30\n';
    await page.locator('[data-region="job"] [data-preview="file"]').setInputFiles({
      name: 'slot.nc', mimeType: 'text/plain', buffer: Buffer.from(program),
    });
    await analyze.click();
    await expect(view.locator('.title-block p')).toHaveText('slot.nc');
    await expect(view.locator('[data-analyze="summary"]')).toBeVisible();
    await expect(view.locator('[data-analyze="empty"]')).toHaveCount(0);
    for (const level of ['simple', 'advanced'] as const) {
      await page.locator(`[data-action="ui-level-${level}"]`).click();
      await expect(view.locator('.analyze-index').getByRole('button', { name: 'Details' })).toHaveCount(level === 'advanced' ? 1 : 0);
      // The file names no tool: its operation asks first.
      await expect(view.locator('.analyze-row').filter({ hasText: 'Which tool is in the spindle?' }).getByRole('button', { name: 'Add a tool' })).toBeVisible();
      await expect(view.locator('[data-analyze="connect"]')).toHaveText('Connect to get a closer time.');
      const dimensions = await pageSize(page);
      expect(dimensions.scrollWidth > dimensions.innerWidth || dimensions.scrollHeight > dimensions.innerHeight, JSON.stringify(dimensions)).toBe(false);
      const dir = process.env['RUN_VIEW_SHOTS'];
      if (dir) {
        await page.evaluate(() => document.fonts.ready);
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${dir}/analyze-${level}-${theme}.png`, animations: 'disabled' });
      }
    }
    await view.locator('[data-action="analyze-back"]').click();
    await expect(page.locator('[data-screen="job"]')).toBeVisible();
    await expect(page.locator('[data-job-step][aria-current="step"]')).toBeFocused();
  });
}

test('dial speeds spread over the entered range and stay editable without Enter', async ({page}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await ready(page);
  await page.locator('[data-job-step=file]').click();
  await page.locator('[data-sample=mounting-plate]').click();
  await showWorkspace(page, 'machines');
  await page.locator('[data-tab=catalogue]').click();
  await page.locator('[data-template=xcarve] [data-action=copy-machine]').click();
  await page.locator('[data-bed=hole-grid] summary').click();
  await page.locator('[data-action=bed-grid-save]').click();
  await page.locator('[data-action=job-use-machine]').click();
  await page.locator('[data-action=ui-level-advanced]').click();
  await showWorkspace(page, 'analyze');
  const field = (key: string) => page.locator(`[data-advisor-field="${key}"]`);
  await field('frame').locator('[data-value=hobby]').click();
  await field('spindle').locator('[data-value=dial-router]').click();
  for (const [key,value] of Object.entries({minRpm:'10000',maxRpm:'30000',powerKw:'1.2'})) {
    await field(key).fill(value);
    await field(key).press('Tab');
  }
  const speeds = page.locator('.dial-table input');
  const thin = (rpm: number) => String(rpm).replace(/(\d)(\d{3})$/, '$1\u2009$2');
  const shown = async (...rpm: number[]) => {
    await expect(speeds).toHaveCount(rpm.length);
    for (const [i, value] of rpm.entries()) await expect(speeds.nth(i)).toHaveValue(thin(value));
  };
  await shown(10000, 14000, 18000, 22000, 26000, 30000);
  expect((await speeds.nth(5).boundingBox())!.y).toBe((await speeds.first().boundingBox())!.y);
  await field('dial').fill('3');
  await field('dial').press('Tab');
  // Tab lands on the first speed. Only that focused value is ungrouped.
  await expect(speeds).toHaveCount(3);
  await expect(speeds.first()).toBeFocused();
  await expect(speeds.first()).toHaveValue('10000');
  await expect(speeds.nth(1)).toHaveValue(thin(20000));
  await expect(speeds.nth(2)).toHaveValue(thin(30000));
  // Tab in and type: the new speed replaces the old one.
  await speeds.first().press('Tab');
  await page.keyboard.type('18500');
  await page.keyboard.press('Tab');
  await expect(speeds.nth(2)).toBeFocused();
  await speeds.nth(2).press('Tab');
  await shown(10000, 18500, 30000);
  await expect(page.locator('[data-analyze=dial-note]')).toHaveText('Position 2 set by you.');
  for (const count of [5, 2]) {
    await field('dial').fill(String(count));
    await field('dial').press('Tab');
    await expect(speeds).toHaveCount(count);
    await expect(speeds.nth(1)).toHaveValue(thin(18500));
  }
  await page.locator('[data-action=dial-reset]').click();
  await shown(10000, 30000);
  await expectFit(page.locator('.analyze-scroll'));
});
