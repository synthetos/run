/**
 * The Safe Z field in the built app: a minus typed key by key stays, and what is not a number saves nothing.
 * The Go to zero confirmation (C25) names the height that is really stored.
 */
import { expect, test } from './fixtures.ts';
import { machineWorker, request } from './machineWorker.ts';
import { PORT, session } from './jobFlow.ts';

test('Safe Z keeps a typed minus, and an unfinished number changes nothing', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const worker = await machineWorker(page);
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await page.locator('[data-action="ui-level-advanced"]').click();
  await expect.poll(async () => (await session(worker)).reports.phase, { timeout: 10_000 }).toBe('done');
  await page.locator('[data-tab="zero"]').click();
  const safe = page.getByLabel('Safe Z height in machine coordinates, mm');
  const card = page.locator('[data-safety=C25]');

  /** Types over the field, presses Go straight from it, and reads the height the card would move to. */
  const expectGo = async (typed: string, shown: string, path: string) => {
    await safe.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await page.keyboard.type(typed, { delay: 60 });
    await expect(safe).toHaveValue(typed);
    await page.locator('.sec-zero').getByRole('button', { name: 'Go to X zero', exact: true }).click();
    await expect(card).toContainText(path);
    await expect(safe).toHaveValue(shown);
    await card.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(card).toHaveCount(0);
  };

  await expectGo('7', '7', 'Z up to machine 7 mm');
  await expectGo('-', '7', 'Z up to machine 7 mm');
  await expectGo('', '7', 'Z up to machine 7 mm');
  await expectGo('-5', '-5', 'Z stays at machine 0 mm');
  await expectGo('-2.5', '-2.5', 'Z stays at machine 0 mm');
});
