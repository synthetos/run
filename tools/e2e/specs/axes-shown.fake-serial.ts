import { selectRotaryProfile } from './rotaryProfile.ts';
import { expect, test } from './fixtures.ts';
import { machineWorker, request } from './machineWorker.ts';
import { PORT, session } from './jobFlow.ts';

test('board enablement alone never shows A, with no profile or with an X-Carve', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const worker = await machineWorker(page);
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).base, { timeout: 10_000 }).toBe('IDLE_UNHOMED');
  const a = page.locator('[data-position-axis="a"]');
  await expect(page.locator('[data-position-axis="z"]')).toBeVisible();
  await expect.poll(() => session(worker)).toMatchObject({ rotaryAvailable: false });
  await expect(a).toHaveCount(0);
  await page.locator('[data-region="rail"] [data-view="library"]').click();
  await page.locator('[data-tab="catalogue"]').click();
  await page.locator('[data-template="xcarve"] [data-action="copy-machine"]').click();
  await page.locator('[data-action="job-use-machine"]').click();
  await expect(page.locator('[data-job-step="machine"] small')).toContainText('My X-Carve');
  await expect(page.locator('[data-position-axis="z"]')).toBeVisible();
  await expect(a).toHaveCount(0);
});

for (const bound of [true, false]) {
  test(`a rotary profile ${bound ? 'bound to this board shows A' : 'bound to another board hides A'}`, async ({ page }) => {
    await selectRotaryProfile(page, bound ? 'SIM-EN-0001' : 'ANOTHER-BOARD');
    const worker = await machineWorker(page);
    expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
    await expect.poll(() => session(worker), { timeout: 10_000 }).toMatchObject({
      identity: { id: 'SIM-EN-0001' }, rotaryAvailable: bound, reports: { phase: 'done' },
    });
    await expect(page.locator('[data-position-axis="z"]')).toBeVisible();
    const a = page.locator('[data-position-axis="a"]');
    if (bound) await expect(a).toBeVisible();
    else await expect(a).toHaveCount(0);
  });
}
