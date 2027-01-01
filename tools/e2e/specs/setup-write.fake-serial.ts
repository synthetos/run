import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect } from './boardSetup.ts';

test.skip(!process.env['SETUP_PREVIEW'], 'Separate Setup preview build');

async function values(worker:Worker) {
  return worker.evaluate(()=>{
    type Device = { settings:{eeprom:Record<string,number>} };
    const sim = (globalThis as unknown as {__RUN_FAKE_SERIAL__:{ports:{endpoint:{device:Device}}[]}}).__RUN_FAKE_SERIAL__;
    const settings = sim.ports.at(-1)!.endpoint.device.settings.eeprom;
    return [settings['1tr'],settings['2tr'],settings['xsx']];
  });
}

async function proof(page:Page,state:string) {
  const dir = process.env['SETUP_WRITE_PROOF'];
  if (!dir) return;
  for (const [width,height] of [[390,844],[1280,800]] as const) {
    await page.setViewportSize({width,height});
    for (const colorScheme of ['light','dark'] as const) {
      await page.emulateMedia({colorScheme});
      await page.evaluate(()=>document.fonts.ready.then(()=>true));
      await page.screenshot({animations:'disabled',path:dir+'/'+state+'-'+width+'-'+colorScheme+'.png'});
    }
  }
}

async function confirm(page:Page) {
  await page.locator('[data-action=apply-settings]').click();
  const dialog = page.locator('[data-dialog=apply-confirm]');
  await expect(dialog).toBeVisible();
  const submit = dialog.locator('[data-action=confirm-apply]');
  await expect(dialog.locator('[data-risk-key=xsx]')).toBeVisible();
  await expect(submit).toBeDisabled();
  for (const box of await dialog.getByRole('checkbox').all()) await box.check();
  await expect(submit).toBeDisabled();
  await dialog.locator('#apply-typed').fill('WRITE');
  await submit.click();
}

async function review(page:Page) {
  const worker = await connect(page,{eeprom:{__layout:10003,'1tr':1.25,'2tr':1.25,xsx:0}});
  const before = await values(worker);
  const grid = page.locator('.bs-grid');
  const press = (name:string)=>grid.getByRole('button',{name,exact:true}).click();
  for (const i of [1,2]) {
    await press('Motor '+i);
    await press('8');
    await press('Close');
  }
  const panel = grid.locator('.bs-panel');
  await panel.getByRole('button',{name:/Limit switch/}).click();
  await panel.getByRole('button',{name:'X max',exact:true}).click();
  await panel.getByRole('button',{name:'Limit',exact:true}).click();
  await press('Write 3 changes');
  await expect(grid.locator('[data-source=hand]')).toHaveCount(3);
  expect(await values(worker)).toEqual(before);
  return {worker,before};
}

test('three drafts, confirmed backup and write, verified read-back, confirmed revert',async({page})=>{
  test.setTimeout(90_000);
  const {worker,before} = await review(page);
  await proof(page,'review');
  const download = page.waitForEvent('download');
  await confirm(page);
  await download;
  await expect(page.locator('[data-apply=done]')).toBeVisible({timeout:20_000});
  await expect(page.locator('[data-step-status=verified]')).toHaveCount(3);
  await proof(page,'done');
  expect(await values(worker)).toEqual([8,8,2]);
  await page.locator('[data-action=revert-settings]').click();
  await expect(page.locator('[data-source=stored]')).toHaveCount(3);
  await confirm(page);
  await expect(page.locator('[data-apply=done][data-apply-mode=revert]')).toBeVisible({timeout:20_000});
  expect(await values(worker)).toEqual(before);
});

test('a link lost while writing cannot show success',async({page})=>{
  const {worker} = await review(page);
  await worker.evaluate(()=>{
    type Link = { device:{eepromWrites:number}; disconnect:(reason:string)=>void };
    const sim = (globalThis as unknown as {__RUN_FAKE_SERIAL__:{ports:{endpoint:Link}[]}}).__RUN_FAKE_SERIAL__;
    const link = sim.ports.at(-1)!.endpoint;
    const before = link.device.eepromWrites;
    const check = setInterval(()=>{
      if (link.device.eepromWrites === before) return;
      clearInterval(check);
      link.disconnect('USB pulled');
    },5);
  });
  await confirm(page);
  await expect(page.locator('[data-apply=failed]')).toBeAttached({timeout:20_000});
  await expect(page.locator('[data-apply=done]')).toHaveCount(0);
});
