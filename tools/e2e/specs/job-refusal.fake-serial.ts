import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, open, phase, start, zigzag } from './jobFlow.ts';

const board = { build:{fb:450.07,fv:0.97,hv:8,layout:10003}, eeprom:{__layout:10003,p1csh:12000} };
const screens = [[1280,800],[1280,700],[760,1024],[390,844]] as const;
async function controls(page:Page) {
  return page.locator('.job-work-panel').evaluate(panel=>Array.from(panel.querySelectorAll(
    '[data-machine-control="job-pause"],[data-machine-control="job-stop"],[data-machine-control="resume"]'
  )).filter(el=>el.getClientRects().length).map(el=>{
    const {x,y,width,height}=el.getBoundingClientRect();
    return [x,y,width,height];
  }));
}

for (const [word,stop] of [['M0','programStop'],['T2 M6','toolChange']] as const) test('a refused Resume leaves Pause, Stop job and Resume in place at '+stop,async({page})=>{
  test.setTimeout(90000);
  const worker=await connect(page,board);
  await open(page,zigzag(6,[word,'G1 X9 F800','G1 X0'],['M3 S8000']));
  await start(page);
  await expect.poll(()=>phase(worker),{timeout:40000}).toBe(stop);
  const panel=page.locator('.job-work-panel');
  const resume=panel.locator('[data-machine-control=resume]');
  await expect(resume).toBeVisible();
  const before:number[][][]=[];
  for(const [width,height] of screens){
    await page.setViewportSize({width,height});
    await resume.scrollIntoViewIfNeeded();
    const boxes=await controls(page);
    expect(boxes).toHaveLength(3);
    before.push(boxes);
  }
  // A real feed override occupies the controller when Resume is pressed.
  if(stop==='toolChange'){
    await resume.click();
    await page.locator('[data-safety=C34] [data-action=motion-confirm]').click();
  } else {
    await panel.evaluate(el=>{
      const feed=document.querySelector('[data-override=feed]')!;
      [...feed.querySelectorAll('button')].at(-1)!.click();
      el.querySelector<HTMLButtonElement>('[data-machine-control=resume]')!.click();
    });
  }
  await expect(panel.locator('.unavailable:visible').first()).toContainText(stop==='toolChange'?'spindle':'still answering');
  for(const [width,height] of screens){
    await page.setViewportSize({width,height});
    await resume.scrollIntoViewIfNeeded();
    expect.soft(await controls(page),width+'x'+height).toEqual(before.shift());
  }
});

test('Start stays in place behind a screen lock refusal',async({page})=>{
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'wakeLock',{value:{request:async()=>{throw new Error('denied');}}});
  });
  const worker=await connect(page);
  await open(page,zigzag(10));
  const button=page.locator('[data-action=start-job]');
  const tick=page.locator('[data-job=confirm-start-box]');
  if(await tick.count()) await tick.check();
  const before=[];
  for(const [width,height] of screens){
    await page.setViewportSize({width,height});
    await button.scrollIntoViewIfNeeded();
    before.push(await button.boundingBox());
  }
  await start(page);
  await expect(page.getByText('Could not keep the screen awake. Try Start again.')).toBeVisible();
  expect(await phase(worker)).toBe('ready');
  for(const [width,height] of screens){
    await page.setViewportSize({width,height});
    await button.scrollIntoViewIfNeeded();
    expect.soft(await button.boundingBox(),width+'x'+height).toEqual(before.shift());
  }
});
