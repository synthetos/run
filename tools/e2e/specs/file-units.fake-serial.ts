import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { request } from './machineWorker.ts';
import { connect, phase, start, session } from './jobFlow.ts';

const text = 'G90\nG0 X0 Y0 Z0\nG1 X0.5 Y0.3 F12\nM30\n';

async function load(page: Page, source: string) {
  await page.locator('[data-job-step=file]').click();
  await page.locator('[data-region=job] [data-preview=file]').setInputFiles({
    name: 'size.nc', mimeType: 'text/plain', buffer: Buffer.from(source),
  });
  await expect(page.locator('[data-preview=file-name]')).toHaveText('size.nc');
}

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

test('dismissing the comparison leaves the choice open, then the board runs the inch file', async ({ page }) => {
  const worker = await connect(page);
  await load(page, text);
  const dialog = page.getByRole('dialog', {name: 'This looks like inches'});
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('[data-action=job-step-next]')).toBeDisabled();
  expect(await phase(worker)).toBeUndefined();
  await page.getByRole('button', {name:'Use inches'}).click();
  await expect(page.locator('.unit-size')).toContainText('0.5 × 0.3 in');
  await page.locator('[data-job-step=run]').click();
  await expect(page.locator('[data-ready-item=file]')).toHaveAttribute('data-mark','done');
  const from = (await writes(worker)).length;
  await start(page);
  await expect.poll(() => phase(worker), {timeout: 15000}).toBe('done');
  const sent = (await writes(worker)).slice(from).join('');
  expect(sent).toMatch(/G20\s*\n[\s\S]*F12 G1[\s\S]*G1 X0\.5 Y0\.3/);
});

test('Change rechecks from the original bytes and explicit files never ask', async ({ page }) => {
  await connect(page);
  await load(page,text);
  await page.getByRole('button',{name:'Keep mm'}).click();
  const size = page.locator('.unit-size');
  await expect(size).toContainText('0.5 × 0.3 mm');
  for (const unit of ['in','mm']) {
    await size.getByRole('button',{name:'Change'}).click();
    await expect(size).toContainText('0.5 × 0.3 '+unit);
  }
  await load(page, 'G21\n'+text);
  await expect(page.locator('.unit-size,.unit-modal')).toHaveCount(0);
  await load(page,text.replace('F12','F550'));
  await expect(size).toContainText('0.5 × 0.3 mm');
  await expect(page.locator('.unit-modal')).toHaveCount(0);
});

test('unanswered units leave File open and explain the wait on Run', async ({page}) => {
  await connect(page);
  await load(page,text);
  await page.locator('.unit-modal header button').click();
  await page.locator('[data-job-step=run]').click();
  await expect(page.locator('[data-job-step=file]')).toHaveAttribute('data-state','todo');
  await expect(page.locator('[data-ready-item=file]')).toContainText('This looks like inches');
  await page.locator('[data-job-step=file]').click();
  await page.getByRole('button',{name:'Use inches'}).click();
  await expect(page.locator('[data-action=job-step-next]')).toBeFocused();
  const change = page.locator('.unit-size button');
  await change.click();
  await expect(page.locator('.unit-size')).toContainText('mm');
  await expect(change).toBeFocused();
});

for (const stop of [false,true]) test('Keep mm after an inch job '+(stop?'stopped':'finished'),async ({page})=>{
  const worker=await connect(page);
  await load(page,text);
  await page.getByRole('button',{name:'Use inches'}).click();
  await expect(page.locator('.unit-size')).toContainText('0.3 in');
  await page.locator('[data-job-step=run]').click();
  await expect(page.locator('[data-ready-item=file]')).toHaveAttribute('data-mark','done');
  await start(page);
  const live=async()=> (await session(worker)).live as {unit?:number; pos?:{x?:number}};
  if(stop) {
    await expect.poll(async()=> (await live()).unit).toBe(0);
    expect(await request(worker,{v:3,kind:'intent',intent:'stopJob'})).toMatchObject({ok:true});
  }
  await expect.poll(()=>phase(worker),{timeout:15000}).toBe(stop?'stopped':'done');
  await load(page,text.replace('X0.5','X0.7').replace('F12','F120'));
  await page.getByRole('button',{name:'Keep mm'}).click();
  await page.locator('[data-job-step=run]').click();
  await expect(page.locator('[data-ready-item=file]')).toHaveAttribute('data-mark','done');
  await start(page);
  await expect.poll(()=>phase(worker),{timeout:15000}).toBe('done');
  await expect.poll(async()=> (await live()).unit).toBe(1);
  await expect.poll(async()=> (await live()).pos?.x).toBeCloseTo(0.7);
});

test('Run again keeps the inch program and reopening the original asks again', async ({page})=>{
  const worker=await connect(page);
  await load(page,'%\n'+text+'%\n');
  await page.getByRole('button',{name:'Use inches'}).click();
  await expect(page.locator('.unit-size')).toContainText('0.3 in');
  await page.locator('[data-job-step=run]').click();
  await expect(page.locator('[data-ready-item=file]')).toHaveAttribute('data-mark','done');
  for (const again of [false,true]) {
    if (again) {
      // M30 rereads offsets. Wait for the same recheck as the Run again spec.
      await expect.poll(async () => {
        const s = await session(worker) as unknown as { values: Record<string, {at:number}>; job: {endedAt:number} };
        return (s.values['g59']?.at ?? 0) > s.job.endedAt;
      }).toBe(true);
      await page.locator('[data-action=run-again]').click();
      await expect(page.locator('[data-action=start-job]')).toBeVisible();
    }
    const from=(await writes(worker)).length;
    await start(page);
    await expect.poll(()=>phase(worker)).toMatch(/running|ending|draining/);
    await expect.poll(()=>phase(worker),{timeout:15000}).toBe('done');
    const program=(await writes(worker)).slice(from).join('');
    expect(program).toContain('G20');
    expect(program).not.toContain('%');
  }
  await page.reload();
  await expect(page.locator('.unit-modal')).toBeVisible();
});
