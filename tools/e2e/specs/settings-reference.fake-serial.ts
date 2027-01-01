import { expect, test } from './fixtures.ts';
import { request } from './machineWorker.ts';
import { connect, session } from './jobFlow.ts';

const PORT = { usbVendorId: 0x0403, usbProductId: 0x6015, grantIndex: 0 } as const;

test('All settings keeps search results visible after a write and closes Applied on reconnect', async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await connect(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('[data-region="rail"] [data-view="board"]').click();
  await page.locator('[data-action=ui-level-advanced]').click();
  await page.locator('[data-board-tab="settings"]').click();
  await expect(page.locator('[data-settings="recorded"], [data-settings="match"]').first()).toBeVisible({ timeout: 20_000 });
  await page.locator('[data-action=ui-level-advanced]').click();
  await page.locator('[data-board-tab="axes"]').click();
  await page.locator('#board-pane-axes [data-subtab="x"]').click();
  const field = page.locator('#board-pane-axes [data-setting-control="xfr"] input');
  await expect(field).toBeEnabled({ timeout: 20_000 });
  const old = await field.inputValue();
  await field.fill(String(Number(old) - 100));
  await field.press('Tab');
  await page.locator('[data-region="pending-bar"] [data-action="review-apply"]').click();
  const tray = page.locator('[data-region="pending-changes"]');
  await tray.locator('[data-action="apply-settings"]').click();
  const dialog = page.locator('[data-dialog="apply-confirm"]');
  await expect(dialog).toBeVisible();
  await dialog.locator('[data-action="confirm-apply"]').click();
  await expect(tray.locator('[data-apply="done"]')).toBeVisible({ timeout: 20_000 });
  await page.locator('[data-action=ui-level-advanced]').click();
  await page.locator('[data-board-tab="settings"]').click();
  await expect.soft(page.locator('[data-settings]')).toContainText('Settings written and read back', { timeout: 10_000 });
  const pane = page.locator('#board-pane-settings');
  await pane.locator('.settings-search').fill('idle');
  const rows = pane.locator('.settings-page tbody tr[data-key]');
  const visibleRows = () => rows.evaluateAll(lines => {
    const box = lines[0]?.closest('.settings-page')?.getBoundingClientRect();
    const review = document.querySelector('.review-panel')?.getBoundingClientRect();
    if (!box || !review) return 0;
    return lines.filter(line => line.getBoundingClientRect().bottom <= Math.min(box.bottom, review.top) + 1).length;
  });
  for (const height of [800, 700]) {
    await page.setViewportSize({ width: 1280, height });
    await expect.configure({ soft: true }).poll(visibleRows).toBeGreaterThanOrEqual(3);
    await expect(rows.first()).toBeInViewport();
  }

  expect(await request(worker, { v: 3, kind: 'close' })).toMatchObject({ ok: true });
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).base, { timeout: 15_000 }).toBe('IDLE_UNHOMED');
  await expect(page.locator('[data-settings="drift"]')).toBeVisible({ timeout: 20_000 });
  await expect.soft(page.locator('[data-settings="drift"]')).not.toContainText(/T\d\d:\d\d:\d\d\.\d+Z/);
  await expect(tray).toBeHidden();
});
