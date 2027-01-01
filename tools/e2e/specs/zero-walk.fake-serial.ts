/**
 * What the Zero step says next, in the built app (fake-serial TEST build), from the walk of 2026-12-31: the system of
 * the file before the press, the second zero of a file with two, a file that moves its own zero, the position before
 * the press after a restart, and the ticked step once Z is zeroed at a tool change. With RUN_SCREENSHOTS_DIR set, each
 * of them in both levels at 1280 and 390 px.
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, open, phase, session, start } from './jobFlow.ts';
import { machineWorker, motion } from './machineWorker.ts';
import { openPoweredBoard } from './poweredBoard.ts';

const SHOTS = process.env['RUN_SCREENSHOTS_DIR'];
const CUT = ['G0 Z5', 'G0 X0 Y0', 'G1 Z-1 F300', 'G1 X20 F900', 'G1 Y20', 'G0 Z5'];
const file = (...lines: string[]) => ['G21 G90 G17', ...lines, 'M30', ''].join('\n');
const LEVELS = ['simple', 'advanced'] as const;

const step = (page: Page, id: string) => page.locator(`[data-job-step="${id}"]`);
const card = (page: Page) => page.locator('[data-job-panel="zero"]');
const offer = (page: Page) => page.locator('[data-action="zero-select"]');
const zeroButton = (page: Page, name: string) => page.getByRole('button', { name: `Set ${name} work zero here`, exact: true });
const next = (page: Page) => page.locator('[data-action="job-step-next"]');

/** Both levels and both widths; on the phone the part that changed is brought into view. */
async function shots(page: Page, name: string, part = '[data-job-panel="zero"] .zero-act'): Promise<void> {
  if (SHOTS === undefined) return;
  for (const level of LEVELS) {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator(`[data-action="ui-level-${level}"]`).click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/${name}-${level}-1280.png` });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(part).first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/${name}-${level}-390.png` });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('[data-action="ui-level-simple"]').click();
}

async function opened(page: Page, text: string): Promise<Worker> {
  await page.setViewportSize({ width: 1280, height: 800 });
  const worker = await connect(page);
  await open(page, text, 'part.nc');
  await expect.poll(() => phase(worker), { timeout: 15_000 }).toBe('ready');
  await step(page, 'zero').click();
  return worker;
}

test('a file in G55: the card asks for the system first, as the button does', async ({ page }) => {
  test.setTimeout(90_000);
  await opened(page, file('G55', ...CUT));
  await expect(card(page)).toContainText('Select G55 first. Jog the tool');
  await shots(page, 'g55');
  await offer(page).click();
  await expect(card(page)).not.toContainText('Select G55 first');
  await expect(card(page)).toContainText('Jog the tool');
});

test('a file with two zeros: both are named, the second is offered after the first, and nothing is off for it', async ({ page }) => {
  test.setTimeout(90_000);
  await opened(page, file('G54', ...CUT, 'G55', ...CUT));
  await expect(card(page)).toContainText('The file cuts in G54 and G55. Each has its own zero.');
  await shots(page, 'two-before');
  await zeroButton(page, 'X, Y and Z').click();
  await expect(offer(page)).toHaveText('Select G55 first');
  await expect(next(page)).toBeEnabled();
  await expect(next(page)).not.toHaveClass(/primary/);
  await expect(zeroButton(page, 'X, Y and Z')).toBeEnabled();
  await expect(page.locator('.probe-open')).toBeVisible();
  await shots(page, 'two-offer');
  await offer(page).click();
  await expect(offer(page)).toHaveCount(0);
  await zeroButton(page, 'X, Y and Z').click();
  await expect(card(page)).toContainText('Work zero set here.');
  await expect(next(page)).toHaveClass(/primary/);
  await shots(page, 'two-done');
  await step(page, 'run').click();
  const row = page.locator('[data-ready-item="zero"]');
  await expect(row).toContainText('Can’t compare.');
  await expect(row.getByRole('button')).toHaveCount(0);
});

test('a file that moves its own zero: the press is acknowledged, and Run does not lead back to it', async ({ page }) => {
  test.setTimeout(90_000);
  await opened(page, file('G92 X0 Y0 Z0', ...CUT, 'G92.1'));
  await zeroButton(page, 'X, Y and Z').click();
  await expect(card(page)).toContainText('Work zero set here.');
  await shots(page, 'g92');
  await step(page, 'run').click();
  await expect(page.locator('[data-ready-item="zero"]')).toContainText('Can’t compare.');
  await expect(page.locator('[data-ready-item="zero"]').getByRole('button')).toHaveCount(0);
});

test('after a restart and Later the card leads to Check… first', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  const worker = await machineWorker(page);
  await openPoweredBoard(worker, []);
  await expect.poll(async () => (await session(worker)).reports.phase, { timeout: 15_000 }).toBe('done');
  await worker.evaluate(() => {
    const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__: { devices: { receive(byte: number, overrun: boolean): void }[] } };
    scope.__RUN_FAKE_SERIAL__.devices.at(-1)?.receive(0x18, false);
  });
  await page.getByRole('alertdialog').getByRole('button', { name: 'Acknowledge fault' }).click({ timeout: 20_000 });
  await page.locator('[data-action="unknown-later"]').click({ timeout: 20_000 });
  await step(page, 'zero').click();
  await expect(card(page)).toContainText('Press Check… in Position first.');
  await expect(card(page)).not.toContainText('Jog the tool');
  // Check… is the next press: Next works and is not blue.
  await expect(next(page)).toBeEnabled();
  await expect(next(page)).not.toHaveClass(/primary/);
  const place = await next(page).boundingBox();
  await shots(page, 'restart-later');
  await step(page, 'check').click();
  await expect(next(page)).toHaveClass(/primary/);
  const blue = await next(page).boundingBox();
  // The card is as tall as its step needs, so only the size compares; select-system holds the place within the step.
  expect(place?.height).toBe(blue?.height);
});

test('at a tool change the Z step is ticked once Z is zeroed, and its button is not blue any more', async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await opened(page, file(...CUT, 'T2 M6', ...CUT));
  await zeroButton(page, 'X, Y and Z').click();
  await expect(card(page)).toContainText('Work zero set here.');
  await step(page, 'run').click();
  await start(page);
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('toolChange');
  const done = page.locator('.tool-steps [data-done="true"]');
  await expect(done).toHaveCount(0);
  await expect(zeroButton(page, 'Z')).toHaveClass(/primary/);
  expect(await motion(worker, { op: 'jog', axes: { z: 1 }, distanceMm: 3, feed: 500 })).toMatchObject({ ok: true });
  // The jog's own end, not the button: the page still shows the button on for a moment after the jog was taken.
  await expect.poll(async () => (await session(worker) as unknown as { motion: unknown }).motion, { timeout: 15_000 }).toBeNull();
  await zeroButton(page, 'Z').click();
  await expect(done).toContainText('Zero Z');
  await expect(zeroButton(page, 'Z')).not.toHaveClass(/primary/);
  await shots(page, 'tool-change', '.tool-steps');
});
