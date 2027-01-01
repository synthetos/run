import { expect, test } from './fixtures.ts';
import type { Page } from '@playwright/test';
import { connect } from './boardSetup.ts';

async function shot(page: Page, state: string) {
  const dir = process.env['SETUP_LINKS_PROOF'];
  if (!dir) return;
  for (const [width,height] of [[1280,800],[1280,700],[390,844]] as const) {
    await page.setViewportSize({width,height});
    for (const colorScheme of ['dark','light'] as const) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({animations:'disabled',path:dir+'/'+state+'-'+width+'x'+height+'-'+colorScheme+'.png'});
    }
  }
}

test('All X settings returns to the chosen axis and keeps the draft', async ({ page }) => {
  await connect(page);
  const grid = page.locator('.bs-grid');
  const press = (name: string) => grid.getByRole('button', { name, exact: true }).click();
  await press('Motor 1');
  await press('8');
  await press('X axis');
  const link = grid.getByRole('link', { name: 'All X settings' });
  await expect(link).toBeVisible();
  await shot(page,'axis');
  await link.click();
  const table = page.locator('.bs-table');
  await expect(table.locator('[data-group-chip="axis-x"]')).toHaveAttribute('aria-pressed', 'true');
  await shot(page,'table');
  await table.getByRole('button',{ name: 'Back to Setup' }).click();
  await expect(link).toBeFocused();
  await expect(grid.getByRole('button', { name: 'X axis' })).toHaveAttribute('aria-pressed', 'true');
  await press('Motor');
  await expect(grid.getByLabel('Travel for one turn')).toHaveValue('8');
});

for (const width of [1280,390]) test('a second press on either settings link misses Write and Discard at '+width, async ({page})=>{
  await connect(page);
  await page.setViewportSize({width,height:width===390?844:700});
  const grid=page.locator('.bs-grid');
  await grid.getByRole('button',{name:'Motor 1',exact:true}).click();
  await grid.getByRole('button',{name:'8',exact:true}).click();
  await grid.getByRole('button',{name:'X axis',exact:true}).click();
  for (const target of [grid.locator('.bs-all'),page.locator('.bs-back')]) {
    await target.scrollIntoViewIfNeeded();
    const point=await target.evaluate(el=>{
      const r=el.getBoundingClientRect();
      return {x:r.x+r.width/2,y:r.y+r.height/2};
    });
    await target.click();
    await expect(target).toBeHidden();
    const under=await page.evaluate(({x,y})=>{
      const hit=document.elementFromPoint(x,y);
      return hit?.closest('button,a,input,select')?.textContent ?? hit?.tagName;
    },point);
    console.log(width,under);
    expect(under).not.toMatch(/write|discard/i);
  }
});
