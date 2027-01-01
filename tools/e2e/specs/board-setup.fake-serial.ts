import { connect as jobBoard, open, zigzag } from "./jobFlow.ts";
import type { Page, Worker } from '@playwright/test';
import { buttonContrast } from './buttonContrast.ts';
import { test,expect } from './fixtures.ts';
import { connect } from './boardSetup.ts';

// Run against apps/web/test/setupPreview.mjs until the Setup tab is live.
test.skip(!process.env['SETUP_PREVIEW'], 'Separate Setup preview build');

async function capture(page:Page,state:string) {
  const dir = process.env['BOARD_PROOF'];
  if (!dir) return;
  for (const [width,height] of [[1280,800],[1280,700],[390,844]] as const) {
    await page.setViewportSize({width,height});
    for (const colorScheme of ['dark','light'] as const) {
      await page.emulateMedia({colorScheme});
      await page.evaluate(()=>document.fonts.ready.then(()=>true));
      if (state==='blocked') await page.locator('.bs-foot').scrollIntoViewIfNeeded();
      await page.screenshot({animations:'disabled',path:dir+'/'+state+'-'+width+'x'+height+'-'+colorScheme+'.png'});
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
