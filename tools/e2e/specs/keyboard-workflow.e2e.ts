import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';

// Never focus an element programmatically. A visible control might be unreachable.
async function tabTo(page: Page, selector: string, reverse = false): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (await page.evaluate(css => document.activeElement?.matches(css), selector)) return;
    await page.keyboard.press(reverse ? 'Shift+Tab' : 'Tab');
  }
  throw new Error('Could not tab to ' + selector);
}

test('keyboard only from a new library to project, placement, Check and Analyze', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route('**/api/session', route => route.fulfill({ json: { account: null, signIn: false } }));
  await page.goto('/');
  await ready(page);
  const press = (key: string) => page.keyboard.press(key);
  const enter = async (selector: string, reverse = false) => {
    await tabTo(page, selector, reverse);
    await press('Enter');
  };
  await enter('button[data-view="library"]');
  await expect(page.locator('#library-tab-tools')).toBeVisible();
  await enter('#library-tab-tools');
  await enter('[data-action="add-tool"]');
  await press('Escape');
  await expect(page.locator('[data-action="add-tool"]')).toBeFocused();
  await press('Enter');
  await expect(page.locator('[data-action="save-tool"]')).toBeVisible();
  await enter('[data-action="save-tool"]');
  await expect(page.locator('[data-action="add-tool"]')).toBeFocused();
  await expect(page.locator('[data-tool-row="1"]')).toBeVisible();
  await enter('#library-tab-materials', true);
  await enter('[data-action="new-material"]');
  const name = page.locator('#mform-pane-basics input').first();
  await expect(name).toBeFocused();
  await press('Escape');
  await expect(page.locator('[data-action="new-material"]')).toBeFocused();
  await press('Enter');
  await expect(name).toBeFocused();
  await page.keyboard.type('Maple');
  await tabTo(page, '[data-action="save-material"]');
  await press('Tab');
  await expect(page.locator('[data-action="close-material"]')).toBeFocused();
  await press('Shift+Tab');
  await expect(page.locator('[data-action="save-material"]')).toBeFocused();
  await press('Enter');
  await expect(page.locator('[data-action="new-material"]')).toBeFocused();
  await expect(page.locator('#library-pane-materials')).toContainText('Maple');
  await enter('#library-tab-machines', true);
  await enter('#mach-tab-catalogue');
  await expect(page.locator('[data-action="copy-machine"]').first()).toBeVisible();
  await enter('[data-action="copy-machine"]');
  await expect(page.locator('#mach-tab-mine')).toBeFocused();

  await enter('button[data-view="projects"]', true);
  await expect(page.locator('[data-action="project-new"]')).toBeEnabled();
  await enter('[data-action="project-new"]');
  await expect(page.locator('[data-project-tab=overview]')).toBeVisible();
  await tabTo(page, '[data-project-tab=overview]');
  await press('ArrowRight');
  await expect(page.locator('[data-project-tab=files]')).toBeFocused();
  const picker = '[data-project=choose-files]';
  await expect(page.locator(picker)).toBeVisible();
  const chooser = page.waitForEvent('filechooser', { timeout: 5000 });
  await tabTo(page, picker);
  await press('Space');
  await (await chooser).setFiles({ name: 'plate.nc', mimeType: 'text/plain',
    buffer: Buffer.from('G21 G90 G17\nG0 Z5\nG0 X10 Y10\nG1 X20 Y10 F200\nG1 X20 Y20\nM30\n') });
  await expect(page.locator('[data-project="upload-result"]')).toContainText('plate.nc');
  await expect(page.locator(picker)).toBeFocused();
  await enter('[data-action="project-open-in-run"]');
  const panel = page.locator('.job-panel-scroll');
  await expect(panel).toBeFocused();
  await expect(panel).toContainText('plate.nc');
  await expect(page.locator('[data-action="job-step-next"]')).toBeEnabled();
  await enter('[data-action="job-step-next"]');
  await expect(panel).toHaveAttribute('aria-label', 'Stock');
  await enter('[data-action="job-step-next"]');
  await expect(panel).toHaveAttribute('aria-label', 'Zero');
  await enter('[data-job-panel="zero"] .job-more > button');
  await expect(page.locator('[data-setup="place-offset"] input').first()).toBeVisible();
  await tabTo(page, '[data-setup="place-offset"] input');
  await press('ArrowUp');
  await press('Tab');
  await press('ArrowUp');
  await press('Tab');
  await expect(panel.locator('.zero-map .edge').first()).toHaveText('10.5');
  await expect(panel.locator('.zero-map .edge').last()).toHaveText('10.5');
  await enter('[data-action="job-step-next"]');
  await expect(panel).toHaveAttribute('aria-label', 'Check');
  await expect(panel).toBeFocused();
  await enter('[data-action="advisor-open"]');
  await expect(page.locator('.analyze-scroll')).toBeFocused();
  await expect(page.locator('[data-screen="analyze"]')).toContainText('plate.nc');
});
