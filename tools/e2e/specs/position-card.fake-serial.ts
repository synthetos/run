import { writeFileSync } from 'node:fs';
import { selectRotaryProfile } from './rotaryProfile.ts';
import { expect, test } from './fixtures.ts';
import { machineWorker, request } from './machineWorker.ts';
import { PORT, session } from './jobFlow.ts';

for (const axes of [3, 4]) test(`Position shows reported coordinates at both levels with ${axes} axes`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  if (axes === 4) await selectRotaryProfile(page);
  const worker = await machineWorker(page);
  await request(worker, { v: 3, kind: 'open', port: PORT });
  await expect.poll(() => session(worker)).toMatchObject({ reports: { phase: 'done' } });
  const card = page.locator('.sec-position');
  const select = card.getByRole('combobox', { name: 'Work coordinate system' });
  await expect(card.locator('[data-position-axis]')).toHaveCount(axes);
  await worker.evaluate(() => {
    const fake = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: { endpoint: { device: { setMachinePosition(p: Record<string, number>): void } } }[] } }).__RUN_FAKE_SERIAL__;
    fake.ports.at(-1)?.endpoint.device.setMachinePosition({ x: -9999.999, y: 115 });
  });
  await expect(card.locator('[data-position=work]').first()).toHaveText('−9999.999');
  for (const level of ['simple', 'advanced']) {
    await page.locator('[data-action=ui-level-' + level + ']').click();
    await expect(card.locator('[data-position=machine]')).toHaveCount(level === 'simple' ? 0 : axes);
    await expect(select).toHaveCount(level === 'simple' ? 0 : 1);
    if (level === 'advanced') {
      await expect(select).toHaveValue('G54');
      await expect(select.locator('option')).toHaveText(['G54','G55','G56','G57','G58','G59']);
      await expect(card.getByText('Machine, mm')).toBeVisible();
    }
    for (const theme of ['light', 'dark']) {
      if ((await page.locator('html').getAttribute('data-theme') ?? 'light') !== theme) await page.locator('[data-theme-toggle]').click();
      await expect.poll(() => card.locator('[data-position-axis=x] [data-position]').evaluateAll(cells => cells.every(c => c.scrollWidth <= c.clientWidth))).toBe(true);
      const widths = await card.locator('[data-position-axis=x] [data-position]').evaluateAll(cells => cells.map(c => {
        const range = document.createRange();
        range.selectNodeContents(c);
        return [range.getBoundingClientRect().width, c.clientWidth];
      }));
      writeFileSync(testInfo.outputPath(level + '-' + theme + '.json'), JSON.stringify(widths));
      await page.screenshot({path:testInfo.outputPath(`${axes}-${level}-${theme}.png`)});
    }
  }
  // The DOM change must be rolled back synchronously, even before the worker can reply.
  expect(await select.evaluate((node: HTMLSelectElement) => {
    node.value = 'G55';
    node.dispatchEvent(new Event('change', { bubbles: true }));
    return node.value;
  })).toBe('G54');
  await expect(select).toHaveValue('G55');
  await page.locator('[data-action=ui-level-simple]').click();
  await expect(card.locator('[data-position=wcs]')).toHaveText('G55');
});
