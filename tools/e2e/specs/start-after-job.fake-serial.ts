/** Start pressed as soon as its button is on after a job, while the board's other offsets are still being read. */
import { expect, test } from './fixtures.ts';
import { connect, open, phase, start, zigzag } from './jobFlow.ts';

test('the same file starts again at the first moment Start is on', async ({ page }) => {
  const worker = await connect(page);
  await open(page, zigzag(12));
  for (let run = 0; run < 3; run += 1) {
    await start(page);
    await expect.poll(() => phase(worker)).toMatch(/^(running|ending)$/);
    await expect(page.locator('[data-action="refused-ok"]')).toHaveCount(0);
    await page.locator('[data-action="run-again"]').click({ timeout: 20_000 });
  }
});
