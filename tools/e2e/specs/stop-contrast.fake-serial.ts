import type { Locator } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect } from './boardSetup.ts';

function luminance(rgb: string): number {
  const srgb = /^color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(rgb);
  const channels = srgb ?? /^rgb\((\d+), (\d+), (\d+)\)$/.exec(rgb);
  if (!channels) throw new Error(`Expected opaque RGB, got ${rgb}`);
  const linear = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  return [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => sum + weight * linear(Number(channels[i + 1]) / (srgb ? 1 : 255)), 0);
}

async function readable(button: Locator, state: string): Promise<void> {
  const colours = await button.evaluate((el, pseudo) => {
    const style = getComputedStyle(el);
    return { matches: el.matches(pseudo), text: getComputedStyle(el.querySelector('span:last-child')!).color, background: style.backgroundColor };
  }, state);
  const detail = `${state} ${JSON.stringify(colours)}`;
  expect(colours.matches, detail).toBe(true);
  const a = luminance(colours.text);
  const b = luminance(colours.background);
  expect.soft((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), detail).toBeGreaterThanOrEqual(4.5);
}

async function legibleText(element: Locator): Promise<void> {
  const colours = await element.evaluate(el => {
    let background = getComputedStyle(el).backgroundColor;
    for (let p = el.parentElement; p && background === 'rgba(0, 0, 0, 0)'; p = p.parentElement) {
      background = getComputedStyle(p).backgroundColor;
    }
    return { text: getComputedStyle(el).color, background };
  });
  const a = luminance(colours.text);
  const b = luminance(colours.background);
  expect.soft((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), JSON.stringify(colours)).toBeGreaterThanOrEqual(4.5);
}

for (const theme of ['light', 'dark'] as const) {
  test(`enabled jog arrows and the received line time are readable in ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await connect(page);
    await page.locator('[data-region="rail"] [data-view="job"]').click();
    await page.locator('[data-tab="terminal"]').click();
    await page.locator('#terminal-input').fill('$xvm');
    await page.locator('#terminal-input').press('Enter');
    const time = page.locator('.console .rx time').last();
    await expect(time).toBeVisible();
    const arrows = page.locator('.jog .j.diag:enabled');
    await expect(arrows).toHaveCount(4);
    for (const arrow of await arrows.all()) await legibleText(arrow);
    await legibleText(time);
  });

  for (const label of ['Pause', 'Stop job']) {
    test(`${label} stays readable on focus, hover and press in ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await connect(page);
      await page.locator('[data-board-tab=backups]').click();
      await expect(page.locator('[data-action=backup]')).toBeEnabled();
      const button = page.locator('[data-region="stop-controls"]').getByRole('button', { name: label, exact: true });
      await button.focus();
      await readable(button, ':focus');
      await button.evaluate(el => (el as HTMLElement).blur());
      await button.hover();
      await readable(button, ':hover');
      await page.mouse.down();
      try {
        await readable(button, ':active');
      } finally {
        await page.mouse.up();
      }
    });
  }
}
