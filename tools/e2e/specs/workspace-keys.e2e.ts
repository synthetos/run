import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';

// The production shell denies serial. The connected controls and writes are
// exercised in motion.fake-serial.ts and terminal.fake-serial.ts.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('run.term.history.default', JSON.stringify(['M9'])));
  await page.goto('/');
  await ready(page);
  await page.locator('[data-tab="terminal"]').click();
});

test('a form submission takes the displayed history match just like Enter', async ({ page }) => {
  const field = page.locator('#terminal-input');
  await field.fill('M8');
  await field.press('Control+r');
  await field.fill('9');
  await expect(page.locator('[data-terminal="search-hit"]')).toHaveText('M9');
  // Send is disabled offline. Exercise its form without enabling machine controls.
  await field.evaluate(input => (input as HTMLInputElement).form?.requestSubmit());
  await expect(field).toHaveValue('M9');
  await expect(page.locator('[data-terminal="search-hit"]')).toHaveCount(0);
});

test('the workspace leaves navigation keys with the focused command field', async ({ page }) => {
  const field = page.locator('#terminal-input');
  await field.fill('M8');
  for (const key of ['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown']) {
    await field.press(key);
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(key === 'ArrowUp' ? 'M9' : 'M8');
  }
});
