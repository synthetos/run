/**
 * The Zero card in a short window, in the built app (fake-serial TEST build): nothing in it scrolls at 1280 x 700, in
 * both levels, also while the file names its system and the card keeps room for "Select G54 first.".
 */
import { expect, test } from './fixtures.ts';
import { connect, open, zigzag } from './jobFlow.ts';

const FILES = [['the board’s system', []], ['a system of its own', ['G54']]] as const;

for (const level of ['simple', 'advanced'] as const) {
  for (const [name, head] of FILES) {
    test(`${level}, a file in ${name}: the Zero card fits at 1280 x 700`, async ({ page }) => {
      await connect(page);
      await page.locator(`[data-action="ui-level-${level}"]`).click();
      await open(page, zigzag(4, [], head), 'part.nc');
      await page.locator('[data-job-step="zero"]').click();
      await expect(page.locator('.zero-panel.names-system')).toHaveCount(head.length);
      for (const height of [700, 759]) {
        await page.setViewportSize({ width: 1280, height });
        // From the last row of the card to the line above the buttons.
        await expect.poll(() => page.locator('.job-panel-scroll').evaluate((panel) => {
          const last = panel.querySelector('.zero-panel')?.getBoundingClientRect().bottom ?? Infinity;
          return Math.floor(panel.getBoundingClientRect().bottom - last);
        }), { message: `room left at ${String(height)}` }).toBeGreaterThanOrEqual(20);
        expect(await page.locator('.job-panel-scroll').evaluate((panel) => panel.scrollHeight - panel.clientHeight)).toBe(0);
        // The card may still grow by this much before it scrolls: fonts differ a little between computers.
        expect(await page.locator('.job-work-panel').evaluate((card) => {
          const own = card.getBoundingClientRect().height;
          const more = Array.from({ length: 100 }, () => document.createElement('br'));
          card.querySelector('.zero-panel')?.append(...more);
          const most = card.getBoundingClientRect().height;
          for (const line of more) line.remove();
          return most - own;
        }), `room to grow at ${String(height)}`).toBeGreaterThanOrEqual(6);
      }
    });
  }
}
