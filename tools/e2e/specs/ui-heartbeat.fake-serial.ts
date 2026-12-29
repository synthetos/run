import { expect, test } from './fixtures.ts';
import { connect, open, phase, session, start, zigzag } from './jobFlow.ts';

test('T-S65 a visible main thread stall faults the job even while the fake board replies', async ({ page }) => {
  const worker = await connect(page);
  await open(page, zigzag(100));
  await start(page);
  await expect.poll(() => phase(worker)).toBe('running');
  expect(await page.evaluate(() => document.hidden)).toBe(false);
  // A real long task on this page only. The dedicated worker and simulated
  // controller keep their clocks, including the worker's five-second deadline.
  await page.evaluate(() => {
    const until = performance.now() + 5200;
    while (performance.now() < until) { /* simulate a frozen renderer */ }
  });
  expect((await session(worker)).fault?.cause).toBe('pageSilent');
  await expect(page.locator('[role="alertdialog"]')).toContainText('The page stopped responding for 5 s during the job.');
});
