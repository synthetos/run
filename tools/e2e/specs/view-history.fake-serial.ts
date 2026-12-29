import { expect, test } from './fixtures.ts';
import { connect, open, phase, session, start, zigzag } from './jobFlow.ts';

test('Back stays on the same running job with Pause and Stop reachable', async ({ page }) => {
  const worker = await connect(page);
  await open(page, zigzag(80));
  await start(page);
  await expect.poll(() => phase(worker)).toBe('running');
  const total = (await session(worker)).job?.total;
  await page.locator('[data-region="rail"] [data-view="analyze"]').click();
  await expect(page).toHaveURL(/#analyze$/);
  await page.goBack();
  await expect(page.locator('[data-screen="job"]')).toBeVisible();
  expect((await session(worker)).job?.total).toBe(total);
  expect(await phase(worker)).toBe('running');
  const controls = page.locator('[data-region="stop-controls"]');
  await controls.locator('.stop-button.pause').click();
  await expect.poll(() => phase(worker)).toBe('paused');
  await controls.locator('[data-action="stop-job"]').click();
  await expect.poll(() => phase(worker)).toBe('stopped');
});
