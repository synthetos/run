import { expect, test } from './fixtures.ts';
import { memberPage } from './memberFixture.ts';

for (const theme of ['light', 'dark'] as const) {
  test('member boundary omits checklist Connect without permission in ' + theme, async ({ page }) => {
    const { change, picture } = await memberPage(page, theme);
    await change('alice', true);
    await page.locator('[data-job-step=run]').click();
    await expect(page.locator('[data-ready-item=machine]')).toBeVisible();
    await expect(page.locator('[data-action=ready-connect]')).toHaveCount(0);
    await expect(page.locator('[data-ready-item=machine]')).toContainText('Connecting is open to testers for now.');
    await picture('restricted');
  });
}

test('a connection refusal can be closed after permission changes', async ({ page }) => {
  const { change } = await memberPage(page, 'light', true);
  await change('alice', true);
  await page.route('**/api/identity', route => route.fulfill({ json: { identity: null } }));
  await page.route('**/api/session', route => route.fulfill({ json: {
    account: { subject: 'usr_alice', display: '@alice', canConnect: false }, signIn: true,
  } }));
  await page.locator('.statebar [data-action=connect]').click();
  const dialog = page.locator('[role=alertdialog][aria-labelledby=refused-title]');
  await expect(dialog).toContainText('Connecting is open to testers for now.');
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});
