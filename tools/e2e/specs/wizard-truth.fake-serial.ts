import { test, expect } from './fixtures.ts';
import { connect, next, open, step, wizard } from './wizardPage.ts';

for (const occupied of [false, true]) {
  test('demo resolves its own tool on Job with T7 ' + (occupied ? 'occupied' : 'free'), async ({ page }) => {
    const { account } = await open(page);
    const skip = page.locator('[data-action=wizard-skip]');
    await next(page).click();
    await next(page).click();
    await skip.click();
    await skip.click();
    if (occupied) {
      await page.locator('[data-action=wizard-catalog]').click();
      await page.locator('[data-catalog-part="52-240"] [data-action=catalog-add]').click();
      await page.locator('.tool-modal [data-action=save-tool]').click();
      await expect(page.locator('[data-wizard=tool]')).toContainText('T7');
    }
    await next(page).click();
    await next(page).click();
    await expect(step(page, 7)).toBeVisible();
    await next(page).click();
    const number = occupied ? 8 : 7;
    await page.locator('[data-action=ui-level-advanced]').click();
    await expect(page.getByText(`T${number} · 1/4" 2-flute end mill`, { exact: true }).first()).toBeVisible();
    await expect.poll(() => [...account.files.values()].some(file => file.toString().includes(`T${number} M6\n`))).toBe(true);
  });
}

test('a lost board cannot bind a machine or offer its firmware', async ({ page }) => {
  const { account, worker } = await open(page);
  await next(page).click();
  await connect(worker);
  await expect(wizard(page).locator('[data-wizard=board]')).toBeVisible();
  await worker.evaluate(() => {
    const fake = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: { endpoint: { disconnect(reason: string): void } }[] } }).__RUN_FAKE_SERIAL__;
    fake.ports.at(-1)!.endpoint.disconnect('USB pulled');
  });
  await expect(wizard(page)).toContainText('Connection lost');
  await page.locator('.wizard-select select').selectOption('lead');
  await next(page).click();
  await expect(step(page, 3)).toBeVisible();
  await expect(wizard(page)).toContainText('Connection lost');
  await expect(wizard(page).locator('[data-action=wizard-update]')).toHaveCount(0);
  await expect.poll(() => account.ofKind('machine').length).toBe(1);
  expect(account.ofKind('machine')[0]?.content).not.toHaveProperty('boardId');
});

for (const reload of [true, false]) {
  test('Done follows the actual open project after ' + (reload ? 'reload' : 'skipping a repeat setup'), async ({ page }) => {
    await open(page);
    const advance = async () => {
      await next(page).click();
      for (let n = 2; n <= 5; n++) await page.locator('[data-action=wizard-skip]').click();
    };
    await advance();
    await next(page).click();
    const headline = page.locator('[data-wizard=headline]');
    await expect(headline).toHaveText('Name plate is open on the Job page');
    if (reload) {
      await page.reload();
      await expect(step(page, 7)).toBeVisible();
      await expect(headline).toHaveText('No project is open yet');
    } else {
      await next(page).click();
      await page.locator('[data-region=rail] [data-view=settings]').click();
      await page.locator('[data-action=run-setup-again]').click();
      await advance();
      await page.locator('[data-action=wizard-skip]').click();
      await expect(headline).toHaveText('Name plate is open on the Job page');
    }
  });
}
