import { connect as jobBoard, open, zigzag } from "./jobFlow.ts";
import type { Page, Worker } from '@playwright/test';
import { buttonContrast } from './buttonContrast.ts';
import { test,expect } from './fixtures.ts';
import { connect, useMesh } from './boardSetup.ts';


async function capture(page:Page,state:string) {
  const dir = process.env['BOARD_PROOF'];
  for (const [width,height] of [[1280,800],[1280,700],[390,844],[390,667],[375,600]] as const) {
    await page.setViewportSize({width,height});
    if (state.startsWith('mesh')) {      await nextFrame(page);      await nextFrame(page);    }
    for (const colorScheme of ['dark','light'] as const) {
      await page.emulateMedia({colorScheme});
      await page.evaluate(()=>document.fonts.ready.then(()=>true));
      if (state==='blocked' && (width>390 || height>740)) await page.locator('.bs-foot').scrollIntoViewIfNeeded();
      if(state!=='no-picture') await checkRoom(page,state,width,height);
      if(dir) {
        const path=dir+'/'+state+'-'+width+'x'+height+'-'+colorScheme;
        await page.screenshot({animations:'disabled',path:path+'.png'});
        if(['motor','pair','refused'].includes(state) && width<=390 && height<=740) {
          const grid=page.locator('.board-view');
          await grid.evaluate(el=>{el.scrollTop=el.scrollHeight;});
          await page.screenshot({animations:'disabled',path:path+'-end.png'});
          await grid.evaluate(el=>{el.scrollTop=0;});
        }
      }
    }
    expect(await page.evaluate(()=>document.body.scrollWidth<=innerWidth)).toBeTruthy();
  }
  await page.setViewportSize({width:1280,height:800});
}
async function writes(worker: Worker) {
  return worker.evaluate(() => {
    type Entry = { kind: string; data: Uint8Array };
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: { endpoint: { transcript: { entries(): Entry[] } } }[] } }).__RUN_FAKE_SERIAL__;
    return registry.ports.at(-1)!.endpoint.transcript.entries().filter(e => e.kind === 'host-write')
      .map(e => new TextDecoder().decode(e.data).trim()).filter(line => !line.includes(':null'));
  });
}

test('motor changes only the draft and opens the existing review',async({page})=>{
  const worker = await connect(page);
  const grid = page.locator('.bs-grid');
  const press = (name:string)=>grid.getByRole('button',{name,exact:true}).click({timeout:4000});
  await expect(grid).toBeVisible();
  await expect(grid.locator('.bs-foot button')).toHaveCount(0);
  await capture(page,'new');
  const before = await writes(worker);
  await press('Motor 1');
  expect(await grid.locator('.bs-drawing .bs-motor').first().evaluate(el=>el.clientWidth)).toBeGreaterThan(36);
  await press('8');
  await expect(grid.getByLabel('Travel for one turn')).toHaveValue('8');
  await capture(page,'motor');
  await press('Fine settings');
  await capture(page,'fine');
  await press('X axis');
  await capture(page,'axis');
  await press('Motor');
  await press('A');
  await capture(page,'turning');
  await press('Y');
  await capture(page,'pair');
  await press('X');
  expect(await writes(worker)).toEqual(before);
  await press('Write 1 change');
  await expect(page.locator('#review-title')).toBeVisible();
  await expect(page.locator('[data-region="pending-review"],.review-panel').first()).toContainText('8');
  expect(await writes(worker)).toEqual(before);
});

test('unknown hardware has no setup terminals', async({page})=>{
  await connect(page,{build:{fb:450.07,fv:0.97,hv:7,layout:10003}});
  await expect(page.locator('.bs-table')).toBeVisible();
  await expect(page.locator('.bs-grid')).toHaveCount(0);
  await expect.poll(()=>page.locator('.bs-table tbody tr').count()).toBeGreaterThan(1);
  await capture(page,'no-picture');
});

test('the last motor can be removed and put back without writing', async({page})=>{
  const worker = await connect(page);
  const grid = page.locator('.bs-grid');
  await expect(grid).toBeVisible();
  const before = await writes(worker);
  const press = (name:string)=>grid.getByRole('button',{name,exact:true}).click({timeout:3500});
  for (let n=1;n<=4;n++) {
    await press('Motor '+n);
    await press('Fine settings');
    await press('Take away');
  }
  await expect(grid.getByText('Add a part')).toBeVisible();
  await capture(page,'empty');
  await press('Motor 4');
  await expect(grid.getByText('What does it move?')).toBeVisible();
  expect(await writes(worker)).toEqual(before);
});

test('a job keeps the settings write blocked with the existing explanation',async({page})=>{
  await jobBoard(page);
  await page.locator('[data-action=ui-level-simple]').click();
  await open(page,zigzag(8));
  await page.locator('[data-job-step=run]').click();
  await page.locator('[data-region="rail"] [data-view="board"]').click();
  await page.locator('.bs-grid').getByRole('button',{name:'Motor 1',exact:true}).click();
  await page.locator('.bs-grid').getByRole('button',{name:'8',exact:true}).click();
  await expect(page.locator('.bs-foot small')).toContainText('A job is loaded. Open Job and press Close.');
  await expect(page.locator('.bs-write')).toBeDisabled();
  await capture(page,'blocked');
  await page.locator('.bs-foot').getByRole('button',{name:'Open Job'}).click();
  await expect(page.locator('.job-view')).toBeVisible();
  const close = page.locator('[data-action=job-close]');
  await expect(close).toBeVisible();
  await close.click();
  await page.locator('[data-region="rail"] [data-view="board"]').click();
  await expect(page.locator('.bs-write')).toBeEnabled();
});

test('two homing ends offer one way out without a board write', async({page})=>{
  const worker = await connect(page,{eeprom:{__layout:10003,xsn:1,xsx:0}});
  const before = await writes(worker);
  const panel = page.locator('.bs-panel');
  await panel.getByRole('button',{name:/Limit switch/}).click();
  await capture(page,'place');
  await panel.getByRole('button',{name:'X max',exact:true}).click();
  await expect(panel.locator('.bs-picks').first().locator('[aria-pressed=true]')).toHaveCount(0);
  await expect(panel.locator('.bs-write')).toHaveCount(0);
  await panel.getByRole('button',{name:'Homing',exact:true}).click();
  await expect(panel.getByRole('button',{name:'Stop homing at X min'})).toHaveCount(1);
  await expect(panel.locator('.bs-issue')).toContainText("X has a homing switch on both ends, so X can't be homed.");
  const below = await panel.locator('.bs-issue').evaluate(issue=>{
    const line = document.createRange();
    line.selectNodeContents(issue.querySelector('div')!.firstChild!);
    return issue.querySelector('button')!.getBoundingClientRect().top >= line.getBoundingClientRect().bottom;
  });
  expect(below).toBe(true);
  await expect(panel.locator('.bs-write')).toBeDisabled();
  await expect(panel.locator('.bs-issue button.primary')).toBeEnabled();
  await capture(page,'refused');
  await panel.getByRole('button',{name:'Stop homing at X min'}).click();
  await expect(panel.locator('.bs-issue')).toHaveCount(0);
  await expect(panel.locator('.bs-write')).toBeEnabled();
  await capture(page,'switch');
  expect(await writes(worker)).toEqual(before);
});

test('probe, spindle and coolant panels leave writes to review',async({page})=>{
  const worker = await connect(page,{eeprom:{__layout:10003,zsn:0}});
  const before = await writes(worker);
  const panel = page.locator('.bs-panel');
  const close = ()=>panel.getByRole('button',{name:'Close',exact:true}).click();
  await panel.getByRole('button',{name:/Probe/}).click();
  await panel.getByRole('button',{name:'Z min',exact:true}).click();
  await expect(panel.locator('.bs-probes')).toBeVisible();
  await capture(page,'probe');
  await close();
  await panel.getByRole('button',{name:/Spindle/}).click();
  await capture(page,'spindle');
  await close();
  await panel.getByRole('button',{name:/Coolant/}).click();
  await expect(panel.locator('[data-coolant-wiring]')).toBeVisible();
  const wiring = panel.locator('[data-coolant-wiring="no-machine"]');
  await expect(wiring.getByRole('radio')).toHaveCount(4);
  await expect(wiring.getByRole('radio').first()).toBeDisabled();
  await capture(page,'coolant');
  const changes = await panel.locator('.bs-write').innerText();
  await wiring.getByRole('button',{name:'Choose a machine'}).click();
  await expect(page.locator('[data-screen="library"]')).toBeVisible();
  await page.goBack();
  await expect(wiring).toBeVisible();
  await expect(panel.locator('.bs-write')).toHaveText(changes);
  await close();
  await panel.getByRole('button',{name:/Probe/}).click();
  await expect(panel.getByRole('button',{name:'Z min'})).toHaveAttribute('aria-pressed','true');
  expect(await writes(worker)).toEqual(before);
});

for (const colorScheme of ['dark','light'] as const) test('Homing label contrast in '+colorScheme,async({page})=>{
  await page.emulateMedia({colorScheme});
  await connect(page,{eeprom:{__layout:10003,xsn:1,xsx:0}});
  const panel = page.locator('.bs-panel');
  const pick = (name:string)=>panel.getByRole('button',{name,exact:true});
  await panel.getByRole('button',{name:/Limit switch/}).click();
  await pick('X max').click();
  const label = pick('Homing');
  const check = async (state:string)=>{
    const {ratio,detail} = await buttonContrast(label);
    expect.soft(ratio,state+' '+detail).toBeGreaterThanOrEqual(4.5);
  };
  await check('normal');
  await label.focus();
  await check('focus');
  await label.hover();
  await expect(label).toHaveCSS('transition-property','border-color');
  await check('hover');
  await page.mouse.down();
  await check('down');
  await page.mouse.up();
  await expect(label).toHaveAttribute('aria-pressed','true');
  await expect(panel.locator('.bs-issue')).toBeVisible();
  await label.hover();
  await label.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
  await check('refused and hovered');

  await page.mouse.move(0,0);
  await label.focus();
  await label.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
  await check('refused and focused');
  await pick('Stop homing at X min').click();
  await check('corrected');
});

async function nextFrame(page:Page) {
  await page.evaluate(()=>new Promise<void>(done=>requestAnimationFrame(()=>done())));
}

test('placing Motor 4 by drag uses the same draft as a press',async({page})=>{
  await useMesh(page);
  const worker=await connect(page,{eeprom:{__layout:10003,xsn:1,ysn:1,zsn:0,zsx:1,asn:1,p1csh:20000}});
  const grid=page.locator('.bs-grid');
  await expect(grid.locator('.bs-room')).toBeVisible();
  const before=await writes(worker);
  const dir=process.env['BOARD_PROOF'];
  async function shot(name:string) {
    if(!dir)return;
    await page.evaluate(()=>document.fonts.ready.then(()=>true));
    for(const [width,height] of [[1280,800],[1280,700],[390,844]] as const){
      await page.setViewportSize({width,height});
      await nextFrame(page);
      await nextFrame(page);
      await page.screenshot({path:dir+'/'+name+'-'+width+'x'+height+'-dark.png',animations:'disabled'});
    }
    await page.setViewportSize({width:1280,height:800});
  }
  await page.emulateMedia({colorScheme:'dark'});
  await expect(grid.locator('[data-kind=motor][data-free=false]')).toHaveCount(4);
  await capture(page,'mesh');
  await expect(grid.locator('[data-place=motor4]')).toBeInViewport();
  const target=grid.locator('[data-place="motor4"]');
  await target.click();
  await capture(page,'mesh-motor');
  await grid.getByRole("button",{name:"Fine settings"}).click();
  await grid.getByRole('button',{name:'Take away'}).click();
  await expect(target).toHaveAttribute('data-free','true');
  const start=grid.locator('[data-part="motor"]');
  await start.hover();
  await page.mouse.down();
  const box=(await target.boundingBox())!;
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2,{steps:8});
  await expect(target).toHaveAttribute('data-over','true');
  await expect(grid.locator('.bs-write')).toBeDisabled();
  await shot('dragging');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(target).toHaveAttribute('data-free','true');
  await expect(grid.locator('.bs-write')).toBeEnabled();
  await start.hover();
  await page.mouse.down();
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2,{steps:6});
  await page.mouse.move(box.x-110,box.y);
  await page.mouse.up();
  await expect(target).toHaveAttribute('data-free','true');
  await start.hover();
  await page.mouse.down();
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2,{steps:6});
  await page.mouse.up();
  await expect(target).toHaveAttribute('data-free','false');
  // Escape still performs the global Pause. No setting or motion command may accompany it.
  const sent=(await writes(worker)).slice(before.length);
  expect(sent).toContain('!');
  expect(sent.filter(line=>line!=='!')).toEqual([]);
});

test('placing Motor 4 without WebGL supports cancellation, dropping and pressing',async({page})=>{
  await page.addInitScript(()=>{
    const native=HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype,'getContext',{value:function(type:string,...args:unknown[]){
      return type==='webgl2'?null:Reflect.apply(native,this,[type,...args]);
    }});
  });
  const worker=await connect(page,{eeprom:{__layout:10003,'4pm':0}});
  const before=await writes(worker);
  const target=page.locator('[data-flat-place=motor4]');
  await expect(target).toBeVisible();
  const start=page.locator('[data-part=motor]');
  const box=(await target.boundingBox())!;
  for(const how of ['escape','lost','second','outside','drop']){
    await start.hover();
    await page.mouse.down();
    await page.mouse.move(box.x+box.width/2,box.y+box.height/2,{steps:6});
    await expect(target,how).toHaveAttribute('data-over','true');
    if(how==='escape') await page.keyboard.press('Escape');
    if(how==='lost') await start.evaluate(b=>b.releasePointerCapture(1));
    if(how==='second') await start.dispatchEvent('pointerdown',{pointerId:20,pointerType:'touch'});
    if(how==='outside') await page.mouse.move(5,5);
    await page.mouse.up();
    if(how!=='drop') await expect(target).toBeVisible();
  }
  await expect(target).toHaveCount(0);
  const write=page.locator('.bs-write');
  await expect(write).toHaveText('Write 1 change');
  await page.locator('.bs-foot').getByText('Discard').click();
  await target.press('Enter');
  await expect(write).toHaveText('Write 1 change');
  // Escape still performs the global Pause. No setting or motion command may accompany it.
  const sent=(await writes(worker)).slice(before.length);
  expect(sent).toContain('!');
  expect(sent.filter(line=>line!=='!')).toEqual([]);
});

test('keyboard placement can choose either free motor without changing the other',async({page})=>{
  const worker=await connect(page,{eeprom:{__layout:10003,'3pm':0,'4pm':0}});
  const before=await writes(worker);
  const grid=page.locator('.bs-grid');
  await grid.locator('[data-part=motor]').press('Enter');
  await expect(grid.locator('.bs-write')).toHaveCount(0);
  await grid.getByRole('button',{name:'Motor 3',exact:true}).press('Enter');
  await expect(grid.locator('.bs-write')).toHaveText('Write 1 change');
  await expect(grid.locator('[data-flat-place=motor4],[data-place=motor4][data-free=true]').first()).toBeVisible();
  expect(await writes(worker)).toEqual(before);
});

test('keyboard follows motor positions then the panel and returns to parts after removal', async({page})=>{
  await connect(page);
  const grid=page.locator('.bs-grid');
  const button=(name:string)=>grid.getByRole('button',{name,exact:true});
  await button('Motor 4').focus();
  for(const n of [3,2,1]){
    await page.keyboard.press('Tab');
    await expect(button('Motor '+n)).toBeFocused();
  }
  await page.keyboard.press('Enter');
  await button('Fine settings').click();
  await button('Take away').press('Enter');
  await expect(grid.locator('[data-part=motor]')).toBeFocused();
  await grid.locator('[data-part=coolant]').focus();
  await page.keyboard.press('Tab');
  await expect(grid.getByRole('link',{name:'All settings'})).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(button('Discard')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(grid.locator('.bs-write')).toBeFocused();
});
async function checkRoom(page:Page,state:string,width:number,height:number) {
  const metrics=await page.locator('.bs-grid').evaluate(grid=>{
    const panel=grid.querySelector('.bs-body')!;
    const last=panel.lastElementChild!.getBoundingClientRect();
    const foot=grid.querySelector('.bs-foot')!.getBoundingClientRect();
    const rail=document.querySelector('[data-region="rail"]')!.getBoundingClientRect();
    return {height:document.documentElement.scrollHeight,foot:foot.bottom,
      nav:rail.top,spare:foot.top-last.bottom-panel.scrollTop};
  });

  if(state==='mesh'){
    const bounds=await page.locator('.bs-room button[data-kind=switch] b').evaluateAll(labels=>{
      const boxes=labels.map(label=>label.getBoundingClientRect());
      return boxes.map(box=>[box.left,box.right] as const);
    });
    for (const [i, box] of bounds.slice(1).entries()) {
      expect(box[0], JSON.stringify(bounds)).toBeGreaterThanOrEqual(bounds[i]![1]);
    }
  }
  if (height===800) {
    expect.soft(metrics.height,state).toBe(height);
    expect.soft(metrics.foot,state).toBeLessThanOrEqual(height);
    expect.soft(metrics.spare,state).toBeGreaterThanOrEqual(20);
  }
  if(width<=390 && height<=740) {
    const grid=page.locator('.board-view');
    const fit=await grid.evaluate(el=>{
      const foot=el.querySelector('.bs-foot')!;
      const body=el.querySelector('.bs-body')!;
      const bounds=el.getBoundingClientRect();
      const saved=el.scrollTop;
      el.scrollTop=0;
      const start=foot.getBoundingClientRect();
      el.scrollTop=el.scrollHeight;
      const end=foot.getBoundingClientRect();
      const last=body.lastElementChild!.getBoundingClientRect();
      const issue=el.querySelector('.bs-issue')?.getBoundingClientRect();
      const room=Math.min(end.top,issue?.top??end.top)-Math.max(bounds.top,body.getBoundingClientRect().top);
      const result={top:bounds.top,room,available:start.top-bounds.top,first:start.bottom,last:end.bottom,clearance:end.top-last.bottom,
        buttons:Array.from(foot.querySelectorAll('button'),button=>button.getBoundingClientRect().top),
        hidden:body.scrollHeight-body.clientHeight,actions:foot.childElementCount};
      el.scrollTop=saved;
      return result;
    });
    const where=state+' at '+width+'×'+height;
    expect.soft(fit.hidden,where).toBeLessThanOrEqual(1);
    expect.soft(fit.clearance,where).toBeGreaterThanOrEqual(0);
    expect.soft(fit.last,where).toBeLessThanOrEqual(metrics.nav);
    if(state==='refused'||state==='pair')expect.soft(fit.room,where).toBeGreaterThanOrEqual(120);
    if(fit.actions) {
      expect.soft(Math.abs(fit.first-fit.last),where).toBeLessThanOrEqual(1);
      for(const y of fit.buttons)expect.soft(y,where).toBeGreaterThanOrEqual(fit.top);
      expect.soft(fit.available,where).toBeGreaterThanOrEqual(44);
    }
  } else if(width===390) {
    expect.soft(metrics.foot,state).toBeLessThanOrEqual(metrics.nav);
    if(state==='mesh'||state==='new'||state==='empty') expect.soft(metrics.spare,state).toBeGreaterThanOrEqual(0);
  }
}

test('Simple can select motors while 3D loads and after both picture requests fail', async ({ page }) => {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const scene = /\/Scene-[^/]+\.js$/;
  const image = /\/tinyg-v8h-top-[^/]+\.webp$/;
  await page.route(scene, async route => {
    await wait;
    await route.abort('internetdisconnected');
  });
  await page.route(image, route => route.abort('internetdisconnected'));
  const loading = page.waitForRequest(scene);
  const missing = page.waitForEvent('requestfailed', request => image.test(request.url()));
  const worker = await connect(page);
  const before = await writes(worker);
  const flat = page.locator('.bs-flat');
  const select = (name: string) => flat.getByRole('button', { name, exact: true });
  const failed = page.waitForEvent('requestfailed', request => scene.test(request.url()));
  try {
    await Promise.all([loading, missing]);
    await select('Motor 1').click();
    await expect(select('Motor 1')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('Travel for one turn')).toBeVisible();
  } finally {
    release();
  }
  await failed;
  await select('Motor 2').click();
  await expect(select('Motor 2')).toHaveAttribute('aria-pressed', 'true');
  await expect(select('Motor 1')).toHaveAttribute('aria-pressed', 'false');
  expect(await writes(worker)).toEqual(before);
});
