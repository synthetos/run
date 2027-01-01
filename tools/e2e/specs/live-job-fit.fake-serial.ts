/**
 * The Live job tab fits the lower pane (owner 2026-12-31; it was cut at the right at 1280): while a job runs the state,
 * the line and the time are whole at the top of the pane, and nothing in the pane reaches past its right edge.
 */
import { expect, test } from './fixtures.ts';
import { connect, open, phase, start, zigzag } from './jobFlow.ts';

for (const level of ['simple', 'advanced'] as const) {
  test(`the Live job tab is whole across the pane (${level})`, async ({ page }) => {
    test.setTimeout(120_000);
    const worker = await connect(page);
    await open(page, zigzag(200));
    await page.locator(`[data-action="ui-level-${level}"]`).click();
    await start(page);
    await expect.poll(() => phase(worker), { timeout: 20_000 }).toBe('running');
    await page.locator('#dock-tab-live').click();
    for (const [width, height] of [[1100, 700], [1180, 800], [1280, 700], [1280, 800], [1440, 900]] as const) {
      await page.setViewportSize({ width, height });
      const fit = await page.locator('.dock-panel').evaluate((panel) => {
        const box = panel.getBoundingClientRect();
        const parts = [...panel.querySelectorAll<HTMLElement>('.live-progress > *, .live-feed > *, .live-stream')].filter((e) => e.getClientRects().length > 0);
        const right = Math.max(...parts.map((e) => e.getBoundingClientRect().right));
        const state = panel.querySelector('.live-big')!.getBoundingClientRect();
        return { spare: Math.round(box.right - right), stateWhole: state.top >= box.top && state.bottom <= box.bottom };
      });
      expect.soft(fit.spare, `spare pixels at the right, ${String(width)} × ${String(height)}`).toBeGreaterThanOrEqual(8);
      expect.soft(fit.stateWhole, `the state is whole, ${String(width)} × ${String(height)}`).toBe(true);
    }
  });
}
