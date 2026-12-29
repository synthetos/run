import { expect, test } from './fixtures.ts';
import { connect } from './boardSetup.ts';

for (const theme of ['light', 'dark'] as const) {
  test('Restore of the unchanged board stays on Backups with a result in ' + theme, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await connect(page);
    await page.locator('[data-board-tab="backups"]').click();
    await page.locator('#board-pane-backups [data-action="backup"]').click();
    const restore = page.locator('[data-action="backup-restore"]').first();
    await expect(restore).toBeVisible();
    await restore.click();
    const notice = page.getByText('There is nothing to restore.', { exact: true });
    await expect(notice.or(page.locator('#board-pane-settings:visible')).first()).toBeVisible();
    const folder = process.env['RESTORE_SHOTS'];
    if (folder) await page.screenshot({ path: folder + '/' + theme + '.png' });
    await expect(notice).toBeVisible();
    await expect(restore).toBeVisible();
  });
}
