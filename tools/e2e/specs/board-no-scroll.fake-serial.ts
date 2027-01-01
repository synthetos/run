/**
 * No scrolling on the Board view (owner, 2026-11-19 staging walk: "we dont like scroll bars ... not scrolling hell").
 * At 1280 × 800, every Board tab and every sub-tab inside it, at Simple and Advanced, for an approved board and a
 * read-only one, fits: the page does not scroll and no element inside it scrolls. Content that does not fit is split
 * into tabs, not put in a scrolling box.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, READ_ONLY, SIMPLE_TABS, TABS } from './boardSetup.ts';

/** The page itself and every element that scrolls, with how far it overflows. */
function scrolling(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const root = document.scrollingElement;
    if (root !== null && root.scrollHeight > window.innerHeight + 1) out.push(`page ${root.scrollHeight} vs ${window.innerHeight} +${root.scrollHeight - window.innerHeight}px`);
    if (root !== null && root.scrollWidth > window.innerWidth + 1) out.push(`page wider ${root.scrollWidth} vs ${window.innerWidth} +${root.scrollWidth - window.innerWidth}px`);
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
      const s = getComputedStyle(el);
      if (!['auto', 'scroll'].includes(s.overflowY) || el.offsetParent === null) continue;
      if (el.scrollHeight > el.clientHeight + 1) out.push(`${el.tagName.toLowerCase()}.${el.className.split(' ').join('.')} ${el.scrollHeight} vs ${el.clientHeight} +${el.scrollHeight - el.clientHeight}px`);
    }
    return out;
  });
}

async function overflowing(page: Page): Promise<string[]> {
  const issues = await scrolling(page);
  for (const card of await page.locator('.fw-sheet:visible, .fw-options:visible').all()) {
    const spare = await card.evaluate(el => Math.min(innerHeight, el.closest('.fw-column')!.getBoundingClientRect().bottom) - el.getBoundingClientRect().bottom);
    if (spare < 20) issues.push('Firmware has only ' + spare + 'px spare');
  }
  return issues;
}

/** The tab, then each of its sub-tabs (data-subtab), each measured. */
async function measureTab(page: Page, id: string): Promise<string[]> {
  await page.locator(`[data-board-tab="${id}"]`).click();
  await expect(page.locator(`#board-pane-${id}`)).toBeVisible();
  await page.waitForTimeout(150);
  const found = (await overflowing(page)).map((o) => `${id}: ${o}`);
  const subs = page.locator(`#board-pane-${id} [data-subtab]`);
  for (let i = 0; i < (await subs.count()); i++) {
    const sub = subs.nth(i);
    const name = (await sub.getAttribute('data-subtab')) ?? String(i);
    await sub.click();
    await page.waitForTimeout(100);
    found.push(...(await overflowing(page)).map((o) => `${id} › ${name}: ${o}`));
  }
  return found;
}

for (const board of ['approved', 'read-only'] as const) {
  for (const level of ['simple', 'advanced'] as const) {
    test(`${board} board, ${level}: no tab or sub-tab scrolls at 1280 × 800`, async ({ page }) => {
      test.setTimeout(120_000);
      await connect(page, board === 'read-only' ? READ_ONLY : undefined);
      await page.locator('[data-action=ui-level-advanced]').click();
      await expect.poll(() => page.locator('[data-setting-control]').count(), { timeout: 20_000 }).toBeGreaterThan(0);
      await page.locator(`[data-action="ui-level-${level}"]`).click();
      const found: string[] = [];
      for (const id of level === 'simple' ? SIMPLE_TABS : TABS) found.push(...(await measureTab(page, id)));
      expect(found).toEqual([]);
    });
  }
}
