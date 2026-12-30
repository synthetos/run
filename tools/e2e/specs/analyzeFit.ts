import type { Locator } from '@playwright/test';
import { expect } from './fixtures.ts';

/** Opens one of Analyze's cards from the list on its left. */
export async function openCard(view: Locator, name: string | RegExp): Promise<void> {
  await view.locator('.analyze-index').getByRole('button', { name }).click();
}

/** Nothing scrolls, in the page or inside a card, with room for differences in font metrics between platforms. */
export async function expectFit(panel: Locator): Promise<void> {
  const layout = await panel.evaluate(el => {
    const view = el.closest('.analyze-view')!;
    const bodies = Array.from(el.querySelectorAll('.analyze-card-body'), body => {
      const last = Array.from(body.children).filter(child => child.getClientRects().length > 0).at(-1);
      return {
        overflow: [body.scrollHeight - body.clientHeight, body.scrollWidth - body.clientWidth],
        spare: body.getBoundingClientRect().bottom - (last?.getBoundingClientRect().bottom ?? 0),
      };
    });
    return {
      overflow: [el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth, view.scrollHeight - view.clientHeight],
      viewport: [innerWidth, innerHeight],
      bodies,
    };
  });
  const spare = Math.min(...layout.bodies.map(body => body.spare));
  const message = `Analyze clearance ${spare}px ${JSON.stringify(layout)}`;
  if (process.env['ANALYZE_MEASURE']) console.log('spare', spare);
  expect(layout.bodies.length, message).toBe(2);
  expect(layout.overflow, message).toEqual([0, 0, 0]);
  for (const body of layout.bodies) expect(body.overflow, message).toEqual([0, 0]);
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
