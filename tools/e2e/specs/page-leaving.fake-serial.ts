/**
 * What a page tells its machine worker when it ends (pagePulse.ts, TT-4): `pageLeaving` when the tab is closed, nothing
 * when the page reloads itself. With the browser's own events. The browser's reload button cannot be told from closing.
 */
import { expect, test } from './fixtures.ts';
import { machineWorker } from './machineWorker.ts';

const KEY = 'test-page-leaving';

test('a page tells its worker that the tab is closing, and nothing when it reloads itself', async ({ page }) => {
  const tab = await page.context().newPage();
  await tab.goto('/');
  // Counted in storage, where the other tab can still read it after this one is gone.
  const told = () => tab.evaluate((key) => Number(localStorage.getItem(key)), KEY);
  await page.addInitScript((key) => {
    const send = Worker.prototype.postMessage as (...args: unknown[]) => void;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      if ((args[0] as { kind?: unknown } | null)?.kind === 'pageLeaving') localStorage.setItem(key, String(Number(localStorage.getItem(key)) + 1));
      send.apply(this, args);
    };
  }, KEY);
  await page.goto('/');
  await machineWorker(page);
  await Promise.all([page.waitForEvent('load'), page.evaluate(() => { location.reload(); })]);
  await machineWorker(page);
  expect(await told()).toBe(0);
  await page.close();
  await expect.poll(told).toBe(1);
});
