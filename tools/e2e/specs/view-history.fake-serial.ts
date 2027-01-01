import { expect, test } from './fixtures.ts';
import { connect, open, phase, session, start, zigzag } from './jobFlow.ts';

test('Back stays on the same running job with Pause and Stop reachable', async ({ page }) => {
  const worker = await connect(page);
  await page.locator('[data-job-step="stock"]').click();
  await open(page, zigzag(80));
  await start(page);
  await expect.poll(() => phase(worker)).toBe('running');
  const total = (await session(worker)).job?.total;
  await page.locator('[data-region="rail"] [data-view="analyze"]').click();
  await expect(page).toHaveURL(/#analyze$/);
  await page.goBack();
  await expect(page.locator('[data-screen="job"]')).toBeVisible();
  await page.goBack(); // The Stock entry cannot move a live job out of Run.
  await expect(page.locator('[data-job-step="run"]')).toHaveAttribute('aria-current', 'step');
  expect((await session(worker)).job?.total).toBe(total);
  expect(await phase(worker)).toBe('running');
  const controls = page.locator('[data-region="stop-controls"]');
  await controls.locator('.stop-button.pause').click();
  await expect.poll(() => phase(worker)).toBe('paused');
  await controls.locator('[data-action="stop-job"]').click();
  await expect.poll(() => phase(worker)).toBe('stopped');
});

test('a restored Board view yields to the position check on the first connection', async ({page}) => {
  const { MACHINE_WORKER_PATH, request } = await import('./machineWorker.ts');
  const nextMachine = () => page.waitForEvent('worker', { predicate: w => MACHINE_WORKER_PATH.test(new URL(w.url()).pathname) });
  // Board can be visible before Playwright reports its worker. Consume that event before listening for the reload.
  await Promise.all([nextMachine(), page.goto('/#board')]);
  await expect(page.locator('[data-screen=board]')).toBeVisible();
  const [worker] = await Promise.all([nextMachine(), page.reload()]);
  await expect(page.locator('[data-screen=board]')).toBeVisible();
  const port = {usbVendorId:0x0403, usbProductId:0x6015, grantIndex:0};
  expect(await request(worker, {v:3,kind:'open',port,previousSessionEnded:true})).toMatchObject({ok:true});
  await expect(page.locator('[data-region=unknown-exits]')).toBeVisible();
  await expect(page).toHaveURL(/#job$/);
});
