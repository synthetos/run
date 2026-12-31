import { test, expect } from './fixtures.ts';
import { fakeRecords, setupRecord, stubAccount } from './accountRecords.ts';

test('Library-only work survives quota dismissal, cancelled sign-out and retry into a second profile', async ({ page, browser, baseURL }) => {
  await stubAccount(page);
  const account = await fakeRecords(page, [setupRecord({ dismissed: true })]);
  await page.route('**/api/records/tool/*', route => route.fulfill({ status: 413, json: { error: 'quota' } }), { times: 1 });
  await page.goto('/');
  await page.locator('[data-region=rail] [data-view=library]').click();
  await page.locator('#library-tab-tools').click();
  await page.locator('[data-action=add-tool]').click();
  await page.locator('#tool-tab-details').click();
  await page.locator('[data-tool-field=name]').fill('Only in this profile');
  await page.locator('[data-action=save-tool]').click();
  const notice = page.locator('[data-library-notice]');
  await expect(notice).toContainText('Only in this profile');
  await notice.getByText('Dismiss').click();
  await page.locator('.account-button').click();
  await page.locator('[data-action=sign-out]').click();
  const dialog = page.locator('[aria-labelledby=pending-title]');
  await expect(dialog).toContainText('Only in this profile');
  await dialog.locator('[data-action=cancel-sign-out]').click();
  if (!(await page.locator('#account-menu').isVisible())) await page.locator('.account-button').click();
  expect(account.ofKind('tool')).toHaveLength(0);
  await page.locator('#account-menu').getByText('Try again').click();
  await expect.poll(() => account.ofKind('tool').length).toBe(1);
  await expect(page.locator('#account-menu')).toContainText('Saved to your account');
  await expect(notice).toHaveCount(0);
  const other = await browser.newPage(baseURL ? { baseURL } : {});
  try {
    await stubAccount(other);
    await fakeRecords(other, [...account.records.values()]);
    await other.goto('/');
    await other.locator('[data-region=rail] [data-view=library]').click();
    await other.locator('#library-tab-tools').click();
    await expect(other.locator('[data-tool-row="1"]')).toContainText('Only in this profile');
  } finally { await other.close(); }
});
