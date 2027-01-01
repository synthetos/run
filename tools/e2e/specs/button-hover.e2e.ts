/**
 * Filled buttons keep readable text while hovered, in both themes (WCAG AA, 4.5:1). The workspace's plain button
 * hover once outranked the filled `.button` rule, so Connect showed pale text on a pale field (1.05:1).
 */
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';

import { buttonContrast } from './buttonContrast.ts';

async function contrast(button: Locator) {
  expect(await button.evaluate(el => el.matches(':hover')), 'the pointer is over the button').toBe(true);
  return buttonContrast(button);
}

/**
 * The theme both ways a person gets it (system setting and the toggle). Reduced motion turns the colour transitions
 * off (workspace.css), so a hover is read at its final colours.
 */
async function open(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await page.goto('/');
  await ready(page);
  await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
}

/** Each filled look the workspace gives a button, inside the workspace's own <main>. */
const FILLED = ['button', 'primary', 'danger', 'small primary', 'small danger'];

for (const theme of ['light', 'dark'] as const) {
  test(`Connect keeps readable text on hover in ${theme}`, async ({ page }) => {
    await open(page, theme);
    const connect = page.locator('[data-region="strip-connection"] [data-action="connect"]');
    await expect(connect).toBeEnabled();
    await connect.hover();
    const { ratio, detail } = await contrast(connect);
    expect(ratio, detail).toBeGreaterThanOrEqual(4.5);
  });

  test(`every filled button keeps readable text on hover in ${theme}`, async ({ page }) => {
    await open(page, theme);
    await page.locator('main').evaluate((main, classes) => {
      const box = document.createElement('div');
      box.setAttribute('data-hover-sample', '');
      // Style properties, not a style attribute: the page's CSP refuses inline styles.
      Object.assign(box.style, { position: 'fixed', left: '8px', bottom: '8px', zIndex: '2147483647', display: 'flex', gap: '8px' });
      for (const name of classes) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = name;
        button.textContent = name;
        box.append(button);
      }
      main.append(box);
    }, FILLED);
    for (const name of FILLED) {
      const button = page.locator('[data-hover-sample] button').getByText(name, { exact: true });
      await button.hover();
      const { ratio, detail } = await contrast(button);
      expect.soft(ratio, `${name}: ${detail}`).toBeGreaterThanOrEqual(4.5);
    }
  });
}

for (const theme of ['light','dark'] as const) {
  test('a selected workspace segment stays readable on hover in '+theme, async ({page})=>{
    await open(page,theme);
    const selected = page.locator('.seg button.selected:visible').first();
    await selected.hover();
    const {ratio,detail} = await contrast(selected);
    expect(ratio,detail).toBeGreaterThanOrEqual(4.5);
  });
}
