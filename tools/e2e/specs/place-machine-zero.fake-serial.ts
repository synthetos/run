/** Only a work zero confirmed during this job can replace its plan (H73). */
import type { Page, Worker } from '@playwright/test';
import { ownTools } from './ownTools.ts';
import { expect, test } from './fixtures.ts';
import { machineWorker, motion, request } from './machineWorker.ts';
import { PORT, session, startQuestion, zigzag } from './jobFlow.ts';

/** Every write to the simulated board, as text (as motion.fake-serial.ts reads them). */
function writes(worker: Worker): Promise<string[]> {
  return worker.evaluate(() => {
    interface Entry {
      readonly kind: string;
      readonly data: Uint8Array;
    }
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: { endpoint: { transcript: { entries(): readonly Entry[] } } }[] } }).__RUN_FAKE_SERIAL__;
    return (registry?.ports.at(-1)?.endpoint.transcript.entries() ?? []).filter((e) => e.kind === 'host-write').map((e) => String.fromCharCode(...e.data));
  });
}

async function placeJob(page: Page, program: string, switches = false) {
  await page.setViewportSize({ width: 1280, height: 720 });
  const worker = await machineWorker(page);
  if (switches) await worker.evaluate(() => {
    const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: unknown[]; next?: unknown } };
    scope.__RUN_FAKE_SERIAL__ ??= { ports: [] };
    scope.__RUN_FAKE_SERIAL__.next = { eeprom: {
      __layout: 10003, xsn: 1, xsv: 1500, xtm: 100, ysn: 1, ysv: 1500, ytm: 100, zsx: 1, zsv: 1500, ztm: 10, aam: 3,
    } };
  });
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).base, { timeout: 10_000 }).toBe('IDLE_UNHOMED');
  await page.locator('[data-job-step="run"]').click();
  await page.locator('[data-region="job"] [data-preview="file"]').setInputFiles({ name: 'job.nc', mimeType: 'text/plain', buffer: Buffer.from(program) });
  await expect(page.locator('[data-ready-item="file"]')).toHaveAttribute('data-mark', 'done', { timeout: 15_000 });
  // Not homed: not offered.
  await page.locator('[data-job-step="zero"]').click();
  const place = page.locator('[data-job-panel="zero"]');
  await expect(place.locator('[data-place="zero-source"]')).toHaveCount(0);
  await page.locator('[data-job-step="run"]').click();
  if (switches) {
    // Home is refused until the board's settings are read and while the file is checked.
    await expect.poll(async () => {
      const { job, values } = await session(worker) as unknown as { job: { phase: string } | null; values: Record<string, { status: number } | undefined> };
      return [job?.phase, ...['x', 'y', 'z'].map(axis => values[axis]?.status)];
    }, { timeout: 15_000 }).toEqual(['ready', 0, 0, 0]);
    const reply = await motion(worker, { op: 'home', axes: ['x', 'y', 'z'] });
    expect(reply, reply.message).toMatchObject({ ok: true });
    await expect.poll(async () => (await session(worker)).base, { timeout: 15_000 }).toBe('IDLE_HOMED');
  } else {
    await page.getByRole('button', { name: /Set (the )?machine zero here, without homing/ }).first().click();
    await page.locator('[data-region="home-quick"] button', { hasText: 'Set machine position' }).click();
    await expect(page.locator('[data-homed-by="hand"]').first()).toContainText('Position set by hand');
    expect((await session(worker)).base).toBe('IDLE_UNHOMED');
  }
  await page.locator('[data-job-step="zero"]').click();
  const source = place.locator('[data-place="zero-source"]');
  await expect(source).toHaveCount(0);
  await page.getByRole('button', { name: 'Set X, Y and Z work zero here' }).click();
  await expect(place.locator('[data-place="machine-zero"]')).toHaveText('Work zero set here. X 0.000 · Y 0.000 · Z 0.000');
  const from = (await writes(worker)).length;
  // No point on the stock to pick here, so no "Use …" suggestion.
  await expect(place.locator('[data-action="place-use-fit"]')).toHaveCount(0);
  // The step says where zero is, not the stock point it no longer uses.
  await expect(page.locator('[data-job-step="zero"]')).toContainText('machine’s work zero');
  // The stock point and its offsets step aside; the margins come from the board's zero.
  await expect(place.getByRole('radiogroup', { name: 'Zero point on the stock' })).toHaveCount(0);
  await expect(place.locator('[data-place="margins"]')).toBeVisible();
  await page.locator('[data-job-step="run"]').click();
  // The Run step's list (0.5.14): the work zero matches the plan; the full comparison is the work zero note.
  await expect(page.locator('[data-ready-summary="zero"]')).toHaveText('Matches your plan.');
  await expect(page.locator('[data-note="zero"]')).toContainText('The board’s work zero is where you planned it: the machine’s work zero');
  return { worker, from, source, place };
}

/** The stock in the drawing: its outline in bed millimetres, and its place on the screen. */
async function drawnStock(page: Page) {
  const stock = page.locator('[data-screen="job"] [data-preview="scene-stock"]');
  return { outline: await stock.getAttribute('d'), box: await stock.boundingBox() };
}

test('machine zero never moves the workpiece, and a typed corner does', async ({ page }) => {
  // The SVG drawing keeps the stock in the DOM, where its place can be read.
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = new Proxy(get, {
      apply: (target, canvas, args) => String(args[0]).startsWith('webgl') ? null : Reflect.apply(target, canvas, args),
    });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  const worker = await machineWorker(page);
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).base, { timeout: 10_000 }).toBe('IDLE_UNHOMED');
  await page.locator('[data-job-step="run"]').click();
  await page.locator('[data-region="job"] [data-preview="file"]').setInputFiles({ name: 'job.nc', mimeType: 'text/plain', buffer: Buffer.from(zigzag(24)) });
  await expect(page.locator('[data-ready-item="file"]')).toHaveAttribute('data-mark', 'done', { timeout: 15_000 });
  await expect(page.locator('[data-screen="job"] [data-preview="scene-stock"]')).toBeVisible();
  const machineX = async () => (await session(worker) as unknown as { live: { mpo: { x: number } } }).live.mpo.x;
  const jogAway = async () => {
    const from = await machineX();
    expect(await motion(worker, { op: 'jog', axes: { x: 1 }, distanceMm: 20, feed: 1000 })).toMatchObject({ ok: true });
    await expect.poll(machineX).toBe(from + 20);
    await expect.poll(async () => (await session(worker) as unknown as { motion: unknown }).motion).toBeNull();
  };

  const before = await drawnStock(page);
  await jogAway();
  await page.getByRole('button', { name: /Set (the )?machine zero here, without homing/ }).first().click();
  await page.locator('[data-region="home-quick"] button', { hasText: 'Set machine position' }).click();
  await expect(page.locator('[data-homed-by="hand"]').first()).toContainText('Position set by hand');
  await expect.poll(machineX).toBe(0);
  expect(await drawnStock(page)).toEqual(before);
  // Again, now with the button that no longer asks.
  await jogAway();
  await page.getByRole('button', { name: 'Set X, Y and Z to zero here' }).first().click();
  await expect.poll(machineX).toBe(0);
  expect(await drawnStock(page)).toEqual(before);

  await page.locator('[data-job-step="stock"]').click();
  await page.locator('[aria-controls="job-more-stock"]').click();
  const corner = page.locator('.corner-pair input');
  for (const field of [corner.first(), corner.last()]) {
    await field.fill('100');
    await field.press('Enter');
  }
  // The new job's bed starts at machine 0, 0, so the corner is drawn at the typed numbers (SVG Y points down).
  await expect.poll(async () => (await drawnStock(page)).outline).toMatch(/^M100 -100L/);
  await jogAway();
  await page.getByRole('button', { name: 'Set X, Y and Z to zero here' }).first().click();
  await expect.poll(machineX).toBe(0);
  expect((await drawnStock(page)).outline).toMatch(/^M100 -100L/);
});

for (const key of ['Enter', 'Space']) {
  test(`a matching plan with no warnings starts directly from ${key}`, async ({ page }) => {
    test.setTimeout(90_000);
    await ownTools(page);
    const path = zigzag(24).replace(/([XY])([0-9.]+)/g, (_,axis,n)=>axis+String(Number(n)+5));
    const { worker } = await placeJob(page, path, true);
    await expect(page.locator('[data-ready-item=tool]')).toBeVisible();
    await page.locator('[data-job-step=check]').click();
    await page.getByRole('combobox', {name:'Tool in the spindle'}).selectOption('1');
    await page.locator('[data-job-step=run]').click();
    await expect(page.locator('[data-job="confirm-start"]')).toHaveCount(0);
    const start = page.locator('[data-action="start-job"]');
    // A disabled button takes no focus, and the key would go elsewhere.
    await expect(start).toBeEnabled();
    const bar = page.locator('.ready-bar');
    await expect(bar).toBeVisible();
    await expect(bar.locator('summary')).toHaveText(/^\d+ checks passed$/);
    await expect(page.locator('.job-work-panel')).toBeHidden();
    await start.focus();
    await page.keyboard.press('Shift+Tab');
    await expect(bar.locator('summary')).toBeFocused();
    await expect(bar.locator('[data-ready-summary="zero"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(bar.locator('[data-ready-summary="zero"]')).toBeHidden();
    if (key === 'Enter') await barPictures(page);
    await start.focus();
    await page.keyboard.press(key);
    await expect.poll(async () => (await session(worker)).job?.phase).toBe('running');
    await expect(page.locator('[data-safety="C30"]')).toHaveCount(0);
  });
}

test('manual position matches the plan but still needs unhomed confirmation', async ({ page }) => {
  await placeJob(page, zigzag(24));
  await expect(page.locator('[data-job="confirm-start-box"]')).toBeVisible();
  await expect(page.locator('[data-action="start-job"]')).toBeDisabled();
});

test('a matching work zero is named without C31 when the spindle requires confirmation', async ({ page }) => {
  test.setTimeout(90_000);
  const { worker, from, place } = await placeJob(page, zigzag(4, ['M5'], ['M3 S12000']));
  // The plan is the board's zero, so there is no difference to confirm: the one start tick carries no C31
  // ("the board's work zero"), and the start confirmation's Details have no C31 (OD-28, confirmed).
  await expect(page.locator('[data-job="confirm-start"]')).not.toContainText('the board\'s work zero');
  await expect(page.locator('[data-safety="C31"]')).toHaveCount(0);
  // C30 names the zero in plain words; the board's numbers are under Details, and there is no C31 there.
  await page.locator('[data-job="confirm-start-box"]').check();
  await page.locator('[data-action="start-job"]').click();
  const { dialog, words, cancel } = startQuestion(page);
  await expect(words).toContainText('Work zero: the machine’s work zero (G54).');
  await expect(dialog.locator('[data-safety="W5"], [data-full="attestation"]')).toHaveCount(0);
  await expect(dialog.locator('[data-full="C32"]')).toHaveCount(1);
  await expect(dialog.locator('[data-details]')).toContainText('Work zero on the board: X ');
  await expect(dialog.locator('[data-full="C31"]')).toHaveCount(0);
  await cancel.click();
  await expect(dialog).toHaveCount(0);
  // Nothing that sets a zero was written.
  expect((await writes(worker)).slice(from).filter((w) => /G10|G92|G28\.3/.test(w))).toEqual([]);
  await page.locator('[data-job-step="zero"]').click();
  await page.setViewportSize({width:1280,height:800});
  const dir=process.env['ZERO_PLAN_SHOTS'];
  if (dir) for(const theme of ['light','dark'] as const) {
    await page.emulateMedia({colorScheme:theme});
    await page.evaluate(t => { document.documentElement.dataset['theme']=t; }, theme);
    await page.waitForTimeout(500);
    await page.screenshot({path:dir+'/zero-'+theme+'.png'});
  }
  expect(await page.evaluate(()=>document.documentElement.scrollHeight)).toBeLessThanOrEqual(800);
  expect(await place.evaluate(el=>el.closest('.job-panel-scroll')!.getBoundingClientRect().bottom-el.querySelector('.zero-panel')!.getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(20);
});

test('a confirmed zero without a file still lets the person move stock without writing offsets', async ({page})=>{
  const worker = await machineWorker(page);
  expect(await request(worker,{v:3,kind:'open',port:PORT})).toMatchObject({ok:true});
  await expect.poll(async () => (await session(worker)).base).toBe('IDLE_UNHOMED');
  await page.getByRole('button', { name: /Set (the )?machine zero here, without homing/ }).first().click();
  await page.locator('[data-region="home-quick"] button', { hasText: 'Set machine position' }).click();
  await expect(page.locator('[data-homed-by="hand"]').first()).toBeVisible();
  await page.getByRole('button', { name:'Set X, Y and Z work zero here' }).click();
  await expect.poll(async()=> (await writes(worker)).some(w=>w.startsWith('G10 L20'))).toBe(true);
  await expect.poll(async () => (await session(worker) as unknown as { motion: unknown }).motion).toBeNull();
  await page.locator('[data-job-step="stock"]').click();
  await page.locator('[aria-controls="job-more-stock"]').click();
  const corner = page.locator('.corner-pair input');
  const changes = async () => (await writes(worker)).filter(w => /^G(?:10|28[.]3)/.test(w));
  const before = await changes();
  for (const field of [corner.first(), corner.last()]) {
    await field.fill('100');
    await field.press('Enter');
  }
  await expect(corner.first()).toHaveValue(/^100(?:[.]0+)?$/);
  await expect(corner.last()).toHaveValue(/^100(?:[.]0+)?$/);
  expect(await changes()).toEqual(before);
});

test('an established zero set before opening a file still needs C31', async ({page})=>{
  const worker = await machineWorker(page);
  expect(await request(worker,{v:3,kind:'open',port:PORT})).toMatchObject({ok:true});
  await expect.poll(async () => (await session(worker)).base).toBe('IDLE_UNHOMED');
  await page.getByRole('button', { name: /Set (the )?machine zero here, without homing/ }).first().click();
  await page.locator('[data-region="home-quick"] button', { hasText: 'Set machine position' }).click();
  await expect(page.locator('[data-homed-by="hand"]').first()).toBeVisible();
  await page.getByRole('button', { name:'Set X, Y and Z work zero here' }).click();
  await expect.poll(async()=> (await writes(worker)).some(w=>w.startsWith('G10 L20'))).toBe(true);
  await page.locator('[data-region="job"] [data-preview="file"]').setInputFiles({ name: 'later.nc', mimeType:'text/plain', buffer:Buffer.from(zigzag(10)) });
  await page.locator('[data-job-step="run"]').click();
  const tick = page.locator('[data-job="confirm-start"]');
  await expect(tick).toContainText("the board's work zero");
  await page.getByRole('button',{name:'Set Z work zero here',exact:true}).click();
  // Z alone: the Zero step still leads to the point on the stock.
  await page.locator('[data-job-step="zero"]').click();
  const place = page.locator('[data-job-panel="zero"]');
  await expect(place.locator('[data-place="set-axes"]')).toHaveText('Set on the board: Z.');
  await expect(place).toContainText('Jog the tool to the blue point');
  await page.locator('[data-job-step="run"]').click();
  // The earlier Zero placed the stock only until this file was opened. X and Y are the typed corner again.
  const summary = page.locator('[data-ready-summary="zero"]');
  // The corner is at X 60, Y 50 and the board's zero at X 0, Y 0: 78 mm. With X set here, Y alone is left: 50 mm.
  await expect(summary).toHaveText('78 mm from your plan.');
  await expect(tick).toContainText("the board's work zero");
  await page.getByRole('button',{name:'Set X work zero here',exact:true}).click();
  await expect.poll(async()=> (await writes(worker)).filter(w=>w.startsWith('G10 L20')).length).toBe(3);
  await expect(summary).toHaveText('50 mm from your plan.');
  await expect(tick).toContainText("the board's work zero");
  await page.getByRole('button',{name:'Set Y work zero here',exact:true}).click();
  await expect(summary).toHaveText('Matches your plan.');
  await expect(tick).not.toContainText("the board's work zero");
});

test('an outside offset change needs C31 until another confirmed Zero in Run', async ({page})=>{
  const {worker}=await placeJob(page,zigzag(10));
  const set = async (command:object) => expect(await request(worker,{v:3,kind:'motion',command})).toMatchObject({ok:true});
  await set({op:'jog',axes:{x:1},distanceMm:3,feed:300});
  await expect.poll(async()=> (await session(worker) as unknown as {live:{mpo:{x:number}}}).live.mpo.x).toBe(3);
  await expect.poll(async()=> (await session(worker)).base).toBe('IDLE_UNHOMED');
  await set({op:'setZero',axes:['x']});
  const tick=page.locator('[data-job="confirm-start"]');
  await expect(tick).toContainText("the board's work zero");
  await page.locator('[data-action="ui-level-advanced"]').click();
  await page.locator('[data-tab="zero"]').click();
  await page.getByRole('button',{name:'Set work zero for X here, saved in G54'}).click();
  await expect(page.locator('[data-ready-summary="zero"]')).toHaveText('Matches your plan.');
  await expect(tick).not.toContainText("the board's work zero");
});

async function barPictures(page: Page) {
  const dir = process.env['READY_PROOF'];
  if (!dir) return;
  for (const [width,height] of [[1280,800],[1280,700],[760,1024],[390,844]] as const) {
    await page.setViewportSize({ width, height });
    for (const colorScheme of ['light','dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({ animations:'disabled', path:dir+'/ready-'+width+'-'+height+'-'+colorScheme+'.png' });
    }
  }
}
