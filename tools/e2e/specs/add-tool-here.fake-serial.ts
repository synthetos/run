import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';

for (const origin of ['check','analyze']) {
  test(`Add the first tool from ${origin}, cancel or use the saved number`, async ({ page }) => {
    await page.goto('/');
    await ready(page);
    await page.locator('[data-region=job] [data-preview=file]').setInputFiles({
      name:'slot.nc', mimeType:'text/plain', buffer: Buffer.from('G21 G90 G17\nG0 X0 Y0 Z5\nG1 Z-1 F200\nG1 X100 F1500\nG0 Z5\nM30\n'),
    });
    await expect(page.locator('[data-preview=file-name]')).toHaveText('slot.nc');
    await page.locator(origin === 'check' ? '[data-job-step=check]' : '[data-region=rail] [data-view=analyze]').click();
    const add = page.locator('[data-action=add-here]:visible');
    await expect(add).toHaveText(origin === 'check' ? 'Library' : 'Add a tool');
    async function pictures(state: string) {
      const dir = process.env['RUN_VIEW_SHOTS'];
      if (!dir) return;
      for (const [width,height] of [[1280,800],[1280,700],[390,844]] as const) {
        await page.setViewportSize({width,height});
        if (origin === 'analyze' && state !== 'form') {
          await page.locator('[data-advisor-operation]').evaluate(el => el.scrollIntoView({ block: 'start' }));
        }
        for (const theme of ['dark','light']) {
          await page.evaluate(t => {document.documentElement.dataset['theme'] = t;}, theme);
          await page.evaluate(() => document.fonts.ready);
          await page.screenshot({path:`${dir}/${origin}-${state}-${width}x${height}-${theme}.png`,animations:'disabled'});
        }
      }
    }
    await pictures('empty');
    await add.click();
    await page.locator('[data-action=cancel-tool]').click();
    await expect(add).toBeVisible();
    await add.click();
    await pictures('form');
    await page.locator('[data-tool-field=number]').fill('7');
    await page.locator('[data-action=save-tool]').click();
    await expect(page.locator('[role=dialog]:visible')).toHaveCount(0);
    await expect(page.locator(origin === 'check' ? '[data-check=spindle-tool]' : '[data-advisor-field=tool]')).toHaveValue('7');
    await pictures('saved');
  });
}
