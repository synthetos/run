/**
 * T-S137 (E). The travel check at the job card (OD-24, owner 2026-11-08: "Block when homed, warn when not"): the
 * simulated board is not homed by a cycle, so a file past its X travel (0..150 mm) is asked about at Start, as a
 * modal with a plain title, the registered C41 under Details, Start anyway and Cancel (owner, 2026-11-09). Not homed
 * as well, C40 and C36 are one answer, C41.
 * With TRAVEL_SHOTS set to a directory, the start check is captured in Simple and Advanced at 1280x720 and 390x844.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, open, phase, session } from './jobFlow.ts';
import { motion } from './machineWorker.ts';

const SHOTS = process.env['TRAVEL_SHOTS'];

async function shots(page: Page, name = 'travel'): Promise<void> {
  if (SHOTS === undefined) return;
  for (const level of ['simple', 'advanced'] as const) {
    await page.locator(`[data-action="ui-level-${level}"]`).click();
    for (const [w, h] of [[1280, 720], [390, 844]] as const) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(300);
      await page.locator('[data-safety~="C40"], [data-safety~="C41"]').first().evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await page.screenshot({ path: `${SHOTS}/${name}-${level}-${w}x${h}.png` });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('[data-action="ui-level-advanced"]').click();
}

test('a file past the X travel on a board not homed: Start asks it as one question (C41, which also answers C36), with Start anyway and Cancel', async ({ page }) => {
  const worker = await connect(page);
  await open(page, 'G21 G90\nG1 X200 F600\nM30\n', 'past-x.nc');
  await expect(page.locator('[data-ready-item="travel"]')).toHaveAttribute('data-mark', 'needs');
  await expect(page.locator('[data-ready-summary="travel"]')).toHaveText('Line 2 goes past X.');
  // The one tick leaves out C36: the travel answer covers it (owner, 2026-11-08: one box when both apply).
  await expect(page.locator('[data-job="confirm-start"]')).not.toContainText('axes checked');
  await page.locator('[data-job="confirm-start-box"]').check();
  await page.locator('[data-action="start-job"]').click();
  const modal = page.locator('[data-safety="C41"]');
  await expect(modal.locator('.choice-title')).toHaveText('This job goes past the X limit.');
  await expect(modal).toContainText("Line 2 moves X to 200 mm. X stops at 150 mm. X isn't homed, so its position may be off.");
  // The registered C41 stays one click away, under Details.
  await expect(modal.locator('[data-full="C41"]')).toHaveText("X isn't homed, so Run can't check its travel and soft limits may not protect it. Line 2: X would reach 200 mm, past its 150 mm limit. I've checked where every axis is and that every move fits.");
  // One dialog: C30's words stand under C41's, and there is one Start (owner, 2026-12-31).
  await expect(modal.locator('[data-safety="C30"]')).toHaveText(/^Start past-x\.nc\? Work zero: .+ \(G54\)\. Spindle: not used\. Keep a hand on the E-stop\.$/);
  await expect(modal.locator('[data-details]')).toHaveCount(1);
  await expect(modal.locator('.motion-confirm-actions button')).toHaveText(['Cancel', 'Start anyway', 'Set work zero first']);
  await expect(modal.locator('[data-action="travel-cancel"]')).toBeFocused();
  await shots(page);
  await modal.locator('[data-action="travel-cancel"]').click();
  await expect(modal).toHaveCount(0);
  expect(await phase(worker)).toBe('ready');
  await page.locator('[data-action="start-job"]').click();
  await modal.locator('[data-action="travel-start"]').click();
  // No second question: the job runs.
  await expect.poll(() => phase(worker)).toMatch(/^(running|ending)$/);
  await expect(page.locator('[role="alertdialog"]').filter({ visible: true })).toHaveCount(0);
});

test('once the zero is set here and there is no plan to compare it with, no button leads: Cancel keeps the focus, and Enter starts nothing (WK-3)', async ({ page }) => {
  const worker = await connect(page);
  await open(page, 'G21 G90\nG1 X200 F600\nM30\n', 'past-x.nc');
  await page.locator('[data-job-step="zero"]').click();
  await page.getByRole('button', { name: 'Set X, Y and Z work zero here', exact: true }).click();
  await expect.poll(async () => (await session(worker)) as unknown).toMatchObject({ motion: null, notices: { workZeros: { 1: { x: expect.any(Number), y: expect.any(Number), z: expect.any(Number) } } } });
  await page.locator('[data-job-step="run"]').click();
  await expect(page.locator('[data-ready-item="travel"]')).toHaveAttribute('data-mark', 'needs', { timeout: 15_000 });
  await page.locator('[data-job="confirm-start-box"]').check();
  await page.locator('[data-action="start-job"]').click();
  const modal = page.locator('[data-safety="C41"]');
  await expect(modal.locator('.motion-confirm-actions button')).toHaveText(['Cancel', 'Start anyway']);
  await expect(modal.locator('button.primary')).toHaveCount(0);
  await expect(modal).not.toContainText('where you planned it');
  await expect(modal.locator('[data-action="travel-cancel"]')).toBeFocused();
  await shots(page, 'no-lead');
  await modal.locator('[data-action="travel-cancel"]').focus();
  await page.keyboard.press('Enter');
  await expect(modal).toHaveCount(0);
  expect(await phase(worker)).toBe('ready');
});

test('an axis that can be homed, and no plan to compare the zero with: Home X leads, and Cancel keeps the focus (WK-3)', async ({ page }) => {
  const worker = await connect(page, { eeprom: { __layout: 10003, xsx: 1, xsv: 1500 } });
  // Home is offered once the board's settings are read.
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await expect(page.locator('.sec-home button', { hasText: /^Home all$/ })).toBeEnabled({ timeout: 15_000 });
  await open(page, 'G21 G90\nG1 X200 F600\nM30\n', 'past-x.nc');
  await page.locator('[data-job="confirm-start-box"]').check();
  await page.locator('[data-action="start-job"]').click();
  const modal = page.locator('[data-safety="C41"]');
  // The main button stands on the right, as in the other cases.
  await expect(modal.locator('.motion-confirm-actions button')).toHaveText(['Cancel', 'Start anyway', 'Home X']);
  await expect(modal.locator('button.primary')).toHaveText('Home X');
  await expect(modal).not.toContainText('where you planned it');
  await expect(modal.locator('[data-action="travel-cancel"]')).toBeFocused();
  await shots(page, 'home-lead');
  await modal.locator('[data-action="travel-home"]').click();
  // Home asks its own question, as everywhere; nothing moves before it is answered.
  await expect(page.locator('[data-safety="C4"]').first()).toBeVisible();
  expect((await session(worker)).base).toBe('IDLE_UNHOMED');
});

test('a jog after the file was opened: Start asks with the travel as it is now, and Start anyway starts the job (SR-1)', async ({ page }) => {
  const worker = await connect(page);
  await open(page, 'G21 G90\nG1 Y5 F600\nG1 X5\nM30\n', 'after-jog.nc');
  await expect(page.locator('[data-ready-item="travel"]')).toHaveAttribute('data-mark', 'done');
  expect(await motion(worker, { op: 'jog', axes: { x: -1 }, distanceMm: 2, feed: 600 })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).base).toBe('IDLE_UNHOMED');
  const button = page.locator('[data-action="start-job"]');
  await page.locator('[data-job="confirm-start-box"]').check();
  await expect(button).toBeEnabled();
  await button.click();
  // Before the check, C30 alone. The check at Start then finds the move past X.
  await page.locator('[data-safety="C30"] [data-action="motion-confirm"]').click();
  const modal = page.locator('[data-safety="C41"]');
  await expect(modal).toContainText("Line 2 moves X to -2 mm. X stops at 0 mm. X isn't homed, so its position may be off.");
  await expect(modal.locator('[data-safety="C30"]')).toContainText('Start after-jog.nc?');
  expect(await phase(worker)).toBe('failed');
  // The new finding took the first answers back: the tick is asked again, here, before Start anyway.
  const anyway = modal.locator('[data-action="travel-start"]');
  await expect(anyway).toBeDisabled();
  await shots(page, 'after-jog');
  // The question says it all: the card behind it says "did not start" only after Cancel.
  await expect(page.locator('[data-job="message"]')).toHaveCount(0);
  await modal.locator('[data-job="confirm-start-box"]').check();
  await anyway.click();
  await expect(modal).toHaveCount(0);
  await expect.poll(() => phase(worker), { timeout: 15_000 }).toBe('done');
});
