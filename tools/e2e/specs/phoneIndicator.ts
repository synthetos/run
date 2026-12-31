import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

// Exercise the isolated indicator's two render states on the real strip.
// The worker has no installed control sender. The unit test pins this markup.
export async function indicatorFit(page: Page, width: number, expectStopsWhole: (page: Page, width: number) => Promise<void>) {
  await page.setViewportSize({ width, height: 700 });
  const chip = page.locator('.pendant-chip');
  const boxes = () => page.locator('.statebar > *, .stop-group button').evaluateAll(nodes =>
    nodes.map(n => n.getBoundingClientRect().toJSON()));
  let before: Awaited<ReturnType<typeof boxes>> | undefined;
  for (const mode of ['watch', 'held', 'watch'] as const) {
    await chip.evaluate((el, value) => {
      el.setAttribute('data-control', value);
      el.querySelector('span')!.textContent = value === 'held' ? 'A phone has control.' : 'Phones';
    }, mode);
    await expectStopsWhole(page, width);
    expect(await chip.evaluate(el => {
      const box = el.getBoundingClientRect();
      const label = el.querySelector('span')!.getBoundingClientRect();
      return label.width > 0 && label.left >= box.left && label.right <= box.right &&
        label.top >= box.top && label.bottom <= box.bottom && box.right <= innerWidth;
    })).toBe(true);
    if (mode === 'held') {
      await page.locator('.statebar').screenshot({path: test.info().outputPath('control-' + width + '.png')});
    }
    const current = await boxes();
    if (before) expect(current).toEqual(before);
    before = current;
  }
}
