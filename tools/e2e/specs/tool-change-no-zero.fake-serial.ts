/**
 * A tool change after which the file cuts in two coordinate systems (TW-3), in the built app (fake-serial TEST build):
 * Z cannot be zeroed there, so the card gives the reason in place of the step, and Advanced has no "Re-zero Z…".
 * With RUN_SCREENSHOTS_DIR set, the card in both levels at 1280 px and at 390 px.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, open, phase, start } from './jobFlow.ts';

const SHOTS = process.env['RUN_SCREENSHOTS_DIR'];
const REASON = "The file uses G54 and G55 after this tool change, so Z can't be zeroed here.";
const CUT = ['G0 Z1', 'G1 Z-1 F300', 'G0 Z1'];

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return;
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test('the card says why Z cannot be zeroed, in Simple and in Advanced, and offers no zero', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  const worker = await connect(page);
  await open(page, ['G21 G90', 'G1 X3 F800', 'T2 M6', 'G54', ...CUT, 'G55', ...CUT, 'M30', ''].join('\n'), 'two-systems.nc');
  await start(page);
  await expect.poll(() => phase(worker), { timeout: 20_000 }).toBe('toolChange');
  const card = page.locator('[data-job="tool-change"]');
  for (const level of ['simple', 'advanced'] as const) {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator(`[data-action="ui-level-${level}"]`).click();
    await expect(card.locator('.tool-steps')).toContainText(REASON);
    await expect(card.locator('.tool-steps')).not.toContainText('Zero Z');
    await expect(card.locator('[data-action="tool-zero-z"]')).toHaveCount(0);
    await shot(page, `card-${level}-1280`);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(card.locator('.tool-steps')).toContainText(REASON);
    // The long reason wraps inside the card.
    expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await card.locator('.tool-steps').scrollIntoViewIfNeeded();
    await shot(page, `card-${level}-390`);
  }
});
