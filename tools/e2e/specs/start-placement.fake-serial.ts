/**
 * Start never covers the checks it waits for (first-time walk 2026-11-08, S5), in the built app (fake-serial
 * TEST build): in the Job panel's Run step, at 1280 × 720 and on a phone, the Start button sits below the work
 * zero row and every applicable confirmation. It overlaps none of them, wherever the panel is scrolled.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, open, zigzag } from './jobFlow.ts';

/** Each check's box against Start's, in the same scroll position. */
async function overlaps(page: Page): Promise<{ readonly what: string; readonly startTop: number; readonly bottom: number; readonly overlap: boolean }[]> {
  return page.locator('[data-job="steps"]').evaluate((steps) => {
    const start = steps.querySelector('[data-action="start-job"]');
    if (start === null) return [];
    const s = start.getBoundingClientRect();
    // What shows: the items that need attention, the folded passed row (and its items when opened), the tick.
    const checks = [...steps.querySelectorAll('.ready-attention > li, .ready-passed > summary, .ready-passed[open] li, .ready-tick')];
    return checks.map((el) => {
      const r = el.getBoundingClientRect();
      const overlap = r.width > 0 && r.height > 0 && r.left < s.right && r.right > s.left && r.top < s.bottom && r.bottom > s.top;
      return { what: (el.getAttribute('data-ready-item') ?? el.getAttribute('data-job') ?? el.tagName).slice(0, 40), startTop: s.top, bottom: r.bottom, overlap };
    });
  });
}

for (const [width, height] of [[1280, 720], [390, 844]] as const) {
  test(`Start sits after the checks and covers none of them (${width} × ${height})`, async ({ page }) => {
    test.setTimeout(90_000);
    await connect(page);
    await page.locator('[data-action="ui-level-simple"]').click();
    await open(page, zigzag(10, [], ['M3 S12000']).replace('M30', 'M5\nM30'));
    await page.setViewportSize({ width, height });
    await page.locator('[data-job-step="run"]').click();
    await expect(page.locator('[data-job="confirm-start"]')).toHaveCount(1);
    for (const at of ['top', 'middle', 'bottom'] as const) {
      await page.locator('[data-job="steps"]').evaluate((el, where) => {
        const scroller = el.closest('.job-work-panel, .scroll-region, [data-job-panel]') ?? el.parentElement;
        let p: HTMLElement | null = el as HTMLElement;
        while (p !== null && p.scrollHeight <= p.clientHeight) p = p.parentElement;
        const box = p ?? (scroller as HTMLElement | null);
        if (box !== null) box.scrollTop = where === 'top' ? 0 : where === 'middle' ? box.scrollHeight / 2 : box.scrollHeight;
      }, at);
      await page.waitForTimeout(100);
      for (const c of await overlaps(page)) {
        expect(c.overlap, `Start overlaps ${c.what} (scrolled to the ${at}) ${JSON.stringify(c)}`).toBe(false);
        expect(c.bottom, `${c.what} ends above Start ${JSON.stringify({ c })}`).toBeLessThanOrEqual(c.startTop + 0.5);
      }
    }
  });
}

test('Run leaves space above Start with the board and plan comparison visible', async ({ page }) => {
  await connect(page);
  await page.setViewportSize({width:1280,height:800});
  await open(page, zigzag(10, [], ['M3 S12000']).replace('M30', 'M5\nM30'));
  await page.locator('[data-job-step="run"]').click();
  await expect(page.locator('[data-job="confirm-start"]')).toBeVisible();
  await expect(page.locator('[data-ready-item="feeds"]')).toHaveAttribute('data-mark','info');
  const checks = page.locator(".ready-passed summary");
  await expect(page.locator("[data-ready-item=feeds]")).toBeHidden();
  await checks.hover();
  await expect(page.locator("[data-ready-item=feeds]")).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(page.locator("[data-ready-item=feeds]")).toBeHidden();
  await expect(page.locator('[data-ready-item="zero"]')).toContainText('Can’t compare.');
  await expect(page.locator('.ready-zero')).toHaveCount(0);
  await page.locator('[data-action="ui-level-simple"]').click();
  await page.getByRole('button', { name: /Set (the )?machine zero here, without homing/ }).first().click();
  await page.locator('[data-region="home-quick"] button', { hasText: 'Set machine position' }).click();
  await expect(page.locator('[data-homed-by="hand"]').first()).toBeVisible();
  await expect(page.locator(".ready-zero").first()).toBeVisible();
  for (const level of ['simple','advanced']) {
    await page.locator('[data-action="ui-level-'+level+'"]').click();
    await page.evaluate(() => document.fonts.ready);
    const dir = process.env['RUN_LIST_SHOTS'];
    if (dir) for (const theme of ['light','dark'] as const) {
      await page.emulateMedia({colorScheme:theme});
      await page.evaluate(t => {document.documentElement.dataset['theme']=t;}, theme);
      await page.mouse.move(0,0);
      await page.waitForTimeout(750);
      await page.screenshot({path:dir+'/'+level+'-'+theme+'.png',animations:'disabled'});
    }
    const spare = await page.locator('.ready-scroll').evaluate(el =>
      el.getBoundingClientRect().bottom - el.querySelector('.ready-list')!.getBoundingClientRect().bottom);
    expect.soft(spare).toBeGreaterThanOrEqual(20);
    expect(await page.evaluate(()=>document.documentElement.scrollHeight)).toBeLessThanOrEqual(800);
  }
});
