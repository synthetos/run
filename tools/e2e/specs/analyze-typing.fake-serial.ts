/** Connecting reads the open file again for that board. The card, the keyboard and what is typed stay as they are. */
import { expect, test } from './fixtures.ts';
import { PORT, session } from './jobFlow.ts';
import { machineWorker, request } from './machineWorker.ts';

test('a board that connects and leaves never takes what is being typed in Analyze', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const worker = await machineWorker(page);
  await page.locator('[data-region=job] [data-preview=file]').setInputFiles({
    name: 'outline.nc', mimeType: 'text/plain', buffer: Buffer.from('G21 G90 G17\n(1 Outline)\nT1 M6\nS12000 M3\nG0 X0 Y0 Z5\nG1 Z-1 F200\nG1 X30 F600\nG1 Y40\nG0 Z5\nM5\nM30\n'),
  });
  await page.locator('[data-region=rail] [data-view=analyze]').click();
  await page.locator('.analyze-index').getByRole('button', { name: /Outline/ }).click();
  const field = (key: string) => page.locator(`[data-advisor-field="${key}"]`);
  await field('ap').click();
  const opened = request(worker, { v: 3, kind: 'open', port: PORT });
  await page.keyboard.type('1.25', { delay: 150 });
  await page.keyboard.press('Tab');
  await page.keyboard.type('2.', { delay: 150 });
  expect(await opened).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).reports.phase, { timeout: 10_000 }).toBe('done');
  await expect(field('ae')).toBeFocused();
  await page.keyboard.type('5');
  await expect(field('ap')).toHaveValue('1.25');
  await expect(field('ae')).toHaveValue('2.5');
  expect(await request(worker, { v: 3, kind: 'close' })).toMatchObject({ ok: true });
  await page.waitForTimeout(1000);
  await expect(field('ap')).toHaveValue('1.25');
  await expect(field('ae')).toHaveValue('2.5');
  await expect(field('ae')).toBeFocused();
});
