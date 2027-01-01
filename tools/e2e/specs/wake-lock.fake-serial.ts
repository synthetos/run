import { expect, test } from './fixtures.ts';
import { connect, open, phase, press, start, zigzag } from './jobFlow.ts';

test('the ready review holds the screen through Start and releases it on completion', async ({ page }) => {
  // Keep the browser's real sentinels. The strip alone cannot distinguish
  // holding the old lock from acquiring one for the next Ready review.
  await page.addInitScript(() => {
    const request = navigator.wakeLock.request.bind(navigator.wakeLock);
    const locks: WakeLockSentinel[] = [];
    Object.assign(window, { reviewLocks: locks });
    navigator.wakeLock.request = async type => {
      const lock = await request(type);
      locks.push(lock);
      return lock;
    };
  });
  const worker = await connect(page);
  await open(page, zigzag(10));
  const status = page.locator('[data-strip="wake"]');
  await expect(status).toHaveText('Wake lock: ON');
  const current = () => page.evaluateHandle(() => (window as Window & { reviewLocks?: WakeLockSentinel[] }).reviewLocks!.at(-1)!);
  const first = await current();
  await start(page);
  await expect.poll(() => phase(worker)).toMatch(/^(running|draining|ending)$/);
  await expect(status).toHaveText('Wake lock: ON');
  expect(await first.evaluate(lock => lock.released)).toBe(false);
  await expect.poll(() => phase(worker)).toBe('done');
  await expect.poll(() => first.evaluate(lock => lock.released)).toBe(true);
  // The finished file is already offered for another run.
  await expect(page.locator('[data-action="run-again"]')).toBeVisible();
  await expect(status).toHaveText('Wake lock: ON');
  const next = await current();
  expect(await next.evaluate(lock => lock.released)).toBe(false);
  const picker = page.waitForEvent('filechooser');
  await press(page.getByRole('button', { name: 'Open another file' }));
  await (await picker).setFiles([]);
  await expect(page.locator('[data-job-step="file"]')).toHaveAttribute('aria-current', 'step');
  await page.locator('[data-action="job-close"]').click();
  await expect(page.locator('[data-preview="file-name"]')).toHaveText('none');
  expect(await phase(worker)).toBe('done'); // The worker retains the receipt.
  await expect.poll(() => next.evaluate(lock => lock.released)).toBe(true);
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
