/**
 * The paused Run card's "About Pause and Resume" help sits on the Resume row it explains, never alone on a line of
 * its own (owner: no lone "?"; walkthrough of PR 223, picture 20), in the built app (fake-serial TEST build) on a
 * 450.06 board, at 1280 x 800 and 1280 x 700. With RUN_SCREENSHOTS_DIR set, the page is captured at both sizes.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { request } from './machineWorker.ts';
import { connect, open, phase, session, start, zigzag } from './jobFlow.ts';

const SHOTS = process.env['RUN_SCREENSHOTS_DIR'];
const BOARD = { build: { fb: 450.06, fv: 0.97, hv: 8, layout: 10003 }, eeprom: { __layout: 10003 } };

/** The help's box against the Resume row's: the "?" keeps its own small size and sits inside the row. */
async function helpPlace(page: Page): Promise<{ inRow: boolean; width: number; height: number }> {
  return page.locator('[data-job="status"]').evaluate((card) => {
    const row = card.querySelector('[data-job="resume-row"]')!.getBoundingClientRect();
    const help = card.querySelector('[aria-label="About Pause and Resume"]')!.getBoundingClientRect();
    return { inRow: help.top >= row.top && help.bottom <= row.bottom && help.left >= row.left && help.right <= row.right, width: help.width, height: help.height };
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the paused card keeps its Pause and Resume help on the Resume row (${colorScheme})`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme });
    const worker = await connect(page, BOARD);
    await open(page, zigzag(60, [], ['M3 S12000']).replace('M30', 'M5\nM30'));
    await start(page);
    await expect.poll(async () => (await session(worker)).job?.acked ?? 0, { timeout: 20_000 }).toBeGreaterThan(5);
    await page.locator('[data-action="ui-level-simple"]').click();
    expect(await request(worker, { v: 3, kind: 'intent', intent: 'feedhold' })).toMatchObject({ ok: true });
    await expect.poll(() => phase(worker), { timeout: 10_000 }).toBe('paused');
    await expect(page.locator('[data-job="status"] [data-job="resume-row"]')).toContainText('Paused · spindle still on');
    const places = [];
    for (const height of [800, 700]) {
      await page.setViewportSize({ width: 1280, height });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
      if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/${colorScheme}-paused-${String(height)}.png` });
      places.push({ at: height, ...(await helpPlace(page)) });
    }
    expect(places).toEqual([800, 700].map(at => ({ at, inRow: true, width: 24, height: 24 })));
    expect(await request(worker, { v: 3, kind: 'intent', intent: 'stopJob' })).toMatchObject({ ok: true });
    await expect.poll(() => phase(worker), { timeout: 10_000 }).toBe('stopped');
  });
}
