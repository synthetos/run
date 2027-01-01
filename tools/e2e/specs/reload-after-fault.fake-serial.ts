/**
 * A job ends in a fault, the fault is acknowledged, and the question about the position is put off. The browser keeps
 * how the board rested (SAFETY §4.6, §5 W6): after a reload "Position is right" is an answer while the board ran on and
 * stands still, and is not one when the board was switched off in between.
 *
 * A reload starts a new simulated board, as if the board had been off. For a board that ran on, the note the page
 * stored gets that new board's place and running time; where the two come from is tested in apps/web restNote.test.ts.
 */
import type { Page, Worker } from '@playwright/test';
import { w6CutJobQuestion, w6Question, w6ReloadQuestion, w6ReloadVerify, w6Verify } from '../../../packages/safety/src/strings.ts';
import { expect, test } from './fixtures.ts';
import { connect, open, session, start, zigzag } from './jobFlow.ts';
import { machineWorker, request } from './machineWorker.ts';
import { openPoweredBoard } from './poweredBoard.ts';

const question = (page: Page) => page.locator('[data-region="unknown-exits"]');
const title = (page: Page) => question(page).locator('#unknown-question-title');
const verify = (page: Page) => question(page).getByRole('button', { name: w6Verify(), exact: true });

/** The board hears nothing and says nothing for a while; the job ends in a fault. */
async function silent(worker: Worker, on: boolean): Promise<void> {
  await worker.evaluate((quiet) => {
    interface Device { receive(byte: number, overrun: boolean): void; heard?: Device['receive']; setReportSuppression(on: boolean): void }
    const device = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { devices: Device[] } }).__RUN_FAKE_SERIAL__.devices.at(-1)!;
    device.setReportSuppression(quiet);
    device.heard ??= device.receive.bind(device);
    device.receive = quiet ? () => undefined : device.heard;
  }, on);
}

/** The fault is acknowledged, the question is put off, and the page is loaded again. */
async function reloaded(page: Page): Promise<Worker> {
  const worker = await connect(page);
  await open(page, zigzag(200));
  await start(page);
  await expect.poll(async () => (await session(worker) as unknown as { job: { acked: number } | null }).job?.acked ?? 0, { timeout: 15_000 }).toBeGreaterThan(10);
  await silent(worker, true);
  const fault = page.getByRole('alertdialog').getByRole('button', { name: 'Acknowledge fault' });
  await expect(fault).toBeVisible({ timeout: 30_000 });
  await silent(worker, false);
  expect(await request(worker, { v: 3, kind: 'intent', intent: 'stopJob' })).toMatchObject({ ok: true });
  // The fault can be acknowledged once the board has been read at rest.
  await expect(async () => {
    if (await fault.isVisible()) await fault.click({ timeout: 1000 });
    await expect(title(page)).toHaveText(w6Question(), { timeout: 3000 });
  }).toPass({ timeout: 40_000 });
  await expect(verify(page)).toBeVisible();
  await expect.poll(async () => (await session(worker)).reports.phase, { timeout: 15_000 }).toBe('done');
  await page.locator('[data-action="unknown-later"]').click();
  return machineWorker(page);
}

/** The stored note, and with `next` another one in its place. */
function note(page: Page, next?: object): Promise<{ up: number; at: number; mpo: Record<string, number> }> {
  return page.evaluate((value) => new Promise((resolve, reject) => {
    const opened = indexedDB.open('device-safety');
    opened.onerror = () => reject(opened.error);
    opened.onsuccess = () => {
      const store = opened.result.transaction('kv', 'readwrite').objectStore('kv');
      const range = IDBKeyRange.bound('interruptedJob#', 'interruptedJob$');
      const key = store.getKey(range);
      const read = store.get(range);
      read.onsuccess = () => {
        if (value !== undefined) store.put(value, key.result!);
        store.transaction.oncomplete = () => { opened.result.close(); resolve(read.result); };
      };
    };
  }), next);
}

test('the board ran on and stands still: the question of every reload, and "Position is right" ends it', async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await reloaded(page);
  const { mpo } = await note(page);
  // The lines take the new board 8 s, 100 ms each; it stands at 0 all the time.
  await note(page, { up: 8, at: Date.now() + 8000, mpo: Object.fromEntries(Object.keys(mpo).map((axis) => [axis, 0])) });
  await openPoweredBoard(worker, Array.from({ length: 80 }, () => 'G90'), {}, true);
  // The words of every reload.
  await expect(title(page)).toHaveText(w6ReloadQuestion(), { timeout: 20_000 });
  await question(page).getByRole('button', { name: w6ReloadVerify(), exact: true }).click();
  await expect(question(page)).toHaveCount(0);
  await expect.poll(async () => (await session(worker)).overlays).toEqual([]);
});

test('the board was off in between: only Home or Set position', async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await reloaded(page);
  expect((await note(page)).up).toBeGreaterThan(5);
  await openPoweredBoard(worker, [], {}, true);
  await expect.poll(async () => (await session(worker)).reports.phase, { timeout: 15_000 }).toBe('done');
  await expect(title(page)).toHaveText(w6CutJobQuestion());
  await expect(verify(page)).toHaveCount(0);
});
