/**
 * What a page tells its machine worker when it ends (pagePulse.ts, TT-4): `pageLeaving` when the tab is closed, nothing
 * when the page reloads itself. With the browser's own events. The browser's reload button cannot be told from closing,
 * and neither can `page.goto`, so this spec opens the page once and does not use `machineWorker`, which opens it again.
 */
import { expect, test } from './fixtures.ts';

const KEY = 'test-page-leaving';

test('a page tells its worker that the tab is closing, and nothing when it reloads itself', async ({ page }) => {
  const tab = await page.context().newPage();
  await tab.goto('/');
  // Counted in storage, where the other tab can still read it after this one is gone.
  const told = () => tab.evaluate((key) => Number(localStorage.getItem(key)), KEY);
  const ready = () => expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await page.addInitScript((key) => {
    const send = Worker.prototype.postMessage as (...args: unknown[]) => void;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      if ((args[0] as { kind?: unknown } | null)?.kind === 'pageLeaving') localStorage.setItem(key, String(Number(localStorage.getItem(key)) + 1));
      send.apply(this, args);
    };
  }, KEY);
  await page.goto('/');
  await ready();
  await Promise.all([page.waitForEvent('load'), page.evaluate(() => { location.reload(); })]);
  await ready();
  // A change of Run's own address falls into the reload: Chrome reports the reload as dropped, and reloads all the same.
  await Promise.all([page.waitForEvent('load'), page.evaluate(() => { location.reload(); history.replaceState(history.state, ''); })]);
  await ready();
  expect(await told()).toBe(0);
  await page.close();
  await expect.poll(told).toBe(1);
});
