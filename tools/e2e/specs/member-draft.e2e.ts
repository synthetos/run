import { expect, test } from './fixtures.ts';
import { memberPage } from './memberFixture.ts';

for (const theme of ['light', 'dark'] as const) {
  test('member boundary protects an unsaved description on expiry in ' + theme, async ({ page }) => {
    const { change, view, act } = await memberPage(page, theme);
    await change('alice', true);
    await view('projects');
    await act('project-new');
    await expect(page.locator('.account-button')).toHaveAccessibleName(/Saved to your account/);
    await page.locator('[data-project-tab=notes]').click();
    await act('project-edit-description');
    await page.fill('#project-description', 'Private unsaved note');
    await page.locator('.account-button').click();
    await page.locator('#account-menu [data-action=sign-out]').click();
    await expect(page.locator('#pending-title')).toBeVisible();
    await expect(page.getByRole('alertdialog')).not.toContainText('Signing out pauses uploads.');
    await act('cancel-sign-out');
    await change(null);
    await change('bob', true);
    await view('projects');
    await expect(page.locator('#project-description')).toHaveCount(0);
    await change('alice', true);
    await view('projects');
    await page.locator('[data-project-row]').first().click();
    await page.locator('[data-project-tab=notes]').click();
    await expect(page.locator('#project-description')).toHaveValue('Private unsaved note');
    await act('project-cancel-description');
    await expect(page.locator('.account-button')).toHaveAccessibleName(/Saved to your account/);
  });
}
