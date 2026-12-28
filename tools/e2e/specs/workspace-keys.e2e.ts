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

test('the workspace leaves navigation keys with the focused command field', async ({ page }) => {
  const field = page.locator('#terminal-input');
  await field.fill('M8');
  for (const key of ['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown']) {
    await field.press(key);
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(key === 'ArrowUp' ? 'M9' : 'M8');
  }
});
