import { expect, test } from './fixtures.ts';
import { memberPage } from './memberFixture.ts';
import { connect, open, phase, session, start, zigzag } from './jobFlow.ts';

for (const next of [null, 'bob']) {
  test('the same worker streams with Stop reachable after ' + (next ?? 'expiry'), async ({ page }) => {
    const { refresh } = await memberPage(page, 'light', true);
    const worker = await connect(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page, zigzag(90), 'private.nc');
    await start(page);
    await expect.poll(() => phase(worker)).toBe('running');
    await refresh(next);
    await expect(page.locator('[data-gate=sign-in]')).toBeVisible();
    await expect(page.locator('[data-screen=job]')).toHaveCount(0);
    const count = async () => (await session(worker)).job!.acked;
    const before = await count();
    await expect.poll(count).toBeGreaterThan(before);
    await page.locator('.statebar [data-action=stop-job]').click();
    await expect.poll(() => phase(worker), { timeout: 15000 }).toBe('stopped');
  });
}
