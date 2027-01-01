import type {Page} from '@playwright/test';
import {test,expect} from './fixtures.ts';
import {connect,useMesh} from './boardSetup.ts';

test.skip(!process.env['SETUP_PREVIEW'], 'Separate Setup preview build');

async function pictures(page:Page,name:string) {
  const dir=process.env['RUN_VIEW_SHOTS'];
  if(!dir)return;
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
      await page.screenshot({path:dir+'/'+name+'-'+width+'x'+height+'-'+colorScheme+'.png'});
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
  await expect(panel).toContainText('2 560 steps per mm, now 1 280');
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
  await pictures(page,'pitch-inch');
});
