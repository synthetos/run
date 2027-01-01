/**
 * Z zero set with the tool still at the top (walk of 2026-12-31): Check, Run and the Zero step say what to do, and
 * the tick and the usual sentence come back on their own once Z is set lower.
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { machineWorker, motion, request } from './machineWorker.ts';
import { PORT, session } from './jobFlow.ts';

const WORDS = 'Z zero is too high. Lower the tool to the stock and set Z again.';
const SET = 'Work zero set here. X 0.000 · Y 0.000 · Z 0.000';
const SQUARE = ['G21 G90 G17', 'G0 Z5', 'G0 X0 Y0', 'G1 Z-1 F200', 'G1 X20 F900', 'G1 Y20', 'G1 X0', 'G1 Y0', 'G0 Z5', 'M30'].join('\n');

/** A board with homing switches on X, Y and Z and 60 mm of Z travel, homed, with the file open. */
async function homed(page: Page, text = SQUARE): Promise<Worker> {
  await page.setViewportSize({ width: 1280, height: 800 });
  const worker = await machineWorker(page);
  await worker.evaluate(() => {
    const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: unknown[]; next?: unknown } };
    scope.__RUN_FAKE_SERIAL__ ??= { ports: [] };
    scope.__RUN_FAKE_SERIAL__.next = { eeprom: {
      __layout: 10003, xsn: 1, xsv: 1500, xtm: 100, ysn: 1, ysv: 1500, ytm: 100, zsx: 1, zsv: 1500, ztm: 60, aam: 3,
    } };
  });
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).base, { timeout: 10_000 }).toBe('IDLE_UNHOMED');
  await expect.poll(async () => (await session(worker)).reports.phase, { timeout: 10_000 }).toBe('done');
  await page.locator('[data-job-step="file"]').click();
  await page.locator('[data-region="job"] [data-preview="file"]').setInputFiles({ name: 'square.nc', mimeType: 'text/plain', buffer: Buffer.from(text) });
  // Home is refused until the board's settings are read and while the file is checked.
  await expect.poll(async () => {
    const { job, values } = await session(worker) as unknown as { job: { phase: string } | null; values: Record<string, { status: number } | undefined> };
    return [job?.phase, ...['x', 'y', 'z'].map(axis => values[axis]?.status)];
  }, { timeout: 15_000 }).toEqual(['ready', 0, 0, 0]);
  const reply = await motion(worker, { op: 'home', axes: ['x', 'y', 'z'] });
  expect(reply, reply.message).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).base, { timeout: 30_000 }).toBe('IDLE_HOMED');
  // Then the file is checked again, and a move waits for it.
  await expect.poll(async () => (await session(worker)).job?.phase, { timeout: 15_000 }).toMatch(/^(ready|blocked)$/);
  return worker;
}

const machineZ = async (worker: Worker) => (await session(worker) as unknown as { live: { mpo: { z: number } } }).live.mpo.z;

test('a Z zero set at the top leads back to Zero, and a lower one brings the tick', async ({ page }) => {
  test.setTimeout(90_000);
  const worker = await homed(page);
  const step = (id: string) => page.locator(`[data-job-step="${id}"]`);
  const card = page.locator('[data-job-panel="zero"]');

  await step('zero').click();
  await page.getByRole('button', { name: 'Set X, Y and Z work zero here', exact: true }).click();
  await expect(card.locator('[data-place="machine-zero"]')).toHaveText(WORDS);
  await expect(step('zero')).toHaveAttribute('data-state', 'needs');
  // The next press is Zero, not Next (WK-6).
  const next = page.locator('[data-action="job-step-next"]');
  await expect(next).not.toHaveClass(/primary/);
  await expect(next).toBeEnabled();

  await step('check').click();
  const verdict = page.locator('[data-preview="summary"] [data-check="verdict"]');
  await expect(verdict).toContainText(WORDS);
  await verdict.getByRole('button', { name: 'Go to Zero', exact: true }).click();
  await expect(card).toBeVisible();

  await step('run').click();
  const file = page.locator('[data-ready-item="file"]');
  await expect(file).toHaveAttribute('data-mark', 'blocked');
  await expect(file).toContainText(WORDS);
  await expect(page.locator('[data-action="start-job"]')).toBeDisabled();
  await file.getByRole('button', { name: 'Go to Zero', exact: true }).click();
  await expect(card.locator('[data-place="machine-zero"]')).toHaveText(WORDS);

  const top = await machineZ(worker);
  expect(await motion(worker, { op: 'jog', axes: { z: -1 }, distanceMm: 30, feed: 1000 })).toMatchObject({ ok: true });
  await expect.poll(() => machineZ(worker), { timeout: 15_000 }).toBeCloseTo(top - 30, 2);
  await expect.poll(async () => (await session(worker) as unknown as { motion: unknown }).motion).toBeNull();
  await page.getByRole('button', { name: 'Set Z work zero here', exact: true }).click();

  await expect(card.locator('[data-place="machine-zero"]')).toHaveText(SET);
  await expect(next).toHaveClass(/primary/);
  await step('check').click();
  await expect(step('zero')).toHaveAttribute('data-state', 'done');
  await expect(page.locator('[data-preview="summary"]')).not.toContainText('too high');
  await step('run').click();
  await expect(file).toHaveAttribute('data-mark', 'done');
});

test('a second system that was never zeroed: the travel block names it, and its button leads there (WK-1)', async ({ page }) => {
  test.setTimeout(90_000);
  const cut = ['G0 Z5', 'G0 X0 Y0', 'G1 Z-1 F200', 'G1 X20 F900', 'G0 Z5'];
  const worker = await homed(page, ['G21 G90 G17 G54', ...cut, 'G55', ...cut, 'M30'].join('\n'));
  const top = await machineZ(worker);
  expect(await motion(worker, { op: 'jog', axes: { z: -1 }, distanceMm: 30, feed: 1000 })).toMatchObject({ ok: true });
  await expect.poll(() => machineZ(worker), { timeout: 15_000 }).toBeCloseTo(top - 30, 2);
  await expect.poll(async () => (await session(worker) as unknown as { motion: unknown }).motion).toBeNull();
  await page.locator('[data-job-step="zero"]').click();
  await page.getByRole('button', { name: 'Set X, Y and Z work zero here', exact: true }).click();
  await expect(page.locator('[data-action="zero-select"]')).toHaveText('Select G55 first');

  await page.locator('[data-job-step="run"]').click();
  const file = page.locator('[data-ready-item="file"]');
  await expect(file).toHaveAttribute('data-mark', 'blocked');
  await expect(file).toContainText(/Line \d+ \(G55\): /);
  await file.getByRole('button', { name: 'Go to Zero', exact: true }).click();
  await expect(page.locator('[data-action="zero-select"]')).toBeVisible();
});
