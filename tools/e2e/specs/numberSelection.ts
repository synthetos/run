import type { Page } from '@playwright/test';
import { expect } from './fixtures.ts';

async function selectNumber(page: Page, selector: string, [value, replacement]: readonly [string, string], report?: () => Promise<void>) {
  const input = page.locator(selector);
  await expect(input).toHaveValue(value);

  const selected = () => input.evaluate((el: HTMLInputElement) => el.value.slice(el.selectionStart!, el.selectionEnd!));
  await page.dblclick(selector);
  await report?.();
  expect.soft(await selected(), 'double click ' + selector).toBe(value);
  await page.click(selector, { clickCount: 3 });
  expect.soft(await selected(), 'triple click ' + selector).toBe(value);
  const box = (await input.boundingBox())!;
  await page.mouse.move(box.x + box.width - 3, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 2, box.y + box.height / 2, { steps: 10 });
  await page.mouse.up();
  expect.soft(await selected(), 'drag ' + selector).toBe(value);
  await page.dblclick(selector);
  await page.keyboard.type(replacement);
  await input.press('Tab');
  await expect(input).toHaveValue(replacement);
}

export async function numberSelection(page: Page, report?: () => Promise<void>) {
  await page.locator('[data-job-step=stock]').click();
  const stock = '[data-job-panel=stock] [data-well=depth] input';
  await selectNumber(page, stock, [await page.locator(stock).inputValue(), '20'], report);
  await page.locator('[data-region=rail] [data-view=library]').click();
  await page.locator('#library-tab-tools').click();
  await page.locator('[data-action=add-tool]').click();
  await selectNumber(page, '[data-tool-field=diameter]', ['3.175', '2'], report);
  await page.locator('[data-action=save-tool]').click();
  await expect(page.locator('tr[data-tool-row="1"]')).toContainText('2 mm end mill');
}
