import { expect, test } from './fixtures.ts';
import { connect, open, phase, start, zigzag } from './jobFlow.ts';
import { ownTools } from './ownTools.ts';

test('a buffered cut keeps its tool through draining and ending without replaying T1', async ({ page }) => {
  await ownTools(page);
  const worker = await connect(page);
  await page.setViewportSize({ width: 1280, height: 700 });
  await open(page, 'G21 G90\nT1 M6\n(Pocket)\nG1 X5 F60\nT2 M6\nG1 X0 F60\nM30\n');
  await start(page);
  const panel = page.locator('.job-work-panel');
  const facts = panel.locator('.run-data .job-facts');
  const wait = (p: string) => expect.poll(() => phase(worker), { intervals: [50], timeout: 18000 }).toBe(p);
  await wait('draining');
  await expect(panel.locator('[data-job=phase]')).toHaveText('Job running');
  await expect.soft(facts).toContainText('T1', { timeout: 1500 });
  await expect.soft(facts).toContainText('Tool change to T2', { timeout: 600 });
  await wait('toolChange');
  await panel.locator('[data-action=tool-resume]').click();
  const restart = page.locator('[data-job=confirm-restart]');
  if (await restart.count()) await restart.check();
  await page.locator('[data-safety=C34] [data-action=motion-confirm]').click();
  await wait('ending');
  await expect(facts).toContainText('T2', { timeout: 2000 });
  await expect(facts).not.toContainText('Next');
  await wait('done');
});

test('delivery receipts leave the strip and Job page in place', async ({ page }) => {
  const worker = await connect(page);
  await page.setViewportSize({ width: 1280, height: 700 });
  await open(page, zigzag(48));
  await start(page);
  await expect.poll(() => phase(worker)).toBe('running');
  const strip = page.locator('[data-region=machine-strip]');
  const stop = strip.locator('[data-action=stop-job]');
  const pause = strip.locator('[data-safety=W2]');
  const positions = () => page.evaluate(() => ['.statebar [data-action=stop-job]', '.statebar [data-safety=W2]', '.job-step-bar']
    .map(selector => document.querySelector(selector)!.getBoundingClientRect().top));
  const before = await positions();
  await pause.click();
  await expect.poll(() => phase(worker)).toBe('paused');
  expect.soft(await positions()).toEqual(before);
  await stop.click();
  await expect.poll(() => phase(worker)).toBe('stopped');
  expect.soft(await positions()).toEqual(before);
});

test('the File card holds its height until the sample readout arrives', async ({ page }) => {
  await connect(page);
  await page.setViewportSize({ width: 1280, height: 700 });
  await page.locator('[data-job-step=file]').click();
  const sample = page.locator('[data-sample=mounting-plate]');
  await expect(sample).toBeVisible();
  const card = page.locator('.job-work-panel');
  await page.evaluate(() => document.fonts.ready);
  await card.evaluate((el: HTMLElement) => {
    el.addEventListener('click', () => { el.dataset['beforeHeight'] = String(el.offsetHeight); },
      { capture: true, once: true });
    const observer = new MutationObserver(() => {
      if (el.querySelector('.job-file-block[aria-busy=true]')) {
        el.dataset['busyHeight'] = String(el.offsetHeight);
        observer.disconnect();
      }
    });
    observer.observe(el, { childList: true, attributes: true, subtree: true });
  });
  await sample.click();
  const height = await card.getAttribute('data-before-height');
  expect(Number(height)).toBeGreaterThan(0);
  await expect(card).toHaveAttribute('data-busy-height', height!);
});
