import { writeFile } from "node:fs/promises";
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

import { watchGaps, pageGap } from './pageGap.ts';

test('measure visible pulse gaps with the preview and view switches', async ({ page }, info) => {
  test.skip(!process.env['RUN_MEASURE_PULSE'], 'development diagnostic');
  const worker = await connect(page);
  const moves = Number(process.env['RUN_MEASURE_PULSE']);
  const base = 'G21 G90\nG0 X0 Y0\n' + 'G1 X5 F800\nG1 X0 F800\n'.repeat(moves / 2) + 'M30\n';
  const fill = process.env['RUN_MEASURE_MAX'] ? 50 * 1024 * 1024 - base.length : 0;
  const perMove = Math.floor(fill / moves);
  const comment = perMove ? '(' + 'a'.repeat(perMove - 2) + ')' : '';
  const program = base.replaceAll('F800', 'F800' + comment) + ' '.repeat(fill % moves);
  await worker.evaluate(watchGaps);
  const file = info.outputPath('measurement.nc');
  await writeFile(file, program);
  await page.locator('[data-job-step="run"]').click();
  await page.locator('[data-region="job"] [data-preview="file"]').setInputFiles(file);
  await expect(page.locator('[data-ready-item="file"]')).toHaveAttribute('data-mark', 'done', { timeout: 15_000 });
  await expect(page.locator('[data-preview="drawing"]').first()).toBeVisible();
  console.log('load', program.length, await worker.evaluate(pageGap));
  await worker.evaluate(watchGaps);
  await start(page);
  await expect.poll(() => phase(worker)).toBe('running');
  await expect.poll(async () => (await worker.evaluate(pageGap)).samples).toBeGreaterThan(2);
  console.log('start', await worker.evaluate(pageGap));
  for (const view of ['board', 'job', 'board', 'job']) {
    await page.locator(`[data-region="rail"] [data-view="${view}"]`).click();
  }
  await expect.poll(async () => (await worker.evaluate(pageGap)).samples).toBeGreaterThan(8);
  console.log('through switches', await worker.evaluate(pageGap));
  expect((await session(worker)).fault).toBeNull();
});
