/** The empty state and the order of the Analyze sections in both UI levels. */
import { showWorkspace } from './workspace-navigation.ts';
import { pageSize } from './layoutEvidence.ts';
import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';
import { connect } from './boardSetup.ts';
import { expectFit } from './analyzeFit.ts';

for (const theme of ['light', 'dark'] as const) {
  test(`Connected Analyze results fit the workspace in ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await connect(page, { eeprom: { __layout: 10002, xjm: 0, xsx: 2 } });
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
      await expect(panel.locator('.analyze-ops').getByText('Material: MDF.')).toBeInViewport();
      await expect(panel.locator('.analyze-fixes').getByText('1 warning', { exact: true })).toBeInViewport();
      if (level === 'advanced') await expect(panel.locator('[data-analyze=histogram]')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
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
    await expect(view.locator('.title-block p')).toHaveText('Open a file in Job.');
    await expect(view.locator('[data-analyze="empty"] p')).toHaveText(['No file open.', 'Stock: MDF.']);

    await rail.locator('[data-view="job"]').click();
    await page.locator('[data-job-step="run"]').click();
    const program = 'G21 G90 G17\nG0 X0 Y0 Z5\nG1 Z-1 F200\nG1 X100 F1500\nG0 Z5\nM30\n';
    await page.locator('[data-region="job"] [data-preview="file"]').setInputFiles({
      name: 'slot.nc', mimeType: 'text/plain', buffer: Buffer.from(program),
    });
    await analyze.click();
    await expect(view.locator('.title-block p')).toHaveText('slot.nc');
    await expect(view.locator('[data-analyze="summary"]')).toBeVisible();
    await expect(view.locator('[data-analyze="empty"]')).toHaveCount(0);
    const sections = view.locator('.analyze-page > [data-analyze]');
    for (const level of ['simple', 'advanced'] as const) {
      await page.locator(`[data-action="ui-level-${level}"]`).click();
      const expected = ['summary', 'fixes', 'advice'];
      if (level === 'advanced') expected.push('details');
      await expect(sections).toHaveCount(expected.length);
      expect(await sections.evaluateAll(nodes => nodes.map(n => n.getAttribute('data-analyze')))).toEqual(expected);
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
  });
}

test('dial speeds spread over the entered range and stay editable without Enter', async ({page}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await ready(page);
  await page.locator('[data-job-step=place]').click();
  await page.locator('[data-sample=mounting-plate]').click();
  await showWorkspace(page, 'machines');
  await page.locator('[data-tab=catalogue]').click();
  await page.locator('[data-template=xcarve] [data-action=copy-machine]').click();
  await page.locator('[data-bed=hole-grid] summary').click();
  await page.locator('[data-action=bed-grid-save]').click();
  await showWorkspace(page, 'job');
  await page.locator('[data-job-step=machine]').click();
  await page.locator('[data-setup=machine]').selectOption({index:1});
  await page.locator('[data-action=ui-level-advanced]').click();
  await page.locator('[data-job-step=check]').click();
  await page.locator('[data-action=advisor-open]:visible').click();
  const field = (key: string) => page.locator(`[data-advisor-field="${key}"]`);
  await field('frame').selectOption('hobby');
  await field('spindle').selectOption('dial-router');
  for (const [key,value] of Object.entries({minRpm:'10000',maxRpm:'30000',powerKw:'1.2'})) {
    await field(key).fill(value);
    await field(key).press('Tab');
  }
  const speeds = page.locator('[data-dial]');
  await expect(speeds).toHaveCount(6);
  const first = (await speeds.first().boundingBox())!;
  expect((await field('dial').boundingBox())!.width).toBeLessThan(first.width);
  expect(first.width).toBeLessThanOrEqual(112);
  expect((await speeds.nth(2).boundingBox())!.y).toBe(first.y);
  await field('dial').fill('3');
  await field('dial').press('Tab');
  await expect(speeds).toHaveCount(3);
  await expect(speeds.nth(1)).toHaveValue('20000');
  await speeds.nth(1).fill('18500');
  await speeds.nth(1).press('Tab');
  await expect(speeds.nth(1)).toHaveValue('18500');
  await expect(speeds.last()).toHaveValue('30000');
  for (const count of [5, 2]) {
    await field('dial').fill(String(count));
    await field('dial').press('Tab');
    await expect(speeds).toHaveCount(count);
    await expect(speeds.nth(1)).toHaveValue('18500');
  }
});
