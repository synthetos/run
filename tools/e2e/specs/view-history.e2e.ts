import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';

test('Analyze from Check returns to the open file, Forward and reload restore Analyze', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.locator('[data-region="job"] [data-preview="file"]').setInputFiles({ name: 'keep.nc', mimeType: 'text/plain', buffer: Buffer.from('G21 G90\nG1 X2 F60\nM30') });
  await page.locator('[data-job-step="check"]').click();
  await expect(page.locator('[data-preview="summary"]')).toBeVisible();
  await page.locator('[data-action="advisor-open"]:visible').click();
  await expect(page).toHaveURL(/#analyze$/);
  await page.goBack();
  await expect(page.locator('[data-preview="file-name"]')).toHaveText('keep.nc');
  await expect(page.locator('[data-preview="summary"]')).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[data-screen=job]'))).toBe(true);
  await page.goForward();
  await page.reload();
  await ready(page);
  await expect(page.locator('[data-screen="analyze"]')).toBeVisible();
  await page.locator('[data-region="rail"] [data-view="board"]').click();
  await page.goBack();
  await expect(page.locator('[data-screen="analyze"]')).toBeVisible();
});

test('Back preserves a modal and cannot enter a disabled view', async ({ page }) => {
  await page.goto('/#board');
  await ready(page);
  await page.locator('[data-region="rail"] [data-view="analyze"]').click();
  await page.evaluate(() => {
    const dialog = document.createElement('dialog');
    dialog.id = 'test-question';
    dialog.append(document.createElement('input'));
    document.body.append(dialog);
    dialog.showModal();
  });
  await page.goBack();
  await expect(page).toHaveURL(/#analyze$/);
  await expect(page.locator('#test-question input')).toBeFocused();
  await page.evaluate(() => document.getElementById('test-question')?.remove());
  const board = page.locator('[data-region="rail"] [data-view="board"]');
  await board.evaluate(el => el.setAttribute('disabled', ''));
  await page.goBack();
  await expect(page).toHaveURL(/#analyze$/);
  await expect(page.locator('[data-screen="analyze"]')).toBeVisible();
  await board.evaluate(el => el.removeAttribute('disabled'));
  await page.goBack();
  await expect(page.locator('[data-screen="board"]')).toBeVisible();
});

for (const entry of ['/', '/#job']) test('Back and Forward walk the Job steps after landing on ' + entry, async ({ page }) => {
  await page.goto(entry);
  await ready(page);
  const at = (step: string) => expect(page.locator('[data-job-step="' + step + '"]')).toHaveAttribute('aria-current', 'step');
  const step = (name: string) => page.locator('[data-job-step="' + name + '"]').click();
  await at('file');
  await page.locator('[data-sample="test-square"]').click();
  await expect(page.locator('[data-action=job-step-next]')).toBeEnabled();
  await page.locator('[data-action=job-step-next]').click();
  await step('zero');
  await step('zero');
  await step('check');
  await page.locator('[data-action="advisor-open"]:visible').click();
  await expect(page).toHaveURL(/#analyze$/);
  await page.goBack();
  await at('check');
  await page.goBack();
  await at('zero');
  await page.goBack();
  await at('stock');
  await page.goBack();
  await at('file');
  await expect(page.locator('[data-preview=file-name]')).toHaveText('test-square.nc');
  await page.goForward();
  await at('stock');
  await page.reload();
  await ready(page);
  await at('stock');
  await page.goForward();
  await at('zero');
  await step('run');
  await page.goBack();
  await at('zero');
});

test('Back between steps leaves a question open on its original step', async ({ page }) => {
  await page.goto('/#job');
  await ready(page);
  await page.locator('[data-job-step="stock"]').click();
  await page.evaluate(() => {
    const dialog = document.createElement('dialog');
    dialog.id = 'step-question';
    document.body.appendChild(dialog);
    dialog.showModal();
  });
  await page.goBack();
  await expect.poll(() => page.evaluate(() => history.state?.step)).toBe('stock');
  await expect(page.locator('#step-question')).toBeVisible();
  await expect(page.locator('[data-job-step="stock"]')).toHaveAttribute('aria-current', 'step');
});

/** Presses a step at the top, puts the focus on the next step's button at once, and says where it is when all is over. */
function focusAfterStep(page: Page, step: string, next: string): Promise<string | null> {
  return page.evaluate(async ([to, other]) => {
    const button = (id: string | undefined) => document.querySelector<HTMLElement>(`[data-job-step="${String(id)}"]`)!;
    button(to).click();
    await Promise.resolve();
    button(other).focus();
    await new Promise((done) => setTimeout(done, 300));
    return document.activeElement!.getAttribute('data-job-step');
  }, [step, next]);
}

test('a step pressed at the top never takes the keyboard from where the person goes next', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.locator('[data-job-step="run"]').click();
  await page.locator('[data-job-step="zero"]').click();
  // Back to the step just left: Run steps the browser back for it, and that answers a moment later.
  expect(await focusAfterStep(page, 'run', 'check')).toBe('check');
  await expect(page.locator('[data-job-step="run"]')).toHaveAttribute('aria-current', 'step');
  // A step that is not the one before.
  expect(await focusAfterStep(page, 'stock', 'check')).toBe('check');
  // The browser's own Back changes the step under the person, so there the panel takes the focus.
  await page.goBack();
  await expect(page.locator('[data-job-step="run"]')).toHaveAttribute('aria-current', 'step');
  await expect(page.locator('.job-panel-scroll')).toBeFocused();
});

test('after panel Back, browser Back continues to the earlier step', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.locator('[data-sample="mounting-plate"]').click();
  const next = page.locator('[data-action=job-step-next]');
  await next.click();
  await next.click();
  await expect(page.locator('[data-job-step=zero]')).toHaveAttribute('aria-current', 'step');
  await page.locator('[data-action=job-step-back]:visible').click();
  await expect.poll(() => page.evaluate(() => history.state?.step)).toBe('stock');
  await page.goBack();
  await expect(page.locator('[data-job-step=file]')).toHaveAttribute('aria-current', 'step');
  await page.goForward();
  await expect(page.locator('[data-job-step=stock]')).toHaveAttribute('aria-current', 'step');
});

for (const step of ['check', 'run']) test('Check feeds returns to ' + step + ' without a history loop', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.locator('[data-sample="mounting-plate"]').click();
  await page.locator('[data-job-step=stock]').click();
  const origin = page.locator('[data-job-step=' + step + ']');
  await origin.click();
  const link = page.locator(step === 'check' ? '[data-action=advisor-open]:visible' : '[data-action=ready-analyze]:visible');
  await expect(link).toHaveText('Check feeds');
  await link.click();
  await expect(page).toHaveURL(/#analyze$/);
  await page.goBack();
  await expect(origin).toHaveAttribute('aria-current', 'step');
  await page.goForward();
  await page.locator('[data-action=analyze-back]:visible').click();
  await expect(origin).toHaveAttribute('aria-current', 'step');
  await page.goBack();
  await expect(page.locator('[data-job-step=stock]')).toHaveAttribute('aria-current', 'step');
  await expect(page.locator('[data-screen=job]')).toBeVisible();
});
