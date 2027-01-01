import { machineWorker } from './machineWorker.ts';
import { session } from './jobFlow.ts';
import { openPoweredBoard } from './poweredBoard.ts';

import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';

test('Check leads with the first blocked line and offers the picker instead of Run', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.locator('[data-job-step="file"]').click();
  await page.locator('[data-region="job"] [data-preview="file"]').setInputFiles({
    name: 'blocked.nc', mimeType: 'text/plain', buffer: Buffer.from('G21 G90\nG999 X5\nG999 X6\nM30\n'),
  });
  await expect(page.locator('[data-preview="file-name"]')).toHaveText('blocked.nc');
  await page.locator('[data-job-step="check"]').click();
  const card = page.locator('#job-work-panel');
  const blocked = card.locator('.blocked-file');
  await expect(blocked).toContainText('Line 2 stops this file');
  await expect(blocked.locator('code')).toHaveText('G999 X5');
  await expect(blocked).toContainText('Export using a postprocessor');
  await expect(blocked).not.toContainText('Line 3');
  await expect(card.locator('[data-action="job-step-next"]')).toHaveCount(0);
  const other = card.getByRole('button', { name: 'Open another file' });
  for (const [width, height] of [[1280, 800], [1280, 700], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await expect(other).toBeInViewport({ ratio: 1 });
    const dir = process.env['RUN_VIEW_SHOTS'];
    if (dir) for (const theme of ['dark','light']) {
      await page.evaluate(t => { document.documentElement.dataset['theme'] = t; }, theme);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `${dir}/blocked-${width}x${height}-${theme}.png`, animations: 'disabled' });
    }
  }
  await blocked.getByRole('button', { name: /More/ }).click();
  await expect(blocked).toContainText('Line 3');
  for (const [width,height] of [[390,844],[360,640],[390,664]] as const) {
    await page.setViewportSize({width,height});
    await blocked.getByRole('button', { name: 'Show in the G-code' }).click();
    const row = page.locator('.job-view .preview-row[data-line="2"]');
    await expect(row).toBeInViewport({ratio:1});
    await expect.poll(() => row.evaluate(el => {
      const {x,y,width,height} = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    })).toBe(true);
  }
  const picker = page.waitForEvent('filechooser');
  await other.click();
  await (await picker).setFiles([]);
});

test('a long refused source line wraps inside Check', async ({page})=>{
  const line='G999 X123.456 Y12.3456 Z-123.456 I123.456 J123.456 K123.456 F123.456';
  await page.goto('/');
  await ready(page);
  await page.locator('[data-job-step="file"]').click();
  await page.locator('[data-region="job"] [data-preview="file"]').setInputFiles({
    name:'long.nc',mimeType:'text/plain',buffer:Buffer.from('G21 G90\n'+line+'\nM30\n'),
  });
  await expect(page.locator('[data-preview="file-name"]')).toHaveText('long.nc');
  await page.locator('[data-job-step="check"]').click();
  const code=page.locator('.blocked-file code');
  await expect(code).toHaveText(line);
  for(const [width,height] of [[1280,700],[390,844]] as const){
    await page.setViewportSize({width,height});
    expect(await code.evaluate(el=>el.scrollWidth<=el.clientWidth && el.clientHeight>46)).toBe(true);
    const dir=process.env['RUN_VIEW_SHOTS'];
    if(dir)await page.screenshot({path:dir+'/long-'+width+'.png',animations:'disabled'});
  }
});

test('Check leads with the same inhibited line as Run before a later unknown command', async ({page}) => {
  const worker = await machineWorker(page);
  await openPoweredBoard(worker, ['{"gc":"G28.3 X5"}','{"xam":2}']);
  await expect.poll(async () => (await session(worker)).reports.phase).toBe('done');
  await page.locator('[data-job-step=file]').click();
  await page.locator('[data-region=job] [data-preview=file]').setInputFiles({
    name:'mixed.nc',mimeType:'text/plain',buffer:Buffer.from('G21 G90 G17 M3 S12000\nG0 X0 Y0\nG1 X10 F600\nG1 Y10\nG999\nM5\nM30\n'),
  });
  await expect.poll(async () => (await session(worker)).job?.phase).toBe('blocked');
  await page.locator('[data-job-step=check]').click();
  await expect(page.locator('.blocked-file')).toContainText('Line 2 stops this file');
  await expect(page.locator('.blocked-file code')).toHaveText('G0 X0 Y0');
  await page.locator('.blocked-file').getByRole('button',{name:/More/}).click();
  await expect(page.locator('.blocked-file')).toContainText('Line 5');
  await page.locator('[data-job-step=run]').click();
  await expect(page.locator('#job-work-panel')).toContainText('Line 2');
});

for (const [width,height] of [[390,844],[1280,800]] as const) {
  test('cancelling a replacement keeps the picker at the second press '+width, async ({page}) => {
    await page.setViewportSize({width,height});
    await page.goto('/');
    await ready(page);
    await page.locator('[data-job-step=file]').click();
    await page.locator('[data-region=job] [data-preview=file]').setInputFiles({
      name:'bad.nc',mimeType:'text/plain',buffer:Buffer.from('G21\nG999\nM30\n'),
    });
    await expect(page.locator('[data-preview=file-name]')).toHaveText('bad.nc');
    await page.locator('[data-job-step=check]').click();
    const button = page.locator('[data-action=open-another]');
    await button.scrollIntoViewIfNeeded();
    const b = (await button.boundingBox())!;
    const press = () => page.mouse.click(b.x+b.width/2,b.y+b.height/2);
    const picker = page.waitForEvent('filechooser');
    await press();
    await (await picker).setFiles([]);
    await expect(button).toBeVisible();
    expect(await button.boundingBox()).toEqual(b);
    const next = page.waitForEvent('filechooser');
    await press();
    await (await next).setFiles({name:'other.nc',mimeType:'text/plain',buffer:Buffer.from('G21\nG0 X0\nM30\n')});
    await expect(page.locator('[data-preview=file-name]')).toHaveText('other.nc');
  });
}

test('a blocked file keeps the whole rapid warning inside Check', async ({page}) => {
  await page.goto('/');
  await ready(page);
  await page.locator('[data-job-step=file]').click();
  await page.locator('[data-region=job] [data-preview=file]').setInputFiles({
    name:'rapid.nc', mimeType:'text/plain', buffer:Buffer.from('G21 G90\nG1 X5 F500\nG0 Z-2\nG1 X7 F500\nG999 X5\nM30\n'),
  });
  await expect(page.locator('[data-preview=file-name]')).toHaveText('rapid.nc');
  await page.locator('[data-job-step=check]').click();
  const row = page.locator('.blocked-file .check-row').filter({hasText:'clears the stock'});
  await expect(row).toBeVisible();
  for (const [width,height] of [[390,844],[1280,700]] as const) {
    await page.setViewportSize({width,height});
    expect(await row.evaluate(el => {
      const card = el.closest('.blocked-file')!.getBoundingClientRect();
      const rect = el.getBoundingClientRect();
      return rect.left >= card.left && rect.right <= card.right+1 && el.scrollWidth <= el.clientWidth+1;
    })).toBe(true);
  }
});
