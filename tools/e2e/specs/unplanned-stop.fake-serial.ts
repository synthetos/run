/**
 * A board that holds at an M1 Run did not plan for (SAFETY H36), in the built app (fake-serial TEST build): its
 * optional stop is off at Start and turned on behind Run's back. The job shows as paused at that line, Resume
 * finishes it, and Stop job ends it with the lines behind the M1 dropped.
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, open, phase, session, start, zigzag } from './jobFlow.ts';
import { pressResume } from './resumeJob.ts';

/** More moves than the board can hold, so the M1 is still in Run when the setting changes. */
const MOVES = 60;
const JOB = zigzag(MOVES, ['M1', 'G1 X9 F800', 'G1 X0', 'M5'], ['M3 S12000']);
const M1_LINE = JOB.split('\n').indexOf('M1') + 1;

/** The card of a program stop: the same one an M0 shows. */
const card = (page: Page) => page.locator('[data-job="programStop"]');

/** The board's own value,changed without a byte on the wire. */
async function turnOnOptionalStop(worker: Worker): Promise<void> {
  await worker.evaluate(() => {
    interface Device { settings: { setRam(token: string, value: number): void } }
    const { devices } = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { devices: Device[] } }).__RUN_FAKE_SERIAL__;
    devices.at(-1)!.settings.setRam('os', 1);
  });
}

async function heldAtM1(page: Page): Promise<Worker> {
  test.setTimeout(150_000);
  const worker = await connect(page);
  await open(page, JOB);
  await start(page);
  await expect.poll(async () => (await session(worker)).job?.acked ?? 0, { timeout: 20_000 }).toBeGreaterThan(5);
  expect((await session(worker)).job?.sent ?? MOVES, 'the M1 has not left Run yet').toBeLessThan(M1_LINE);
  await turnOnOptionalStop(worker);
  await expect.poll(() => phase(worker), { timeout: 60_000 }).toBe('programStop');
  // Run did not wait for this stop itself: it had sent lines behind the M1.
  expect((await session(worker)).job?.sent ?? 0).toBeGreaterThan(M1_LINE);
  expect((await session(worker)).base).toBe('PROGRAM_PAUSED');
  await expect(page.locator('[data-region="machine-strip"] [data-strip="state"]')).toHaveText(/^Paused/);
  await expect(page.locator('[data-job="status"]')).toContainText(`line ${M1_LINE}`);
  await expect(page.locator('.job-step-actions').locator('[data-machine-control="resume"]')).toBeEnabled();
  await expect(page.locator('.job-step-actions').locator('[data-machine-control="job-stop"]')).toBeEnabled();
  return worker;
}

test('the job shows as paused at the M1, and Resume finishes it', async ({ page }) => {
  const worker = await heldAtM1(page);
  await pressResume(worker, page.locator('.job-step-actions'));
  await expect(card(page)).toHaveCount(0);
  await expect.poll(() => phase(worker), { timeout: 20_000 }).toBe('done');
});

test('Stop job at the M1 ends the job', async ({ page }) => {
  const worker = await heldAtM1(page);
  await page.locator('.job-step-actions').locator('[data-machine-control="job-stop"]').click();
  await expect.poll(() => phase(worker), { timeout: 15_000 }).toBe('stopped');
  await expect(card(page)).toHaveCount(0);
});
