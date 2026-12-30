import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';

test('Check shows the spindle speeds in mounting plate tool order', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await ready(page);
  await page.locator('[data-job-step="file"]').click();
  await page.locator('[data-sample="mounting-plate"]').click();
  await expect(page.locator('[data-preview="file-name"]')).toHaveText('mounting-plate.nc');
  await page.locator('[data-job-step="check"]').click();
  const row = page.locator('[data-check="tools"]');
  await row.scrollIntoViewIfNeeded();
  const fits = await row.evaluate(el => el.getBoundingClientRect().right <= el.parentElement!.getBoundingClientRect().right + 1);
  expect(fits).toBe(true);
  const dir = process.env['RUN_VIEW_SHOTS'];
  if (dir) {
    await page.mouse.move(1000, 600);
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.evaluate(t => { document.documentElement.dataset['theme'] = t; }, theme);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `${dir}/tools-${theme}.png`, animations: 'disabled' });
    }
  }
  await expect(row.locator('.check-tool')).toHaveText([/^T5.*drill.*10 000 rpm$/, /^T1.*18 000 rpm$/]);
  await expect(page.locator('.check-side')).toBeVisible();
  const colors = await page.locator('.check-side path[fill="var(--sheet)"]').evaluateAll(paths =>
    paths.map(path => getComputedStyle(path).stroke));
  expect(colors).toHaveLength(3);
  expect(colors[1]).not.toBe(colors[0]);
  expect(colors[2]).toBe(colors[1]);
  for (const level of ['simple','advanced']) {
    await page.locator('[data-action="ui-level-'+level+'"]').click();
    if (level === 'simple') {
      await page.locator('.check-card .job-more > button').click();
      await page.getByRole('button',{name:'Operations',exact:true}).click();
      await expect(page.locator('.job-ops')).toBeVisible();
      expect(await page.locator('.job-ops .op-swatch').evaluateAll(nodes =>
        nodes.map(node => getComputedStyle(node).backgroundColor))).toEqual(colors);
      await expect(page.locator('.check-side')).toHaveCount(0);
      await page.getByRole('button',{name:'Summary',exact:true}).click();
      if (dir) {
        await page.waitForTimeout(900);
        await page.screenshot({path:dir+'/simple-more.png', animations:'disabled'});
      }
    }
    const spare = await page.locator('.check-card').evaluate(el => el.closest('.job-panel-scroll')!.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom);
    expect(spare).toBeGreaterThanOrEqual(20);
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(800);
  }
  await page.getByRole('button', {name:'Operations',exact:true}).click();
  await expect(page.locator('.job-ops')).toBeVisible();
  await page.getByRole('button', {name:'Details',exact:true}).click();
  await expect(page.locator('.job-facts')).toContainText('Z path');
});
