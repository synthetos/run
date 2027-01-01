import { motion, request } from './machineWorker.ts';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, open, phase, press, settled, start, zigzag } from './jobFlow.ts';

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

async function room(page: Page, state: string) {
  const card = page.locator('.job-work-panel');
  const { width, height } = page.viewportSize()!;
  const dir = process.env['M_PROOF'];
  if (dir) {
    const refused = await card.locator('.tool-reason:not(:empty),.resume-reason:not(:empty)').count();
    await page.screenshot({ path: dir+'/'+state+'-'+width+'x'+height+'-'+refused+'.png' });
  }
  if (width > 650) {
    const overflow = await card.locator('.job-panel-scroll').evaluate(el => el.scrollHeight - el.clientHeight);
    expect.soft(overflow, state + ' ' + width).toBe(0);
    return;
  }
  const bar = (await page.locator('[data-region=rail]').boundingBox())!.y;
  for (const el of await card.locator('.job-step-actions button:visible,.tool-reason:not(:empty),.resume-reason:not(:empty)').all()) {
    const box = (await el.boundingBox())!;
    expect.soft(box.y, state).toBeGreaterThanOrEqual(0);
    expect.soft(box.y + box.height, state).toBeLessThanOrEqual(bar);
    expect.soft(await el.evaluate(node => node.scrollHeight - node.clientHeight), state).toBeLessThanOrEqual(1);
  }
}

for (const [word,stop] of [['M0','programStop'],['T2 M6','toolChange'],['','breakpoint']] as const) test('a refused Resume leaves Pause, Stop job and Resume in place at '+stop,async({page})=>{
  test.setTimeout(90000);
  const worker=await connect(page,board);
  await open(page,zigzag(6,[word,'G1 X9 F800','G1 X0'],['M3 S8000']));
  if (stop === 'breakpoint') {
    await page.locator('[data-tab=gcode]').click();
    await page.locator('.preview-row[data-line="6"] [data-gcode=breakpoint]').click();
  }
  await start(page);
  await expect.poll(()=>phase(worker),{timeout:40000}).toBe(stop);
  const panel=page.locator('.job-work-panel');
  const resume=panel.locator('[data-machine-control=resume]');
  await expect(resume).toBeVisible();
  await page.locator('[data-tab=gcode]').evaluate(el => (el as HTMLElement).click());
  const before:number[][][]=[];
  for(const [width,height] of screens){
    await page.setViewportSize({width,height});
    await room(page, stop);
    const boxes=await controls(page);
    expect(boxes).toHaveLength(3);
    before.push(boxes);
  }
  await settled(resume,1100);
  if(stop==='toolChange'){
    // A jog still moves the machine when Resume is pressed.
    expect(await motion(worker,{op:'jog',axes:{z:1},distanceMm:3,feed:60})).toMatchObject({ok:true});
    await resume.evaluate(el=>{(el as HTMLElement).click();});
    await expect(panel.locator('.tool-reason')).toHaveText('Resume is only for a held or paused job started in this session.');
    await expect(resume).toBeEnabled();
  } else {
    // A real feed override occupies the controller when Resume is pressed.
    await panel.evaluate(el=>{
      const feed=document.querySelector('[data-override=feed]')!;
      [...feed.querySelectorAll('button')].at(-1)!.click();
      el.querySelector<HTMLButtonElement>('[data-machine-control=resume]')!.click();
    });
    await expect(panel.locator('.unavailable:visible').first()).toContainText('still answering');
  }
  for(const [width,height] of screens){
    await page.setViewportSize({width,height});
    await room(page, stop);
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
  if(await tick.count()) await (await settled(tick)).check();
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

test('G-code yields to running, paused and refused cards on laptops and tablets', async ({page}) => {
  const worker = await connect(page, board);
  await open(page, zigzag(100));
  await worker.evaluate(() => {
    type Device = { injectRefusal(match: RegExp, status: number): void };
    const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__: { devices: Device[] } };
    scope.__RUN_FAKE_SERIAL__.devices.at(-1)!.injectRefusal(/^N64 /, 221);
  });
  await start(page);
  for (const state of ['running', 'paused', 'refused']) {
    await expect.poll(() => phase(worker), { timeout: 30000 }).toBe(state);
    await page.locator('[data-tab=gcode]').evaluate(el => (el as HTMLElement).click());
    for (const [width, height] of state === 'refused' ? screens : screens.slice(0, 3)) {
      await page.setViewportSize({ width, height });
      await room(page, state);
    }
    if (state === 'running') await page.locator('.job-step-actions [data-machine-control=job-pause]').click();
    if (state === 'paused') await press(page.locator('[data-machine-control=resume]:visible').first());
  }
});

test('Stop keeps keyboard focus across a program stop, breakpoint and tool change', async ({ page }) => {
  test.setTimeout(90000);
  const worker = await connect(page, board);
  const moves = Array.from({length: 24}, (_, i) => 'G1 X'+ (i % 2 ? 0 : 5) +' F800');
  await open(page, zigzag(34, ['M0', ...moves, ...moves, 'T2 M6', ...moves]));
  await page.locator('[data-tab=gcode]').click();
  await page.locator('#gcode-jump-line').fill('62');
  await page.locator('#gcode-jump-line').press('Enter');
  await page.locator('.preview-row[data-line="62"] [data-gcode=breakpoint]').click();
  await start(page);
  const stop = page.locator('.job-step-actions [data-machine-control=job-stop]');
  await expect.poll(() => phase(worker)).toBe('running');
  await stop.focus();
  for (const state of ['programStop','breakpoint','toolChange']) {
    await expect.poll(() => phase(worker), { timeout: 20000 }).toBe(state);
    await expect.soft(stop).toBeFocused({ timeout: 500 });
    await stop.focus();
    // Resume through the worker so a click on another control cannot take focus.
    await request(worker, {v:3, kind:'job', command:{op:'resume', skip:false, spindleRestart:false}});
    await expect.poll(() => phase(worker), { intervals:[50] }).toBe('running');
    await expect.soft(stop).toBeFocused({ timeout: 500 });
  }
});
