import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, phase, start, zigzag } from './jobFlow.ts';

function drop(page: Page, name: string, text: string) {
  return page.evaluate(({ name, text }) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([text], name, { type: 'text/plain' }));
    return ['dragover', 'drop'].map(type => !document.body.dispatchEvent(new DragEvent(type, {
      bubbles: true, cancelable: true, dataTransfer: transfer,
    })));
  }, { name, text });
}

test('file drops cannot navigate away and only an available Job picker can replace the file', async ({ page }) => {
  const worker = await connect(page);
  const file = page.locator('[data-preview="file-name"]');
  const rail = page.locator('[data-region="rail"]');
  await rail.locator('[data-view="analyze"]').click();
  expect(await drop(page, 'ignored.nc', 'G0X1')).toEqual([true, true]);
  await rail.locator('[data-view="job"]').click();
  await expect(file).toHaveText('none');
  await expect(page.locator('[data-job-panel="file"] input[type=file]')).toBeEnabled();
  expect(await drop(page, 'dropped.nc', zigzag(80))).toEqual([true, true]);
  await expect(file).toHaveText('dropped.nc');
  await expect.poll(() => phase(worker)).toBe('ready');
  await page.locator('[data-job-step="run"]').click();
  await start(page);
  await expect.poll(() => phase(worker)).toBe('running');
  expect(await drop(page, 'another.nc', 'G0X1')).toEqual([true, true]);
  await expect(file).toHaveText('dropped.nc');
  expect(await phase(worker)).toBe('running');
  await page.locator('[data-region="stop-controls"] [data-action="stop-job"]').click();
  await expect.poll(() => phase(worker)).toBe('stopped');
});
