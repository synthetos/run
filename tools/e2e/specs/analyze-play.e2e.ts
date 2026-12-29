import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';

for (const theme of ['light', 'dark'] as const) {
  test('paused Play follows a blocker and resumes beyond it in ' + theme, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/');
    await ready(page);
    const code = 'G21 G90 G17\nG1 X100 F600\n(note)\nG1 X12.3.4\nG1 X110\nM30\n';
    await page.locator('[data-region=job] [data-preview=file]').setInputFiles({ name: 'jump.nc', mimeType: 'text/plain', buffer: Buffer.from(code) });
    const toggle = page.locator('[data-action=play-toggle]');
    await toggle.click();
    await toggle.click();
    await page.locator('[data-region=rail] [data-view=analyze]').click();
    await page.getByRole('button', { name: 'Show in G-code' }).first().click();
    const slider = page.locator('#preview-scrub');
    await expect(slider).toHaveValue('4');
    const dir = process.env['RUN_VIEW_SHOTS'];
    if (dir) await page.screenshot({ path: dir + '/jump-' + theme + '.png', animations: 'disabled' });
    await toggle.click();
    await expect(slider).toHaveValue('6', { timeout: 3000 });
  });
}
