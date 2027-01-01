import { test, expect } from './fixtures.ts';
import { fakeRecords, setupRecord, stubAccount } from './accountRecords.ts';
import { connect, open, settled, zigzag } from './jobFlow.ts';

test('another profile removes a reviewed tool, and offline review still permits a fresh acknowledgement', async ({ page, browser, baseURL }) => {
  const other = await browser.newPage(baseURL ? { baseURL } : {});
  try {
    await stubAccount(page);
    await stubAccount(other);
    const store = await fakeRecords(other, [setupRecord({ dismissed: true })]);
    await page.route('**/api/records/**', route => route.fulfill({ json: {
      records: store.ofKind(new URL(route.request().url()).pathname.split('/')[3] ?? ''),
    } }));
    await other.goto('/');
    await other.locator('[data-region=rail] [data-view=library]').click();
    await other.locator('#library-tab-tools').click();
    await other.locator('[data-action=add-tool]').click();
    await other.locator('#tool-tab-details').click();
    await other.locator('[data-tool-field=name]').fill('Shared cutter');
    await other.locator('[data-action=save-tool]').click();
    await expect.poll(() => store.ofKind('tool').length).toBe(1);
    await connect(page);
    await page.locator('[data-region=rail] [data-view=job]').click();
    await open(page, zigzag(10, [], ['T1 M6']));
    const tick = page.locator('[data-job=confirm-start-box]');
    await (await settled(tick)).check();
    await other.locator('[data-tool-row="1"] .row-link').click();
    await other.locator('[data-action=tool-delete]').click();
    await other.locator('[data-action=tool-delete-confirm]').click();
    await expect.poll(() => store.ofKind('tool')[0]?.archivedAt).toBeTruthy();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(tick).not.toBeChecked();
    await expect(page.locator('body')).not.toContainText('Shared cutter');
    await page.route('**/api/records/**', route => route.abort());
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByText('Account sync is unavailable.', { exact: true })).toBeVisible();
    await (await settled(tick)).check();
    await expect(page.locator('[data-action=start-job]')).toBeEnabled();
  } finally { await other.close(); }
});
