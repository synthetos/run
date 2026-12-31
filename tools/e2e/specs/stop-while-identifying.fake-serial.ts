/**
 * Pause and then Stop job while the board is still identified (bench 201, 2026-12-31), in the built app (fake-serial
 * TEST build): `!` goes out at once and the rest of the stop follows once the board is read (SAFETY §4.4). The strip
 * then says what the stop became, not what the Pause before it had come to.
 */
import { expect, test } from './fixtures.ts';
import { PORT, session } from './jobFlow.ts';
import { machineWorker, request } from './machineWorker.ts';

const IDENTIFYING = 'Identifying the board';

/**
 * In the page itself, because the whole identification takes a few tenths of a second: Pause as soon as the strip says
 * that the board is identified, then Stop job. Returns the strip's title at each press.
 */
async function pauseThenStop(identifying: string): Promise<string[]> {
  const seen: string[] = [];
  while (seen.length < 2) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    const title = document.querySelector('[data-region="machine-strip"] [data-strip="state"]')?.textContent ?? '';
    const button = document.querySelector<HTMLButtonElement>(seen.length === 0 ? '.stop-button.pause:enabled' : '[data-action="stop-job"]:enabled');
    if (button === null || (seen.length === 0 && title !== identifying)) continue;
    seen.push(title);
    button.click();
  }
  return seen;
}

test('Pause, then Stop job, during the identification: the strip ends with "Stopped", not "nothing changed"', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const worker = await machineWorker(page);
  const pressed = page.evaluate(pauseThenStop, IDENTIFYING);
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  expect(await pressed).toEqual([IDENTIFYING, IDENTIFYING]);
  await expect.poll(async () => (await session(worker)).base, { timeout: 10_000 }).toBe('IDLE_UNHOMED');
  const strip = page.locator('[data-region="machine-strip"]');
  // Well inside the five seconds the Pause's own line would have stayed.
  await expect(strip).toContainText('Stopped: queue cleared, spindle and coolant off', { timeout: 2000 });
  await expect(strip).not.toContainText('nothing changed');
  await expect(page.locator('body')).not.toContainText('Stop job went out as Pause');
});

for (const width of [1280, 390]) test('Escape during an idle Stop job keeps the strip steady at ' + width, async ({ page }) => {
  const worker = await machineWorker(page);
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).base).toBe('IDLE_UNHOMED');
  await page.setViewportSize({ width, height: 800 });
  await page.evaluate(() => document.fonts.ready);
  const strip = page.locator('[data-region="machine-strip"]');
  const positions = () => strip.evaluate(el => Array.from(el.querySelectorAll('.stop-group button'), b => {
    const { x, y } = b.getBoundingClientRect();
    return [x, y];
  }));
  await strip.locator('[data-action="stop-job"]').click();
  await expect(strip).toContainText('Stopping');
  const before = await positions();
  await page.keyboard.press('Escape');
  expect(await positions()).toEqual(before);
  await expect(strip).toContainText('Stopped: queue cleared, spindle and coolant off');
  expect(await positions()).toEqual(before);
  await expect(page.locator('body')).not.toContainText('nothing changed', { timeout: 500 });
});
