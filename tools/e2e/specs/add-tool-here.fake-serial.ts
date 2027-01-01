import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';

async function loadFile(page: Page) {
  await page.goto('/');
  await ready(page);
  await page.locator('[data-region=job] [data-preview=file]').setInputFiles({
    name:'slot.nc', mimeType:'text/plain', buffer: Buffer.from('G21 G90 G17\nG0 X0 Y0 Z5\nG1 Z-1 F200\nG1 X100 F1500\nG0 Z5\nM30\n'),
  });
  await expect(page.locator('[data-preview=file-name]')).toHaveText('slot.nc');
}

test('Check and Analyze open the same size form with a single-line title', async ({ page }) => {
  await loadFile(page);
  async function measure() {
    await page.locator('[data-action=add-here]:visible').click();
    const title = page.locator('#tool-modal-title');
    await expect(title).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await title.evaluate(el => el.getBoundingClientRect().height)).toBeLessThan(40);
    const size = await page.locator('.tool-modal').evaluate(el => [el.clientWidth, el.clientHeight]);
    await page.locator('[data-action=cancel-tool]').click();
    return size;
  }
  for (const [width, height] of [[1280, 800], [1280, 700], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await page.locator('[data-region=rail] [data-view=job]').click();
    await page.locator('[data-job-step=check]').click();
    const check = await measure();
    await page.locator('[data-region=rail] [data-view=analyze]').click();
    expect(await measure()).toEqual(check);
  }
});

for (const origin of ['check','analyze']) {
  test(`Add the first tool from ${origin}, cancel or use the saved number`, async ({ page }) => {
    await loadFile(page);
    await page.locator(origin === 'check' ? '[data-job-step=check]' : '[data-region=rail] [data-view=analyze]').click();
    const add = page.locator('[data-action=add-here]:visible');
    await expect(add).toHaveText('Add a tool');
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

import { MACHINE_WORKER_PATH, request } from './machineWorker.ts';
import { PORT, session } from './jobFlow.ts';

for (const origin of ['check','analyze']) {
  test(`unfinished tool from ${origin} survives connecting and disconnecting`,async({page})=>{
    const started=page.waitForEvent('worker',{predicate:w=>MACHINE_WORKER_PATH.test(new URL(w.url()).pathname)});
    await loadFile(page);
    const worker=await started;
    await page.locator(origin==='check'?'[data-job-step=check]':'[data-region=rail] [data-view=analyze]').click();
    await page.locator('[data-action=add-here]:visible').click();
    const number=page.locator('[data-tool-field=number]');
    await number.fill('7');
    expect(await request(worker,{v:3,kind:'open',port:PORT})).toMatchObject({ok:true});
    await expect.poll(async()=>(await session(worker)).reports.phase).toBe('done');
    await expect(number).toHaveValue('7');
    expect(await request(worker,{v:3,kind:'close'})).toMatchObject({ok:true});
    await expect.poll(async()=>(await session(worker)).base).toBe('NOT_CONNECTED');
    await expect(page.locator('[data-action=add-here]').first()).toBeAttached();
    await expect(number).toHaveValue('7');
    await page.locator('[data-action=save-tool]').click();
    await expect(page.locator(origin==='check'?'[data-check=spindle-tool]':'[data-advisor-field=tool]')).toHaveValue('7');
  });
}
