import { expect, test } from './fixtures.ts';
import { memberPage } from './memberFixture.ts';
import { connect, open, phase, press, session, start, zigzag } from './jobFlow.ts';

test('a failed session read keeps progress and Pause, Resume and Stop usable', async ({ page }) => {
  const { failedRead, change } = await memberPage(page, 'light', true);
  const worker = await connect(page);
  await open(page, zigzag(90));
  await start(page);
  await expect.poll(() => phase(worker)).toBe('running');
  await failedRead();
  const card = page.locator('[data-job=status]');
  await expect(card).toBeVisible();
  const count = async () => (await session(worker)).job!.acked;
  const before = await count();
  await expect.poll(count).toBeGreaterThan(before);
  await page.locator('.statebar .stop-button.pause').click();
  await expect.poll(() => phase(worker)).toBe('paused');
  await press(card.locator('[data-machine-control=resume]'));
  await expect.poll(() => phase(worker)).toBe('running');
  await change('alice');
  await page.locator('.statebar [data-action=stop-job]').click();
  await expect.poll(() => phase(worker), { timeout: 15000 }).toBe('stopped');
});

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
