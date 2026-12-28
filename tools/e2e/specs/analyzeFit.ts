import type { Locator } from '@playwright/test';
import { expect } from './fixtures.ts';

/** Keep room for differences in font metrics between desktop platforms. */
export async function expectFit(panel: Locator): Promise<void> {
  const layout = await panel.evaluate(el => {
    const view = el.closest('.analyze-view')!;
    const bottoms = Array.from(el.querySelectorAll('.analyze-page > .panel'), card => card.getBoundingClientRect().bottom);
    return {
      overflow: [el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth, view.scrollHeight - view.clientHeight],
      viewport: [innerWidth, innerHeight],
      viewBottom: view.getBoundingClientRect().bottom,
      lowestPanelBottom: Math.max(...bottoms),
    };
  });
  const spare = layout.viewBottom - layout.lowestPanelBottom;
  const message = `Analyze clearance ${spare}px ${JSON.stringify(layout)}`;
  if (process.env['ANALYZE_MEASURE']) console.log('spare', spare);
  expect(layout.overflow, message).toEqual([0, 0, 0]);
  expect(spare, message).toBeGreaterThanOrEqual(16);
}

export async function checkDisclosures(panel: Locator): Promise<void> {
  const summaries = panel.locator('[data-fix]:visible details summary');
  for (const summary of await summaries.all()) {
    await summary.click();
    await expectFit(panel);
    await summary.click();
  }
}
