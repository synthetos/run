import type {Page} from '@playwright/test';
import {test,expect} from './fixtures.ts';
import {connect,useMesh} from './boardSetup.ts';

test.skip(!process.env['SETUP_PREVIEW'], 'Separate Setup preview build');

async function wholeNumbers(page:Page) {
  const fields=page.locator('.bs-entry input, .bs-custom input, .bs-divisor input');
  const clipped=await fields.evaluateAll(nodes=>nodes.flatMap(node=>{
    const input=node as HTMLInputElement;
    return input.scrollWidth>input.clientWidth || input.scrollLeft!==0 ?
      [{value:input.value,width:input.clientWidth,needed:input.scrollWidth}] : [];
  }));
  expect(clipped).toEqual([]);
}

async function pictures(page:Page,name:string) {
  const dir=process.env['RUN_VIEW_SHOTS'];

  for(const [width,height] of [[1280,800],[1280,700],[390,844]] as const) {
    await page.setViewportSize({width,height});
    await page.mouse.move(0,0);
    await page.locator('.bs-body').evaluate((el,phone)=>{
      const top=el.querySelector('.bs-driver,.bs-entry')!.getBoundingClientRect().top;
      el.scrollTop=phone ? el.scrollTop+top-el.getBoundingClientRect().top-3 : 0;
    },width===390);
    await page.waitForFunction(()=>document.getAnimations().every(a=>a.playState!=='running'||a.effect?.getTiming().iterations===Infinity));
    for(const colorScheme of ['light','dark'] as const) {
      await page.emulateMedia({colorScheme});
      await page.evaluate(()=>document.fonts.ready);
      await page.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{}))));
      await wholeNumbers(page);
      if(name==='long-belt' || name==='pitch-inch') {
        const foot=await page.locator('.bs-foot').boundingBox();
        for(const input of await page.locator('.bs-entry input,.bs-custom input').all()) {
          const box=await input.boundingBox();
          expect(box!.y+box!.height).toBeLessThanOrEqual(foot!.y);
          expect(await input.evaluate(el=>{
            const r=el.getBoundingClientRect();
            return document.elementFromPoint(r.left+r.width/2,r.top+2)===el;
          })).toBe(true);
        }
      }
      if(dir)await page.screenshot({path:dir+'/'+name+'-'+width+'x'+height+'-'+colorScheme+'.png'});
    }
  }
}

test('custom travel and outside driver retain the physical motor and review the encoded angle',async({page})=>{
  await useMesh(page);
  await connect(page,{eeprom:{__layout:10003,'1ma':0,'1sa':1.8,'1mi':8,'1tr':1.25,'1pm':2,xam:1,xvm:800}});
  await page.locator('.bs-room [data-place=motor1]').click();
  const panel=page.locator('.bs-panel');
  const press=(name:string)=>panel.getByRole('button',{name,exact:true}).click();
  const travel=panel.getByLabel('Travel for one turn');
  await panel.getByText('Custom',{exact:true}).first().click();
  await expect(travel).toBeFocused();
  await travel.fill('6.35');
  await travel.blur();
  await expect(panel.locator('.bs-write')).toHaveText('Write 1 change');
  await pictures(page,'pitch-screw');
  await panel.getByText('Custom',{exact:true}).last().click();
  const teeth=panel.getByLabel('Belt teeth');
  await teeth.fill('36');
  await teeth.blur();
  await expect(travel).toHaveValue('72');
  await pictures(page,'pitch-belt');
  await press('Discard');
  await press('Fine settings');
  await pictures(page,'micro-rest');
  await press('Outside driver');
  const divisor=panel.getByLabel('Outside microsteps');
  await divisor.fill('16');
  await divisor.blur();
  await expect(panel).toContainText('2 560 steps per mm, now about 1 280');
  await expect(panel).not.toContainText('can reach');
  await pictures(page,'micro-16');
  await divisor.fill('32');
  await divisor.blur();
  await expect(panel).toContainText('X can reach 527 mm/min. It is set to 800.');
  await pictures(page,'micro-32');
  await divisor.fill('16');
  await divisor.blur();
  await press('Motor');
  await press('Fine settings');
  await expect(divisor).toHaveValue('16');
  await press('Write 1 change');
  await expect(page.locator('.bs-review')).toContainText('0.9°');
});
test('inch travel',async({page})=>{
  await useMesh(page);
  const job=await import('./jobFlow.ts');
  const {request}=await import('./machineWorker.ts');
  const worker=await job.connect(page);
  await job.open(page,'G21 G90\nG20\nG1 X0.5 F10\nM30\n','inches.nc');
  await job.start(page);
  await expect.poll(async()=>(await job.session(worker)).job?.acked??0).toBeGreaterThanOrEqual(3);
  await expect(page.getByText('Work, in',{exact:true})).toBeVisible();
  expect(await request(worker,{v:3,kind:'intent',intent:'stopJob'})).toMatchObject({ok:true});
  await expect.poll(()=>job.phase(worker)).toBe('stopped');
  await page.locator('[data-region=rail] [data-view=board]').click();
  await page.locator('.bs-room [data-place=motor1]').click();
  await expect(page.locator('.bs-panel .bs-entry').first()).toContainText('in');
  await expect(page.getByLabel('Travel for one turn')).toHaveValue('0.049213');
  await expect(page.locator('.bs-custom')).toContainText('per inch');
  await expect(page.locator('.bs-custom button').first()).toBeDisabled();
  await expect(page.locator('.bs-panel')).toContainText('Set the board to mm to change this');
  await pictures(page,'pitch-inch');
});

test('long motor values are readable while typing and after leaving the field',async({page})=>{
  await useMesh(page);
  await connect(page,{eeprom:{__layout:10003,'1tr':8}});
  await page.locator('.bs-room [data-place=motor1]').click();
  const pitch=page.getByLabel('Belt pitch');
  await pitch.fill('6.1728');
  await wholeNumbers(page);
  await pitch.blur();
  await page.locator('.bs-panel').getByRole('button',{name:'20',exact:true}).click();
  await expect(page.getByLabel('Travel for one turn')).toHaveValue('123.456');
  await pictures(page,'long-belt');
});

test('a fresh motor reading shows the steps without guessing the physical pair',async({page})=>{
  await useMesh(page);
  await connect(page,{eeprom:{__layout:10003,'1ma':0,'1sa':0.45,'1mi':8,'1tr':1.25,'1pm':2,xam:1,xvm:800}});
  await page.locator('.bs-room [data-place=motor1]').click();
  const panel=page.locator('.bs-panel');
  const button=(name:string)=>panel.getByRole('button',{name,exact:true});
  await button('Fine settings').click();
  await expect(button('Outside driver')).toHaveAttribute('aria-pressed','true');
  await expect(panel.getByLabel('Outside microsteps')).toHaveValue('');
  await expect(button('1.8°')).toHaveAttribute('aria-pressed','false');
  await expect(button('0.9°')).toHaveAttribute('aria-pressed','false');
  await expect(panel).toContainText('about 6 400 steps per turn');
  await expect(panel).toContainText('about 5 120 steps per mm');
  await expect(panel.locator('.bs-write')).toHaveCount(0);
  await pictures(page,'outside-read');
  const divisor=panel.getByLabel('Outside microsteps');
  await divisor.fill('16');
  await divisor.blur();
  await expect(panel.locator('.bs-write')).toHaveCount(0);
  await button('1.8°').click();
  await expect(divisor).toHaveValue('16');
  await expect(panel).toContainText('2 560 steps per mm');
});

test('a rounded step angle is only an estimate and cannot suppress a typed 1/256', async ({page}) => {
  await useMesh(page);
  await connect(page,{eeprom:{__layout:10003,'1ma':0,'1sa':0.028,'1mi':8,'1tr':1.25,'1pm':2,xam:1,xvm:800}});
  await page.locator('.bs-room [data-place=motor1]').click();
  const panel=page.locator('.bs-panel');
  const button=(name:string)=>panel.getByRole('button',{name,exact:true});
  await button('Fine settings').click();
  await expect(panel).toContainText('can reach about 32 mm/min');
  await expect(panel).toContainText('about 102 900 steps per turn');
  const divisor=panel.getByLabel('Outside microsteps');
  await expect(divisor).toHaveValue('');
  await pictures(page,'rounded-angle');
  await button('0.9°').click();
  await divisor.fill('256');
  await divisor.blur();
  await expect(panel).toContainText('81 920 steps per mm');
  await button('Write 1 change').click();
  await expect(page.locator('.bs-review [data-pending-key="1sa"]')).toContainText('0.028° → 0.028125°');
});

test('Advanced also keeps an explicitly typed angle within one printed step', async ({page}) => {
  await connect(page, {eeprom:{__layout:10003,'1ma':0,'1sa':0.028,'1mi':8,'1tr':1.25,'1pm':2,xam:1,xvm:800}});
  await page.locator('[data-action="ui-level-advanced"]').click();
  await page.locator('[data-board-tab=motors]').click();
  const field = page.locator('#board-pane-motors [data-setting-control="1sa"] input');
  await expect(field).toHaveValue('0.028');
  await field.focus();
  await field.blur();
  await expect(page.locator('[data-region=pending-bar]')).toHaveCount(0);
  await field.fill('0.0281');
  await field.press('Backspace');
  await field.blur();
  await expect(page.locator('[data-region=pending-bar]')).toHaveCount(0);
  await field.fill('0.028125');
  await field.blur();
  await expect(page.locator('[data-region=pending-bar] [data-pending-count]')).toHaveText('1 change pending');
});
