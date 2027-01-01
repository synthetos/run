import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect } from './boardSetup.ts';
import { PORT } from './jobFlow.ts';
import { machineWorker, request } from './machineWorker.ts';

async function capture(page: Page, state: string) {
  const dir = process.env['BOARD_PROOF'];
  if (!dir) return;
  for (const colorScheme of ['dark','light'] as const) {
    await page.emulateMedia({colorScheme});
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await page.screenshot({animations:'disabled',path: dir+'/'+state+'-'+page.viewportSize()!.width+'-'+colorScheme+'.png'});
  }
}

async function writes(worker: Worker) {
  return worker.evaluate(() => {
    type Entry = { kind: string; data: Uint8Array };
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: { endpoint: { transcript: { entries(): Entry[] } } }[] } }).__RUN_FAKE_SERIAL__;
    return registry.ports.at(-1)!.endpoint.transcript.entries().filter(e => e.kind === 'host-write')
      .map(e => new TextDecoder().decode(e.data).trim()).filter(line => !line.includes(':null'));
  });
}

const mobile = {width:390,height:844};
const desktop = {width:1280,height:800};

test('each terminal selects its own card without a machine command', async ({page}) => {
  const worker = await connect(page);
  await page.locator('[data-action=ui-level-advanced]').click();
  const pins = page.locator('[data-pin]');
  await expect(pins).toHaveCount(36);
  const before = await writes(worker);
  await capture(page,'ready');
  const xmin = page.locator('[data-pin="J7.3"]');
  await xmin.hover();
  await expect(page.getByRole('tooltip')).toContainText('Xmin');
  const tooltip = (await page.getByRole('tooltip').boundingBox())!;
  const hit = (await xmin.boundingBox())!;
  expect(tooltip.y).toBeGreaterThan(hit.y+hit.height);
  await capture(page,'hover');
  await page.mouse.move(1,1);
  await page.locator('.bp-label').focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole("button",{name:"Turn in 3D"})).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(pins.first()).toBeFocused();
  await expect(page.getByRole('tooltip')).toContainText('Amax');
  await capture(page,'focus');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-pin-card="J8.6"]')).toBeVisible();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  await expect(page.locator('[data-pin-card="J8.5"]')).toBeVisible();
  for (const pin of await pins.all()) {
    await pin.click();
    await expect(page.locator('[data-pin-card]')).toHaveAttribute('data-pin-card',(await pin.getAttribute('data-pin'))!);
  }
  await page.locator('[data-connector=M2] .bp-driver').click();
  await expect(page.locator('[data-pin-card="M2.1"]')).toBeVisible();
  expect(await writes(worker)).toEqual(before);
  await page.getByRole('button',{name:'Close the pin'}).click();
  await expect(page.locator('[data-pin-card]')).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollHeight)).toBeLessThanOrEqual(800);
  const panel = page.locator('#board-details');
  expect(await panel.evaluate(el => el.clientHeight - el.firstElementChild!.getBoundingClientRect().height)).toBeGreaterThanOrEqual(20);
});

for (const size of [desktop,mobile]) {
  test('select and return, '+size.width, async ({page}) => {
    await connect(page);
    await page.locator('[data-action=ui-level-advanced]').click();
    await page.setViewportSize(size);
    await capture(page,'ready');
    if (size === mobile) {
      const turn = (await page.locator('.bp-turn').boundingBox())!;
      const label = (await page.locator('[data-connector="J6"] text').boundingBox())!;
      expect(label.y).toBeGreaterThanOrEqual(turn.y + turn.height + 2);
    }
    for (const [name,ref] of [['pin','J7.3'],['motor','M2.3'],['power','J1.2']] as const) {
      const pin=page.locator('[data-pin="'+ref+'"]');
      await pin.click();
      await expect(page.locator('[data-pin-card]')).toHaveAttribute('data-pin-card',ref);
      await page.mouse.move(1,1);
      if (name === 'motor') {
        await expect(page.locator('.bp-coils')).toBeVisible();
        await expect(page.locator('[data-motor-facts] dt', {hasText:'Drives'})).toHaveCount(0);
        await expect(page.locator('.bp-explanation')).toBeHidden();
      }
      await capture(page,name);
      if (size===mobile) {
        expect((await pin.boundingBox())!.width).toBeGreaterThanOrEqual(42);
        await page.getByRole('button',{name:'Whole board'}).click();
        await expect(page.locator('[data-pin]')).toHaveCount(36);
      }
    }
  });
}

test('the disconnected example uses no machine settings', async ({page})=>{
  await machineWorker(page);
  await page.locator('[data-action=ui-level-advanced]').click();
  await page.locator('[data-region=rail] [data-view=board]').click();
  await expect(page.getByText('No board connected',{exact:true}).first()).toBeVisible();
  for(const size of [desktop,mobile]) {
    await page.setViewportSize(size);
    await capture(page,'off');
  }
  await page.getByRole('button',{name:'Show the TinyG v8'}).click();
  for(const size of [mobile,desktop]) {
    await page.setViewportSize(size);
    await capture(page,'off-v8');
  }
  await expect(page.locator('.bp-face')).not.toContainText('Motor 2 ·');
  await page.locator('[data-pin="M2.1"]').click();
  const explanation = page.locator('.bp-explanation');
  await expect(page.locator('.bp-coils')).toHaveText('one coilother coil');
  await expect(explanation).toBeHidden();
  const contact = page.locator('.bp-strip button').first();
  await contact.hover();
  await expect(explanation).toContainText('A1 and A2 are one coil');
  await expect(explanation).toBeVisible();
  await page.mouse.move(0,0);
  await contact.focus();
  await expect(explanation).toBeVisible();
  await expect(page.locator('#board-details .facts')).toHaveCount(0);
  await page.locator('.bp-strip button').last().click();
  await expect(page.locator('[data-pin-card="M2.4"]')).toBeVisible();
  await expect(explanation).toBeVisible();
});

test('v7 never shows a v8', async ({page})=>{
  await connect(page,{build:{fb:450.07,fv:0.97,hv:7,layout:10003}});
  await page.locator('[data-action=ui-level-advanced]').click();
  await expect(page.locator('.bp-empty')).toContainText('TinyG v7');
  await expect(page.locator('[data-pin]')).toHaveCount(0);
  for(const size of [desktop,mobile]) {
    await page.setViewportSize(size);
    await capture(page,'v7');
  }
});

test('without the image all terminals still work',async ({page})=>{
  await page.route('**/*tinyg-v8h-top*.webp*',route=>route.abort());
  await connect(page);
  await page.locator('[data-action=ui-level-advanced]').click();
  await expect(page.locator('[data-picture=fallback] [data-pin]')).toHaveCount(36);
  for(const size of [desktop,mobile]) {
    await page.setViewportSize(size);
    await capture(page,'noimage');
  }
  await page.locator('[data-pin="J6.6"]').click();
  await expect(page.locator('[data-pin-card="J6.6"]')).toBeVisible();
});

test('while identifying there is no guess at a picture',async ({page})=>{
  const worker=await machineWorker(page);
  await page.locator('[data-action=ui-level-advanced]').click();
  await page.locator('[data-region=rail] [data-view=board]').click();
  await worker.evaluate(()=>{
    const scope=globalThis as unknown as {__RUN_FAKE_SERIAL__?: {ports: unknown[]; next?:unknown}};
    scope.__RUN_FAKE_SERIAL__ ??= {ports:[]};
    scope.__RUN_FAKE_SERIAL__.next={start:'boot',bootMs:10000};
  });
  expect(await request(worker,{v:3,kind:'open',port:PORT})).toMatchObject({ok:true});
  await expect(page.locator('.board-canvas[role=status]')).toHaveText('Reading the board…');
  await expect(page.locator('[data-pin]')).toHaveCount(0);
  for(const size of [desktop,mobile]) {
    await page.setViewportSize(size);
    await capture(page,'unknown');
  }
});

for (const width of [390,768,820,1000]) {
  test(`zoom and return focus to the terminal at ${width}`,async ({ page }) => {
    await connect(page);
    await page.locator('[data-action=ui-level-advanced]').click();
    await page.setViewportSize({width,height:900});
    const pin = page.locator('[data-pin="M2.1"]');
    await pin.press('Enter');
    await expect(page.locator('.bp-near')).toBeVisible();
    await page.getByRole('button',{name:'Whole board'}).press('Enter');
    await expect(pin).toBeFocused();
    await expect(page.locator('[data-pin]')).toHaveCount(36);
  });
}

for (const exerciseMesh of [false,true]) test('turning the picture keeps the terminal, exercise mesh: '+String(exerciseMesh),async ({page})=>{
  // Chromium CI normally uses SwiftShader. Cover the real shader separately
  // from the unmodified browser's fallback, without a switch in the app.
  if (exerciseMesh) await page.addInitScript(()=>{
    const original = WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter = function(key:number) {
      if (key===this.RENDERER || key===0x9246) return 'Test GPU';
      return original.call(this,key);
    };
  });
  await page.setViewportSize(desktop);
  await connect(page);
  await page.locator('[data-action=ui-level-advanced]').click();
  await page.locator('[data-pin="M2.1"]').click();
  await page.getByRole('button',{name:'Turn in 3D'}).click();
  const unavailable = page.getByText("The 3D board can't be shown in this browser.");
  const canvas = page.locator('.bp-space canvas');
  await expect(unavailable.or(page.locator('.bp-space svg'))).toBeVisible();
  if (exerciseMesh) {
    await expect(canvas).toBeVisible();
    await expect(canvas).toBeFocused();
  }
  if (await unavailable.isVisible()) {
    await expect(canvas).toHaveCount(0);
    await capture(page,'fallback-3d');
  } else {
    await capture(page,'turned');
    const mark = page.locator('.bp-space circle[r="10"]');
    const before = await mark.getAttribute('cx');
    await canvas.press('ArrowLeft');
    await expect(mark).not.toHaveAttribute('cx',before!);
    const context = await canvas.evaluateHandle(el=>(el as HTMLCanvasElement).getContext('webgl2')!);
    await page.getByRole('button',{name:'From above'}).click();
    await expect.poll(()=>context.evaluate(gl=>gl.isContextLost())).toBe(true);
    await context.dispose();
    await expect(page.locator('.bp-unavailable')).toHaveCount(0);
  }
  await expect(page.locator('[data-pin="M2.1"]')).toHaveAttribute('aria-pressed','true');
});

for (const width of [1280,390]) test('power heads at low tilt and fallback clearance '+width,async({page})=>{
  await page.addInitScript(()=>{
    const original = WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter = function(key:number) {
      return key===this.RENDERER || key===0x9246 ? 'Test GPU' : original.call(this,key);
    };
  });
  await connect(page);
  await page.locator('[data-action=ui-level-advanced]').click();
  await page.setViewportSize({width,height:width===390?844:800});
  await page.locator('.bp-turn').click();
  const canvas = page.locator('.bp-space canvas');
  await expect(canvas).toBeFocused();
  // Batch the keys so the software renderer needs only one frame at the target angle.
  await canvas.evaluate(el=>{
    for (let i=0;i<3;i++) el.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp'}));
  });
  const rect = (await canvas.boundingBox())!;
  // Centre of each power screw on the rendered v8h, independent of the picking data.
  const {project,startView} = await import('../../../apps/web/src/workspace/views/board/picture/scene3d.ts');
  const view = {...startView,width:rect.width,height:rect.height,tilt:.59};
  for (const [z,name] of [[550,'GND'],[627,'+Vmot']] as const) {
    const [x,y] = project(view,[720/15.37,13.9,z/15.37]);
    await page.mouse.move(rect.x+x,rect.y+y);
    await expect(page.locator('.bp-space text')).toHaveText(name);
    await page.mouse.click(rect.x+x,rect.y+y);
    await page.mouse.move(1,1);
    await expect(page.locator('.bp-space text')).toHaveText(name);
  }
  await page.mouse.click(rect.x+6,rect.y+rect.height-7);
  await expect(page.locator('.bp-space text')).toHaveText('+Vmot');
  await canvas.press('Shift');
  await capture(page,'power-low');
  await canvas.evaluate(el=>el.dispatchEvent(new Event('webglcontextlost')));
  const notice = page.locator('.bp-unavailable');
  await expect(notice).toBeVisible();
  await expect(notice).toHaveText("The 3D board didn't load.");
  const face = (await page.locator('.bp-face').boundingBox())!;
  expect((await notice.boundingBox())!.y).toBeGreaterThanOrEqual(face.y+face.height-1);
  await capture(page,'unavailable');
});

test('the 3D module waits for the press and a failed load keeps one flat board',async({page})=>{
  const errors: string[] = [];
  page.on('pageerror',error=>errors.push(error.message));
  let requests = 0;
  await page.route('**/Board3D-*.js',async route=>{
    requests++;
    await route.abort('internetdisconnected');
  });
  await connect(page);
  await page.locator('[data-action=ui-level-advanced]').click();
  const pin = page.locator('[data-pin="M2.1"]');
  await pin.click();
  expect(requests).toBe(0);
  await page.getByRole('button',{name:'Turn in 3D'}).click();
  await expect(page.locator('.bp-unavailable')).toBeVisible();
  expect(requests).toBe(1);
  await expect(page.locator('.configure-grid')).toHaveCount(1);
  await expect(pin).toHaveAttribute('aria-pressed','true');
  expect(errors).toEqual([]);
  await expect(page.locator('.bp-unavailable')).toHaveText("The 3D board didn't load.");
});

test('a slow 3D load leaves the flat board usable', async ({ page }) => {
  await page.route('**/Board3D-*.js', async route => {
    await new Promise(resolve => setTimeout(resolve, 2500));
    await route.continue();
  });
  await page.setViewportSize(desktop);
  await connect(page);
  await page.locator('[data-action=ui-level-advanced]').click();
  const pin = page.locator('[data-pin="M2.1"]');
  await page.getByRole('button',{name:'Turn in 3D'}).click();
  const loading = page.getByText('Loading the 3D board…');
  expect(await loading.isVisible()).toBe(false);
  await pin.click({ timeout: 1500 });
  await expect(pin).toHaveAttribute('aria-pressed','true');
  await expect(loading).toBeVisible();
  await expect(pin).toBeVisible();
  await expect(loading).toBeHidden();
  await expect(page.locator('.bp-space svg, .bp-unavailable')).toBeVisible();
});

test('a delayed board leaves focus on the details button',async({page})=>{
  await page.addInitScript(()=>{
    const original=WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter=function(key:number) {
      return key===this.RENDERER || key===0x9246 ? 'Test GPU' : original.call(this,key);
    };
  });
  await page.setViewportSize(desktop);
  await connect(page);
  await page.locator('[data-action=ui-level-advanced]').click();
  await page.locator('[data-pin="M2.1"]').click();
  const change=page.locator('#board-details [data-action="open-motors"]');
  await page.route('**/Board3D-*.js',async route=>{
    await change.focus();
    await route.continue();
  });
  await page.getByRole('button',{name:'Turn in 3D'}).click();
  await expect(page.locator('.bp-space[data-ready=true] canvas')).toBeVisible();
  await expect(change).toBeFocused();
});
