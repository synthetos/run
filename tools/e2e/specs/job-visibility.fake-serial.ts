import { request } from './machineWorker.ts';
import type {Page} from '@playwright/test';
import { expect,test } from './fixtures.ts';
import { connect, open, phase, settled, start, zigzag } from './jobFlow.ts';

const tablets = [[651,800],[760,1024],[1050,800]] as const;
const sizes = [...tablets,[1280,700],[1280,800]] as const;

for(const [width,height] of tablets) {
  for(const [warning,wait] of [['W37','toolChange'],['W38','refused'],['W43','breakpoint']] as const) {
    test(warning+' returns from the jog pad at '+width,async({page})=>{
      const worker=await connect(page);
      await open(page,zigzag(38,['T2 M6','G1 X1 F800']));
      if(wait==='refused') await worker.evaluate(()=>{
        type Device = {injectRefusal(match:RegExp,status:number):void};
        const scope=globalThis as unknown as {__RUN_FAKE_SERIAL__:{devices:Device[]}};
        scope.__RUN_FAKE_SERIAL__.devices.at(-1)!.injectRefusal(/^N36 /,221);
      });
      if(wait==='breakpoint'){
        await page.locator('[data-tab=gcode]').click();
        await page.locator('#gcode-jump-line').fill('36');
        await page.locator('#gcode-jump-line').press('Enter');
        await page.locator('.preview-row[data-line="36"] [data-gcode=breakpoint]').click();
      }
      await page.setViewportSize({width,height});
      await start(page);
      await expect.poll(()=>phase(worker),{intervals:[50]}).toBe('running');
      await page.locator('[data-job-step=check]').click();
      await page.locator('.job-view').evaluate(el=>{el.scrollTop=el.scrollHeight;});
      await expect.poll(()=>phase(worker),{timeout:25000}).toBe(wait);
      await expect(page.locator('.job-work-panel [data-safety='+warning+']')).toBeInViewport({ratio:0.99});
    });
  }
}

async function twoLines(page:Page) {
  await page.locator('[data-tab=gcode]').click();
  const list=page.locator('.dock .preview-list');
  await expect.poll(()=>list.evaluate(el=>el.clientHeight)).toBeGreaterThanOrEqual(44);
}

for(const reason of ['stop','limit'] as const) test('a tall terminal leaves the breakpoint and receipt whole: '+reason,async({page})=>{
  test.setTimeout(80000);
  const worker=await connect(page);
  await open(page,zigzag(100));
  await page.setViewportSize({width:1280,height:800});
  await twoLines(page);
  await page.locator('.preview-row[data-line="9"] [data-gcode=breakpoint]').click();
  await page.locator('[data-tab=terminal]').click();
  await page.locator('.dock-resizer').press('End');
  await start(page);
  await expect.poll(()=>phase(worker),{timeout:20000}).toBe('breakpoint');
  const resume=await settled(page.locator('.job-work-panel [data-machine-control=resume]'));
  const button=await resume.elementHandle();
  for(const [width,height] of sizes){
    await page.setViewportSize({width,height});
    await expect(page.locator('.job-work-panel [data-safety=W43]')).toBeInViewport({ratio:0.99});
  }
  // The same button through every window size, so a press right after a resize is taken (pressGuard.ts).
  expect(await resume.evaluate((now,before)=>now===before,button)).toBe(true);
  await resume.click();
  await expect.poll(()=>phase(worker),{intervals:[50]}).toBe('running');
  if(reason==='stop'){
    expect(await request(worker,{v:3,kind:'intent',intent:'stopJob'})).toMatchObject({ok:true});
  }else await worker.evaluate(()=>{
    const scope=globalThis as unknown as {__RUN_FAKE_SERIAL__:{devices:{injectLimitSwitch(input:number):void}[]}};
    scope.__RUN_FAKE_SERIAL__.devices.at(-1)!.injectLimitSwitch(2);
  });
  await expect.poll(()=>phase(worker),{timeout:15000}).toMatch(/^(failed|stopped)$/);
  for(const [width,height] of sizes){
    await page.setViewportSize({width,height});
    await expect(page.locator('.job-work-panel').getByText(reason==='limit'?/X max limit hit/:/Stopped at line/i).first()).toBeInViewport({ratio:0.99});
  }
  // Close the machine message before using the tabs. Leave the fault latched.
  if(reason==='limit') await page.getByRole('alertdialog',{name:'Machine message'}).getByRole('button',{name:'OK',exact:true}).click();
  await twoLines(page);
});
