import { connect as jobBoard, open, zigzag } from "./jobFlow.ts";
import type { Page, Worker } from '@playwright/test';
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
  await page.locator('[data-region="rail"] [data-view="board"]').click();
  await page.locator('.bs-grid').getByRole('button',{name:'Motor 1',exact:true}).click();
  await page.locator('.bs-grid').getByRole('button',{name:'8',exact:true}).click();
  await expect(page.locator('.bs-foot small')).toContainText('A job is loaded. Open Job and press Close.');
  await expect(page.locator('.bs-write')).toBeDisabled();
  await capture(page,'blocked');
  await page.locator('.bs-foot').getByRole('button',{name:'Open Job'}).click();
  await expect(page.locator('.job-view')).toBeVisible();
});
