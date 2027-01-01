/**
 * The firmware update in the built app (fake-serial TEST build; SAFETY §4.8
 * as amended 2026-11-03, H79-H89, T-S127). The board is the test kit's
 * flashable board: the xboot model plus the edge-next model running whatever
 * the application section holds. The images are the simulated ones in
 * firmware/sim/ (hardware version 99, simulator only); the page fetches them
 * from /firmware/sim/, which this spec serves from the repository.
 *
 * - A full update across an EEPROM layout change: C6, the backups, the
 *   progress, the reconnect and version check, the required restore, the
 *   switch check, then jog unlocked.
 * - Recovery after USB is pulled mid-flash.
 * - Putting a firmware backup back.
 * - Custom firmware: read-only without trust, approved with it.
 *
 * With RUN_FLASHER_SHOTS set to a directory, screenshots at 1280 × 800 are
 * written there.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { machineWorker, motion, request } from './machineWorker.ts';

import { expectUpdateFits, shot, serveSim, flashableBoard, boardDo, pageWrites, eraseCount, status, connect, openFirmware, firmwarePart, confirmFlash, waitDone } from './flashFixture.ts';

const REPO = resolve(import.meta.dirname, '../../..');

async function checkProgress(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const card = page.locator('[data-region="firmware-update"]');
  await expect(card.locator('[data-action="flash-cancel"]')).toHaveCount(0);
  await expect(card.locator('[data-safety="W11"]')).toBeVisible();
  await expect(card.locator('.fw-ring circle')).toHaveCount(8);
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const level of ['advanced', 'simple'] as const) {
      await page.locator(`[data-action=ui-level-${level}]`).click();
      await expectUpdateFits(page);
      await shot(page, 'update-progress-' + level + '-' + theme);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function selectLayoutUpdate(page: Page) {
  await page.locator('.fw-options > summary').click();
  const release = page.locator('[data-release="sim-edge-next-451.00.hex"]');
  await expect(release).toBeVisible({ timeout: 20_000 });
  await expect(release.locator('[data-release-title]')).toHaveAttribute('title', /new EEPROM layout/);
  await expect(release.locator('[data-action="update-release"]')).toBeEnabled({ timeout: 20_000 });
  await expectUpdateFits(page);
  await shot(page, 'update-panel-changelog');
  await release.locator('[data-action="update-release"]').click();
}

test('a full update across an EEPROM layout change: backups, progress, version check, required restore, switch check, unlocked', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await serveSim(page);
  let worker = await machineWorker(page);
  await flashableBoard(worker, { __layout: 10002, st: 1, zsn: 1, xsx: 1 });
  await connect(page, worker);
  expect((await status(worker)).session.identity?.fb).toBe(450.01);
  await openFirmware(page);
  await page.locator('[data-action="ui-level-advanced"]').click();
  await selectLayoutUpdate(page);
  await expect(page.locator('[data-region="flash-confirm"] [data-safety="W11"]')).toBeVisible();
  await confirmFlash(page);
  await expect(page.locator('[data-region="firmware-update"]')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[data-flash-phase="write"], [data-flash-phase="verify"]')).toBeVisible({ timeout: 90_000 });
  await checkProgress(page);
  await expect(page.locator('[data-post-flash="restoreRequired"]')).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('[data-region="flash-done"]')).toHaveCount(0);
  expect(await eraseCount(worker)).toBe(0);
  expect((await status(worker)).session.identity?.fb).toBe(451);
  // The settings check: the new layout loaded the defaults, so the restore is required and jog is locked.
  await expect(page.locator('[data-safety="W45"]')).toBeVisible();
  const jog = await motion(worker, { op: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 });
  expect(jog.ok).toBe(false);
  await expectUpdateFits(page);
  await shot(page, 'update-restore-required');
  const verify = page.locator('[data-action="post-flash-verify"]');
  if ((await verify.count()) > 0) await verify.click();
  await page.locator('[data-action="restore-after-flash"]').click();
  // The backed-up values are pending changes; Apply asks for its usual confirmation (C5, WRITE for the switch keys).
  const tray = page.locator('[data-region="pending-changes"]');
  await expect(tray.locator('[data-pending-key="st"]')).toBeVisible({ timeout: 20_000 });
  await tray.locator('[data-action="apply-settings"]').click();
  const apply = page.locator('[data-dialog="apply-confirm"]');
  await expect(apply).toBeVisible({ timeout: 20_000 });
  for (const box of await apply.locator('input[type="checkbox"]').all()) await box.check();
  const typed = apply.locator('#apply-typed');
  if ((await typed.count()) > 0) await typed.fill('WRITE');
  await apply.locator('[data-action="confirm-apply"]').click();
  await expect(page.locator('[data-post-flash="switchCheck"]')).toBeVisible({ timeout: 60_000 });
  // H82: explicitly disable only the missing X max home switch. The
  // switch check and backup must survive the next worker's read.
  await page.locator('[data-switch-input="2"] [data-action="not-fitted"]').click();
  await expect(tray.locator('[data-pending-key="xsx"]')).toBeVisible();
  await tray.locator('[data-action="apply-settings"]').click();
  await expect(apply).toBeVisible();
  for (const box of await apply.locator('input[type="checkbox"]').all()) await box.check();
  await typed.fill('WRITE');
  await apply.locator('[data-action="confirm-apply"]').click();
  await expect(page.locator('[data-switch-input="2"]')).toHaveCount(0, { timeout: 60_000 });
  await expect(page.locator('[data-switch-input="5"]')).toBeVisible({ timeout: 30_000 });
  // Reopen the member workspace without carrying worker state across navigation.
  const saved = await worker.evaluate(() => {
    const device = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { board: { device: { memory: Uint8Array; eeprom: Record<string, number> } } } }).__RUN_FAKE_SERIAL__.board.device;
    return { flash: Array.from(device.memory.slice(0, 0x30000)), eeprom: { ...device.eeprom } };
  });
  worker = await machineWorker(page);
  await worker.evaluate(board => {
    (globalThis as unknown as { __RUN_FAKE_SERIAL__: unknown }).__RUN_FAKE_SERIAL__ = { ports: [], flashable: { flash: new Uint8Array(board.flash), eeprom: board.eeprom, id: 'SIM-FLASH-1' } };
  }, saved);
  await connect(page, worker);
  await openFirmware(page);
  await expect(page.locator('[data-post-flash="switchCheck"]')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-safety="W46"]')).toContainText('Check your limit switches. The update changed the switch settings.');
  await expect(page.locator('[data-switch-input="2"]')).toHaveCount(0);
  await expect(page.locator('[data-action="switch-test-done"]')).toBeDisabled();
  await page.locator('[data-action="switch-test-start"]').click();
  await boardDo(worker, 'press', 5);
  await expect(page.locator('[data-switch-input="5"]')).toHaveAttribute('data-seen', /closed|both/, { timeout: 10_000 });
  await boardDo(worker, 'release', 5);
  await expect(page.locator('[data-switch-input="5"]')).toHaveAttribute('data-seen', 'both', { timeout: 10_000 });
  await shot(page, 'switch-check');
  await page.locator('[data-action="switch-test-done"]').click();
  await expect(page.locator('[data-region="post-flash"]')).toHaveCount(0, { timeout: 10_000 });
  // The Backups tab lists the settings backup taken before this update; the Firmware tab its firmware image backup
  // (owner, 2026-11-09: one Firmware tab and one Backups tab).
  await page.locator('[data-board-tab="backups"]').click();
  await expect(page.locator('[data-backup-trigger="before-update"]').first()).toBeVisible();
  await shot(page, 'backups-hub');
  await firmwarePart(page, 'images');
  await expect(page.locator('[data-firmware-backups="1"]')).toBeVisible();
});

test('recovery: USB pulled mid-flash leaves no application; unplug and replug during the countdown, and the same image is flashed', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await serveSim(page);
  const worker = await machineWorker(page);
  await flashableBoard(worker, { __layout: 10002 });
  await connect(page, worker);
  await openFirmware(page);
  const release = page.locator('[data-release="sim-edge-next-450.02.hex"]');
  await expect(release.locator('[data-action="update-release"]')).toBeEnabled({ timeout: 20_000 });
  await release.locator('[data-action="update-release"]').click();
  await confirmFlash(page);
  await expect.poll(() => pageWrites(worker), { timeout: 90_000 }).toBeGreaterThan(30);
  await boardDo(worker, 'pull');
  const card = page.locator('[data-region="flash-recovery"]');
  await expect(card).toBeVisible({ timeout: 30_000 });
  // Pages were written, so the application may be gone: the card says so, and keeps saying so during recovery.
  await expect(card).toContainText('No firmware running');
  await shot(page, 'update-interrupted');
  await page.locator('[data-action="flash-recover"]').click();
  await expect(page.locator('[data-safety="W49"]')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-safety="W49"]')).toContainText("Press Reset on the board now, or switch the board's power off and on.");
  await expect(card).toContainText('No firmware running');
  await shot(page, 'recovery-countdown');
  await boardDo(worker, 'replug');
  await waitDone(page);
  expect((await status(worker)).session.identity?.fb).toBe(450.02);
  expect(await eraseCount(worker)).toBe(0);
  await firmwarePart(page, 'images');
  // The only restorable image came from before the first attempt.
  await expect(page.getByText('Incomplete firmware copy', { exact: true })).toBeVisible();
  await expect(page.locator('[data-action="firmware-download"]')).toHaveCount(2);
  const putBack = page.locator('[data-action="firmware-put-back"]');
  await expect(putBack).toHaveCount(1);
  await shot(page, 'backups-incomplete');
  await expect(putBack.locator('xpath=ancestor::li')).toContainText('450.01');
  await page.locator('[data-board-tab="backups"]').click();
  await expect(page.locator('[data-backup-trigger="before-update"]')).toHaveCount(1);
});

test('put a firmware backup back: the image read before the update returns the board to 450.01', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await serveSim(page);
  const worker = await machineWorker(page);
  await flashableBoard(worker, { __layout: 10002 });
  await connect(page, worker);
  await openFirmware(page);
  const release = page.locator('[data-release="sim-edge-next-450.02.hex"]');
  await expect(release.locator('[data-action="update-release"]')).toBeEnabled({ timeout: 20_000 });
  await release.locator('[data-action="update-release"]').click();
  await confirmFlash(page);
  await waitDone(page);
  expect((await status(worker)).session.identity?.fb).toBe(450.02);
  await expect(page.locator('[data-region="restore-summary"]')).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => (await status(worker)).session.base).toBe('CONNECTED_UNKNOWN');
  await page.locator('[data-region="flash-done"]').locator('[data-action="firmware-go-job"]').click();
  const recovery = page.locator('[data-position="unknown"] [data-region="home-quick"]');
  await expect(recovery.getByRole('button', { name: /Home all configured axes/ })).toBeVisible();
  await expect(recovery.locator('[data-machine-control="home"]').last()).toBeEnabled();
  expect((await status(worker)).session.base).toBe('CONNECTED_UNKNOWN');
  await page.locator('[data-action="unknown-ask"]').click();
  await page.locator('[data-action="unknown-later"]').click();
  await expect(recovery).toBeVisible();
  await openFirmware(page);
  await expect(page.locator('[data-region="flash-done"]')).toHaveCount(0);
  await expect(page.locator('.fw-sheet')).toContainText('Your board is up to date');
  await firmwarePart(page, 'images');
  const putBack = page.locator('[data-action="firmware-put-back"]').first();
  await expect(putBack).toBeEnabled({ timeout: 30_000 });
  await putBack.click();
  await confirmFlash(page);
  await page.locator('[data-board-tab="firmware"]').click();
  await expect(page.locator('[data-region="firmware-update"]')).toBeVisible({ timeout: 60_000 });
  await waitDone(page);
  await expect.poll(async () => (await status(worker)).session.identity?.fb, { timeout: 30_000 }).toBe(450.01);
  // The same board now has the original bytes again. Another attempt saves a second copy.
  await firmwarePart(page, 'images');
  await expect(page.locator('[data-firmware-backups] li')).toHaveCount(2);
  await page.locator('[data-action="firmware-put-back"]').last().click();
  await confirmFlash(page);
  await expect(page.locator('[data-region="flash-done"]')).toHaveCount(0);
  await waitDone(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await firmwarePart(page, 'images');
  const rows = page.locator('[data-firmware-backups] li');
  const remove = page.getByRole('button', { name: 'Delete 2 copies' });
  await expect(remove).toBeVisible();
  await expect(rows).toHaveCount(2);
  await page.locator('[data-action=ui-level-simple]').click();
  await expect(rows.first()).not.toContainText('Taken 2 times');
  await page.locator('[data-action=ui-level-advanced]').click();
  await expect(rows.first()).toContainText('Taken 2 times');
  await shot(page, 'backups-grouped');
  await remove.click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('450.02');
});

test('a renamed release selected as custom still gets the release checklist', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await serveSim(page);
  const worker = await machineWorker(page);
  await flashableBoard(worker, { __layout: 10002 });
  await connect(page, worker);
  await openFirmware(page, 'firmware');
  await firmwarePart(page, 'custom');
  // W47 is shown where the decision is made (the confirmation), not as a permanent banner (OD-9).
  await expect(page.locator('[data-safety="W47"]')).toHaveCount(0);
  const input = page.locator('[data-action="custom-file"]');
  await expect(input).toBeEnabled({ timeout: 20_000 });
  await input.setInputFiles({ name: 'renamed.hex', mimeType: 'text/plain', buffer: readFileSync(join(REPO, 'firmware/sim/sim-edge-next-450.02.hex')) });
  const dialog = page.locator('[data-region="flash-confirm"]');
  await expect(dialog.locator('[data-safety="C6"]')).toBeVisible();
  await expect(dialog.locator('[data-safety="C37"], [data-safety="W47"]')).toHaveCount(0);
  await dialog.locator('[data-action="cancel-flash"]').click();
});

test('custom firmware: labelled unsigned, read-only after the update; trusted on this board it is approved, with the banner', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await serveSim(page);
  const worker = await machineWorker(page);
  await flashableBoard(worker, { __layout: 10002 });
  await connect(page, worker);
  await openFirmware(page, 'firmware');
  await firmwarePart(page, 'custom');
  // W47 is shown where the decision is made (the confirmation), not as a permanent banner (OD-9).
  await expect(page.locator('[data-safety="W47"]')).toHaveCount(0);
  const input = page.locator('[data-action="custom-file"]');
  await expect(input).toBeEnabled({ timeout: 20_000 });
  await input.setInputFiles({ name: 'my-tinyg.hex', mimeType: 'text/plain', buffer: readFileSync(join(REPO, 'firmware/sim/sim-custom-450.90.hex')) });
  await expect(page.locator('[data-region="flash-confirm"] [data-safety="W47"]')).toBeVisible();
  await expect(page.locator('[data-region="flash-confirm"] [data-safety="C37"]')).toBeVisible();
  await confirmFlash(page);
  await page.locator('[data-board-tab="firmware"]').click();
  await waitDone(page);
  const after = await status(worker);
  expect(after.session.identity?.fb).toBe(450.9);
  expect(after.session.overlays).toContain('READ_ONLY');
  // Trust it on this board (C38).
  await expect(page.locator('[data-region="trust-offer"]')).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-action="trust-open"]').click();
  await expect(page.locator('[data-safety="C38"]')).toBeVisible();
  await expect(page.locator('[data-safety="C38"]')).toContainText('you can revoke it in Board → Firmware.');
  await expectUpdateFits(page);
  await shot(page, 'custom-firmware-trust');
  await page.locator('[data-action="trust-confirm"]').click();
  // C38 names where it is revoked: the Firmware tab lists the trusted build with Revoke (its Custom firmware sub-tab).
  await firmwarePart(page, 'custom');
  await expect(page.locator('[data-trusted="1"]')).toBeVisible();
  await expect(page.locator('[data-trusted="1"] [data-action="trust-revoke"]')).toBeVisible();
  // The page sends the trust at Connect; here the spec reconnects the way the page does.
  const trustRecord = await page.evaluate(async () => {
    const open = indexedDB.open('device-safety', 1);
    const db: IDBDatabase = await new Promise((res, rej) => {
      open.onsuccess = () => res(open.result);
      open.onerror = () => rej(open.error);
    });
    const tx = db.transaction('kv', 'readonly').objectStore('kv');
    const keys: IDBValidKey[] = await new Promise((res) => {
      const r = tx.getAllKeys();
      r.onsuccess = () => res(r.result);
    });
    const key = keys.find((k) => typeof k === 'string' && k.startsWith('trust/'));
    const value = await new Promise((res) => {
      const r = db.transaction('kv', 'readonly').objectStore('kv').get(key as IDBValidKey);
      r.onsuccess = () => res(r.result);
    });
    return value as { boardId: string; sha256: string; dialect: string; fb: number; fbs: string | null; name: string };
  });
  expect(await request(worker, { v: 3, kind: 'close' })).toMatchObject({ ok: true });
  await boardDo(worker, 'replug');
  await page.waitForTimeout(6000);
  const { boardId, sha256, dialect, fb, fbs, name } = trustRecord;
  await connect(page, worker, { trusted: [{ boardId, sha256, dialect, fb, fbs, name }] });
  await expect.poll(async () => (await status(worker)).session.classification?.approvalSource, { timeout: 15_000 }).toBe('trusted');
  expect((await status(worker)).session.overlays).not.toContain('READ_ONLY');
  // The update restarted the board: its position is asked about on every connection until it is set, and goes first.
  await expect.poll(async () => (await status(worker)).session.overlays, { timeout: 15_000 }).toEqual(['UNKNOWN']);
  expect(await motion(worker, { op: 'setPosition', axes: ['x', 'y', 'z'] })).toMatchObject({ ok: true });
  await expect(page.locator('[data-region="machine-strip"]')).toContainText('Custom firmware (trusted by you)', { timeout: 15_000 });
  await shot(page, 'custom-firmware-trusted-banner');
});

test('Cancel during the backup waits for the firmware banner and writes no pages', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await serveSim(page);
  const worker = await machineWorker(page);
  await flashableBoard(worker, { __layout: 10002 });
  await connect(page, worker);
  await openFirmware(page);
  await page.locator('[data-release="sim-edge-next-450.02.hex"] [data-action="update-release"]').click();
  await confirmFlash(page);
  await page.locator('[data-flash-phase="backup"] [data-action="flash-cancel"]').click({ timeout: 45_000 });
  const card = page.locator('[data-region="flash-cancelled"]');
  const again = card.getByRole('button', { name: 'Connect' });
  await expect(card).toContainText('The board is starting again.');
  await expect(again).toBeDisabled();
  await shot(page, 'cancel-wait');
  await expect(again).toBeEnabled({ timeout: 18_000 });
  await expect(card).not.toContainText('Reset');
  expect(await pageWrites(worker)).toBe(0);
  await shot(page, 'cancel-connect');
  await again.click();
  // The card uses the normal Connect gate. This public test page has no account.
  const account = page.getByRole("alertdialog").filter({ hasText: "Connecting needs a Synthetos account" });
  await expect(account).toBeVisible();
  await account.getByRole("button", { name: "Close" }).click();
  await connect(page, worker);
  await expect.poll(async () => (await status(worker)).session.identity?.fb, { timeout: 20_000 }).toBe(450.01);
  await expect(card).toHaveCount(0);
});

test('verified write, USB loss on the first identifying byte, then Done after a fresh Connect', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await serveSim(page);
  const worker = await machineWorker(page);
  await flashableBoard(worker, { __layout: 10002 });
  await connect(page, worker);
  await openFirmware(page);
  await worker.evaluate(() => {
    interface Sim {
      device: { state: string; build?: { fb: number }; receive(byte: number, overrun: boolean): void };
      endpoint: { disconnect(reason: string): void };
    }
    const { device, endpoint } = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { board: Sim } }).__RUN_FAKE_SERIAL__.board;
    const receive = device.receive.bind(device);
    device.receive = (byte, overrun) => {
      if (device.state === 'app' && device.build?.fb === 450.02) {
        device.receive = receive;
        endpoint.disconnect('USB pulled during identification');
        return;
      }
      receive(byte, overrun);
    };
  });
  await page.locator('[data-release="sim-edge-next-450.02.hex"] [data-action="update-release"]').click();
  await confirmFlash(page);
  await expect(page.locator('[data-action="flash-reconnect"]')).toBeVisible({ timeout: 110_000 });
  await expect(page.locator('[data-version-check="pending"]')).toContainText('The new firmware started');
  await expect(page.locator('[data-version-check="differs"]')).toHaveCount(0);
  await shot(page, 'update-lost');
  await request(worker, { v: 3, kind: 'intent', intent: 'acknowledgeLost' });
  await expect.poll(async () => (await status(worker)).session.base).toBe('NOT_CONNECTED');
  await worker.evaluate(() => (globalThis as unknown as { __RUN_FAKE_SERIAL__: { board: { endpoint: { reconnect(): void } } } }).__RUN_FAKE_SERIAL__.board.endpoint.reconnect());
  await connect(page, worker);
  await waitDone(page);
  await expect(page.locator('[data-region="flash-done"]')).toContainText('450.02');
  await shot(page, 'update-done');
});
