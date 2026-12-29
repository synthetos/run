import { expect, test } from './fixtures.ts';
import { connect, open, phase, start, zigzag } from './jobFlow.ts';

test('the ready review holds the screen through Start and releases it on completion', async ({ page }) => {
  const worker = await connect(page);
  await open(page, zigzag(10));
  const status = page.locator('[data-strip="wake"]');
  await expect(status).toHaveText('Wake lock: ON');
  await start(page);
  await expect.poll(() => phase(worker)).toMatch(/^(running|draining|ending)$/);
  await expect(status).toHaveText('Wake lock: ON');
  await expect.poll(() => phase(worker)).toBe('done');
  await expect(status).toHaveCount(0);
});

test('a denied screen lock keeps the board ready and offers no expert bypass', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => { throw new Error('denied'); } } });
  });
  const worker = await connect(page);
  await open(page, zigzag(10));
  await expect(page.locator('[data-strip="wake"]')).toHaveText('Wake lock: OFF');
  await start(page);
  await expect(page.getByText('Could not keep the screen awake. Try Start again.')).toBeVisible();
  await expect(page.getByText(/NO WAKE LOCK/)).toHaveCount(0);
  expect(await phase(worker)).toBe('ready');
});
