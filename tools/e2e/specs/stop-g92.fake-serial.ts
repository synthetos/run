/**
 * A file that sets a temporary offset (G92) is stopped, in the built app (fake-serial TEST build): the "G92 on" of the
 * cut goes with the stop, no note or advice comes in its place, and the next Start is asked in the saved zero alone.
 */
import { expect, test } from './fixtures.ts';
import { connect, open, phase, start, startQuestion, zigzag } from './jobFlow.ts';
import { request } from './machineWorker.ts';

for (const level of ['simple', 'advanced'] as const) {
  test(`${level}: after Stop job no temporary offset is left, and Run again starts in the saved zero`, async ({ page }) => {
    const worker = await connect(page);
    await page.locator(`[data-action="ui-level-${level}"]`).click();
    await open(page, zigzag(120, [], ['G92 X2 Y3 Z1']));
    await start(page);
    const on = page.locator('[data-position="g92"]');
    await expect(on).toHaveText('G92 on', { timeout: 15_000 });

    expect(await request(worker, { v: 3, kind: 'intent', intent: 'stopJob' })).toMatchObject({ ok: true });
    await expect.poll(() => phase(worker), { timeout: 15_000 }).toBe('stopped');
    const again = page.locator('[data-action="run-again"]');
    await expect(again).toBeVisible();
    await expect(on).toHaveCount(0);
    await expect(page.locator('[data-position="status"]').first()).toContainText('G54');
    await expect(page.locator('[data-position="note"]')).toHaveCount(0);

    await again.click();
    const { words, cancel } = startQuestion(page);
    // The stopped file is checked again with the offsets just read. That takes back a tick and a question from before it.
    await expect(async () => {
      await page.locator('[data-job="confirm-start-box"]').check({ timeout: 1000 });
      await page.locator('[data-action="start-job"]').click({ timeout: 1000 });
      await expect(words).toContainText('G54', { timeout: 1000 });
      await expect(words).not.toContainText('G92', { timeout: 1000 });
      await cancel.click({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });
  });
}
