import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';
import { stubAccount, fakeRecords, setupRecord } from './accountRecords.ts';
import { ownToolRecords } from './ownTools.ts';

for (const theme of ['light', 'dark'] as const) {
  test('Analyze keeps the assumed cutter editable in ' + theme, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme: theme });
    await stubAccount(page, { canConnect: false });
    await fakeRecords(page, [setupRecord({ dismissed: true }), ...ownToolRecords()]);
    await page.goto('/');
    await ready(page);
    await page.locator('[data-region=job] [data-preview=file]').setInputFiles({ name: 'implicit.nc', mimeType: 'text/plain', buffer: Buffer.from('G21 G90 G17\nG1 X30 F600\nG1 Y40\nM30\n') });
    await page.locator('[data-region=rail] [data-view=analyze]').click();
    const picker = page.locator('[data-advisor-field=tool]');
    await picker.selectOption('1');
    await expect(picker).toHaveValue('1');
    await picker.selectOption('2');
    await expect(picker).toHaveValue('2');
    await expect(picker).toHaveAccessibleName('Tool');
    await expect(page.locator('[data-advisor-operation]')).toContainText('The file does not name it.');
    const dir = process.env['RUN_VIEW_SHOTS'];
    if (dir) await page.screenshot({ path: dir + '/implicit-' + theme + '.png', animations: 'disabled' });
  });

  test(`Analyze opens a cancellable T19 draft and finds the saved tool in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme: theme });
    await stubAccount(page, { canConnect: false });
    await fakeRecords(page, [setupRecord({ dismissed: true })]);
    await page.goto('/'); await ready(page);
    const rail = page.locator('[data-region="rail"]');
    await rail.locator('[data-view="job"]').click();
    await page.locator('[data-job-step="run"]').click();
    await page.locator('[data-region="job"] [data-preview="file"]').setInputFiles({
      name: 'probe.nc', mimeType: 'text/plain',
      buffer: Buffer.from('G21 G90 G17\nT19 M6\nG0 X0 Y0 Z5\nG1 Z-1 F200\nG1 X100 F1500\nG0 Z5\nM30\n'),
    });
    const analyze = rail.locator('[data-view="analyze"]');
    const op = page.locator('[data-advisor-operation]');
    const openOperation = () => page.locator('.analyze-index').getByRole('button', { name: /T19/ }).click();
    for (const action of ['cancel-tool', 'save-tool']) {
      await analyze.click();
      await openOperation();
      await expect(op).toContainText('T19 · not in your tool table');
      await op.locator('[data-action="open-tools"]').click();
      await expect(page.locator('[data-tool-field="number"]')).toHaveValue('19');
      await expect(page.locator('[data-tool-row="19"]')).toHaveCount(0);
      const dir = process.env['RUN_VIEW_SHOTS'];
      if (dir && action === 'save-tool') await page.screenshot({ path: `${dir}/t19-${theme}.png`, animations: 'disabled' });
      await page.locator(`[data-action="${action}"]`).click();
    }
    await expect(page.locator('[data-tool-row="19"]')).toBeVisible();
    await analyze.click();
    await openOperation();
    await expect(op).toContainText('T19');
    await expect(op).not.toContainText('not in your tool table');
    await expect(op.locator('[data-action="open-tools"]')).toHaveCount(0);
  });
}
