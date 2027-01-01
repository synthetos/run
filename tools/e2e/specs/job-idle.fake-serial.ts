import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, open, phase, start, zigzag } from './jobFlow.ts';

const sizes = [[1280, 800], [1280, 700], [760, 1024]] as const;

async function ready(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const list = page.locator('.dock .preview-list');
  const lines = await list.evaluate(el =>
    Math.floor(el.clientHeight / el.querySelector('.preview-row')!.getBoundingClientRect().height));
  const rows = await page.locator('.ready-attention .ready-item').count();
  const minimum = rows ? 9 : 14;
  expect.soft(lines, width + 'x' + height).toBeGreaterThanOrEqual(height === 800 ? minimum : 4);
  for (const tick of await page.locator('.ready-footer .ready-tick').all()) {
    expect((await tick.boundingBox())!.height).toBeGreaterThanOrEqual(24);
  }
  const dir = process.env['JOB_ROOM'];
  if (dir) await page.screenshot({ path: dir + '/run-' + width + 'x' + height + '.png' });
  return (await page.locator('[data-action=start-job]').boundingBox())!.x;
}

test('Run gives unused room to G-code and Stop never takes the Start target', async ({ page }) => {
  const worker = await connect(page);
  await open(page, zigzag(100));
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.locator('[data-tab=gcode]').click();
  const targets: number[] = [];
  for (const [width, height] of sizes) targets.push(await ready(page, width, height));
  await page.setViewportSize({ width: 1280, height: 800 });
  await start(page);
  await expect.poll(() => phase(worker)).toBe('running');
  await page.locator('[data-tab=gcode]').click();
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    const stop = (await page.locator('.job-work-panel [data-machine-control=job-stop]').boundingBox())!;
    expect(stop.x + stop.width).toBeLessThanOrEqual(targets.shift()!);
    const hint = page.locator('.dock .gcode-bp-note:not(.warn)').first();
    expect(await hint.evaluate(el => el.clientHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight))
      && el.scrollWidth <= el.clientWidth)).toBe(true);
    const dir = process.env['JOB_ROOM'];
    if (dir) await page.screenshot({ path: dir + '/running-' + width + 'x' + height + '.png' });
  }
});
