import { expect, test } from './fixtures.ts';
import { memberPage } from './memberFixture.ts';

for (const theme of ['light', 'dark'] as const) {
  test('member boundary drops source and analysis on focus in ' + theme, async ({ page }) => {
    const { change, view, act, seed, picture } = await memberPage(page, theme);
    await change('alice', true);
    await view('projects');
    await act('project-new');
    await page.locator('[data-project=file-input]').setInputFiles({ name: 'alice.nc', mimeType: 'text/plain', buffer: Buffer.from('G21 G90\nG1 X73 F600\nM30\n') });
    await act('project-open');
    await view('analyze');
    await expect(page.locator('[data-screen=analyze]')).toContainText('alice.nc');
    await seed();
    await change('bob');
    await view('job');
    await expect(page.locator('[data-screen=job]')).not.toContainText('alice.nc');
    await expect(page.locator('[data-screen=job]')).not.toContainText('G1 X73');
    await view('analyze');
    await expect(page.locator('[data-screen=analyze]')).toContainText('Open a file in Job.');
    await expect(page.locator('[data-screen=analyze]')).not.toContainText('alice.nc');
    await picture('analysis');
  });
}

test('a disk file cannot follow a sign-out into a different account', async ({ page }) => {
  const { change, view, seed } = await memberPage(page, 'light');
  await change('alice', true);
  await page.locator('[data-job-step=run]').click();
  await page.locator('[data-region=job] [data-preview=file]').setInputFiles({
    name: 'private-local.nc', mimeType: 'text/plain', buffer: Buffer.from('G21 G90\nG1 X17 F100\nM30\n'),
  });
  await view('analyze');
  await expect(page.locator('.analyze-scroll')).toBeVisible();
  await expect(page.locator('[data-screen=analyze]')).toContainText('private-local.nc');
  await page.locator('.account-button').click();
  await page.locator('#account-menu [data-action=sign-out]').click();
  await expect(page.locator('[data-gate=sign-in]')).toBeVisible();
  await seed();
  await change('bob');
  await view('analyze');
  await expect(page.locator('[data-screen=analyze]')).toContainText('Open a file in Job.');
  await expect(page.locator('body')).not.toContainText('private-local.nc');
});
