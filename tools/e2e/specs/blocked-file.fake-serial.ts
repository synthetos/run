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
  await blocked.getByRole('button', { name: 'Show in the G-code' }).click();
  await expect(page.locator('[data-line="2"]').first()).toBeVisible();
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
