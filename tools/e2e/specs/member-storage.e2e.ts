import { fakeRecords } from './accountRecords.ts';
import { expect, test } from './fixtures.ts';
import { memberPage } from './memberFixture.ts';

for (const theme of ['light', 'dark'] as const) {
  test('member boundary isolates the saved bed and stock in ' + theme, async ({ page }) => {
    const { change, view, act, picture, seed, alice } = await memberPage(page, theme);
    await change('alice', true);
    await view('library');
    await page.locator('#mach-tab-catalogue').click();
    await act('copy-machine');
    await page.locator('.my-machine .card-actions button').first().click();
    await page.locator('.machine-edit input').first().fill('Alice private mill');
    await page.keyboard.press('Tab');
    await act('job-use-machine');
    await page.locator('[data-job-step=stock]').click();
    await page.locator('[data-setup-section=stock]').getByRole('textbox', { name: /Width X/ }).fill('133');
    await page.keyboard.press('Tab');
    await expect(page.locator('[data-job-step=stock]')).toContainText('133');
    await expect.poll(() => alice.ofKind('machine').length).toBe(1);
    await seed();
    await change('bob', true);
    const machine = page.locator('.topbar button.crumb');
    await expect(machine).not.toContainText('Alice private mill');
    await expect(page.locator('[data-job-step=stock]')).not.toContainText('133');
    await picture('bed');
    await fakeRecords(page, [...alice.records.values()]);
    await change('alice', true);
    await expect(machine).toContainText('Alice private mill');
    await expect(page.locator('[data-job-step=stock]')).toContainText('133');
  });
}
