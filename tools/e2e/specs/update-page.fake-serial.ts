/** Open updater with the fake serial board only; no identity service or workspace mount. */
import { pageSize } from './layoutEvidence.ts';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { stubFirmwareCatalog } from './firmwareCatalogFixture.ts';
import { request } from './machineWorker.ts';
const REPO = resolve(import.meta.dirname, '../../..');
const PORT = { usbVendorId: 0x0403, usbProductId: 0x6015, grantIndex: 0 };
const SHOTS = process.env['RUN_UPDATE_SHOTS'];
/** Every shown step fits 1280 × 800 with no page scroll; phones scroll, but never sideways. */
async function shot(page: Page, name: string) {
  await page.setViewportSize({ width: 1280, height: 800 });
  const desk = await pageSize(page);
  expect(desk.scrollHeight <= desk.innerHeight, name + ' ' + JSON.stringify(desk)).toBe(true);
  // Measured room, not just "no scroll": fonts and line breaks differ between machines (Linux CI).
  const bottom = await page.locator('#firmware-update').evaluate(e => e.getBoundingClientRect().bottom);
  expect(desk.innerHeight - bottom, name + ' spare px').toBeGreaterThanOrEqual(24);
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const [width, height] of [[1280, 800], [390, 844]] as const) for (const theme of ['light', 'dark']) {
    await page.setViewportSize({ width, height });
    await page.evaluate(t => document.documentElement.dataset['theme'] = t, theme);
    await page.evaluate(() => scrollTo(0, 0));
    // Let the controls' colour transitions (.12s) settle after the theme change.
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(SHOTS, `${name}-${width}-${theme}.png`), fullPage: true });
    const dimensions = await pageSize(page);
    expect(dimensions.scrollWidth <= dimensions.innerWidth, JSON.stringify(dimensions)).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}
/** The card offers the newest release; older ones wait in the Other versions fold. */
async function pick(page: Page, file: string) {
  const row = page.locator(`[data-step=release] [data-release="${file}"]`);
  await expect(row).toBeAttached({ timeout: 20_000 });
  if (!await row.isVisible()) await page.locator('[data-step=release] .fw-options > summary').click();
  await row.locator('[data-action=update-release]').click({ timeout: 20_000 });
  await expect(page.locator('[data-region=flash-confirm]')).toBeVisible({ timeout: 30_000 });
}
/** Box 7 opens only after the checklist's own download (C6): save it, then tick every box. */
async function tickAll(page: Page) {
  const boxes = page.locator('[data-region=flash-confirm] input[type=checkbox]');
  const saved = page.waitForEvent('download');
  await page.locator('[data-action=checklist-backup]').click();
  expect((await saved).suggestedFilename()).toMatch(/^synthetos-settings-/);
  for (let i = 0; i < await boxes.count(); i++) await boxes.nth(i).check();
  await expect(page.locator('[data-action=confirm-flash]')).toBeEnabled();
}
async function open(page: Page): Promise<Worker> {
  await page.route('**/firmware/sim/*.hex', route => route.fulfill({ status: 200, contentType: 'text/plain', body: readFileSync(join(REPO, 'firmware/sim', new URL(route.request().url()).pathname.split('/').at(-1)!), 'utf8') }));
  const started = page.waitForEvent('worker', { predicate: w => /\/firmware\.worker-/.test(w.url()) });
  await page.goto('/update/');
  const worker = await started;
  await page.waitForLoadState('networkidle');
  await expect(page.locator('[data-action=update-connect]')).toBeEnabled();
  return worker;
}
async function board(worker: Worker, late = false) {
  await worker.evaluate(delay => {
    (globalThis as unknown as { __RUN_FAKE_SERIAL__: unknown }).__RUN_FAKE_SERIAL__ = { ports: [], flashable: { eeprom: { __layout: 10002, st: 1, zsn: 1, xsn: 1 }, id: 'SIM-UPDATE-1',
      ...(delay ? { xboot: { windowMs: 30_000 } } : {}) } };
  }, late);
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
}
async function reopen(page: Page, worker: Worker): Promise<Worker> {
  const savedBoard = await worker.evaluate(() => {
    const d = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { board: { device: { memory: Uint8Array; eeprom: Record<string, number> } } } }).__RUN_FAKE_SERIAL__.board.device;
    return { flash: Array.from(d.memory.slice(0, 0x30000)), eeprom: { ...d.eeprom } };
  });
  worker = await open(page);
  await worker.evaluate(saved => { (globalThis as unknown as { __RUN_FAKE_SERIAL__: unknown }).__RUN_FAKE_SERIAL__ = { ports: [], flashable: { flash: new Uint8Array(saved.flash), eeprom: saved.eeprom, id: 'SIM-UPDATE-1' } }; }, savedBoard);
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  return worker;
}
async function checklist(page: Page) {
  await pick(page, 'sim-edge-next-451.00.hex');
  await shot(page, '03-checklist');
  await tickAll(page);
  await shot(page, '03b-checklist-ticked');
  await page.locator('[data-action=confirm-flash]').click();
  // No second backup question: the stored backup is complete, or nothing is written (firmware/backupGuard.ts).
  await expect(page.locator('[data-step=progress]')).toBeVisible({ timeout: 30_000 });
}
test('clearing a firmware prerequisite requires every later step again in order', async ({ page }) => {
  await board(await open(page));
  await pick(page, 'sim-edge-next-451.00.hex');
  const boxes = page.locator('[data-region=flash-confirm] input[type=checkbox]');
  await expect(boxes).toHaveCount(8);
  // Box 7 stays closed until the checklist's own download saved the backup.
  for (const box of (await boxes.all()).slice(0, 6)) await box.check();
  await expect(boxes.nth(6)).toBeDisabled();
  await tickAll(page);
  for (const cleared of [3, 0]) {
    await boxes.nth(cleared).uncheck();
    for (const [index, box] of (await boxes.all()).entries()) {
      await expect(box).toBeChecked({ checked: index < cleared });
      await expect(box).toBeEnabled({ enabled: index <= cleared });
    }
    for (const box of (await boxes.all()).slice(cleared)) {
      await expect(page.locator('[data-action=confirm-flash]')).toBeDisabled();
      await box.check();
    }
    await expect(page.locator('[data-action=confirm-flash]')).toBeEnabled();
  }
});

async function cycleInput(page: Page, worker: Worker, input: number, label: string) {
  const row = page.locator('[data-step=switches] li').filter({ hasText: label });
  for (const closed of [true, false]) {
    await worker.evaluate(({ n, value }) => {
      const r = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { board: { device: { setInput(n: number, closed: boolean): void } } } }).__RUN_FAKE_SERIAL__;
      r.board.device.setInput(n, value);
    }, { n: input, value: closed });
    await expect(row).toContainText(closed ? /release it|pressed and released/ : /pressed and released/);
  }
}

test('open update completes with local backups, required restore and switch check', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  let worker = await open(page);
  await shot(page, '01-connect');
  await expect(page.locator('a[href="/"]')).toHaveCount(0);
  await expect(page.locator('[data-region=rail]')).toHaveCount(0);
  await board(worker);
  await expect(page.locator('[data-step=release] [data-action=update-release]').first()).toBeEnabled({ timeout: 20_000 });
  await shot(page, '02-board-release');
  expect(await request(worker, { v: 3, kind: 'motion', command: { op: 'spindleOn', rpm: 1000 } })).toMatchObject({ ok: false });
  await checklist(page);
  await expect(page.locator('[data-step=progress] [data-safety=W11]')).toBeVisible();
  await shot(page, '05-progress');
  await expect(page.locator('[data-post-flash=restoreRequired]')).toBeVisible({ timeout: 120_000 });
  await shot(page, '06-restore');
  await page.locator('[data-action=restore-position-verify]').click();
  // Closing the page must not discard the required restore. Preserve only the fake board's hardware state.
  worker = await reopen(page, worker);
  await expect(page.locator('[data-post-flash=restoreRequired]')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('a[href="/"]')).toHaveCount(0);
  await shot(page, '06b-resumed-restore');
  await page.locator('[data-action=restore-after-flash]').click();
  await expect(page.locator('[data-dialog=apply-confirm]')).toBeVisible();
  await shot(page, '06c-restore-confirm');
  await expect(page.locator('[data-region=safety-bar]')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('E-stop');
  const dialog = await page.locator('.apply-confirm').boundingBox();
  expect(dialog!.y).toBeGreaterThanOrEqual(0);
  const ticks = page.locator('[data-dialog=apply-confirm] input[type=checkbox]');
  for (let i = 0; i < await ticks.count(); i++) await ticks.nth(i).check();
  if (await page.locator('#apply-typed').count()) await page.locator('#apply-typed').fill('WRITE');
  await page.locator('[data-action=confirm-apply]').click();
  await expect(page.locator('[data-step=mains]')).toBeVisible({ timeout: 60_000 });
  worker = await reopen(page, worker);
  await expect(page.locator('[data-step=mains]')).toBeVisible({ timeout: 15_000 });
  await shot(page, '07-mains');
  await page.locator('[data-action=mains-confirm]').check();
  await page.locator('[data-action=switch-test-start]').click();
  await worker.evaluate(() => {
    const r = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { board: { device: { setInput(n: number, closed: boolean): void } } } }).__RUN_FAKE_SERIAL__;
    r.board.device.setInput(5, true);
  });
  await expect(page.locator('[data-step=switches]')).toContainText('release it', { timeout: 10_000 });
  // The picture waits until the switch state is seen: taking it earlier lets the open state be read first.
  await shot(page, '08-switches');
  await worker.evaluate(() => {
    const r = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { board: { device: { setInput(n: number, closed: boolean): void } } } }).__RUN_FAKE_SERIAL__;
    r.board.device.setInput(5, false);
  });
  await expect(page.locator('[data-step=switches]')).toContainText('Z min (input 5): pressed and released');
  worker = await reopen(page, worker);
  await page.locator('[data-action=mains-confirm]').check();
  await expect(page.locator('[data-step=switches]')).toContainText('Z min (input 5): press it');
  await expect(page.locator('[data-action=switch-test-done]')).toBeDisabled();
  await shot(page, '08b-resumed');
  await page.locator('[data-action=switch-test-start]').click();
  await cycleInput(page, worker, 1, 'X min');
  await expect(page.locator('[data-action=switch-test-done]')).toBeDisabled();
  await cycleInput(page, worker, 5, 'Z min');
  await expect(page.locator('[data-action=switch-test-done]')).toBeEnabled({ timeout: 10_000 });
  await page.locator('[data-action=switch-test-done]').click();
  await expect(page.locator('[data-step=done]')).toContainText('451.00');
  await expect(page.locator('[data-step=done] a[href="/"]')).toHaveText('Open the workspace');
  await expect(page.locator('#update-done-links a')).toHaveCount(1);
  await shot(page, '09-done');
  // What could not be compared stays behind the Details fold; each fold opened alone still fits.
  const details = page.locator('[data-step=done] .fw-options > summary');
  await details.click();
  await expect(page.locator('[data-step=done]')).toContainText('Not compared');
  await shot(page, '09b-done-details');
  await details.click();
  await page.locator('[data-step=saved-backups] > summary').click();
  await shot(page, '09c-done-saved');
  expect(errors).toEqual([]);
});

for (const { title, cancel, late } of [
  { title: 'cancel before writing then reopen', cancel: true, late: false },
  { title: 'cancel without a banner keeps recovery advice', cancel: true, late: true },
  { title: 'same layout needs no restore receipt', cancel: false, late: false },
]) test(title, async ({ page }) => {
  test.setTimeout(180_000);
  const worker = await open(page);
  await board(worker, late);
  await pick(page, 'sim-edge-next-450.02.hex');
  await tickAll(page);
  await page.locator('[data-action=confirm-flash]').click();
  const connect = page.getByRole('button', { name: 'Connect', exact: true });
  if (cancel) {
    await page.locator('[data-flash-phase=backup]').waitFor({ timeout: 45_000 });
    await shot(page, '04-progress-cancel');
    await page.locator('[data-action=flash-cancel]').click();
    const card = page.locator('[data-step=cancelled]');
    await expect(card).toContainText('Nothing was changed. The board is starting again.', { timeout: 45_000 });
    await expect(connect).toBeDisabled();
    await shot(page, late ? 'cancelled-wait-late' : 'cancelled-wait');
    if (late) {
      await expect(page.locator('[data-step=recovery]')).toContainText(
        'The board may still be in its bootloader. Normal commands could damage it. Press Connect, then press Reset on the board when Run asks.',
        { timeout: 20_000 });
      await expect(card).toHaveCount(0);
    } else {
      await expect(card).toContainText('Nothing was changed. Connect to use your board again.', { timeout: 20_000 });
      await expect(page.locator('[data-step=recovery]')).toHaveCount(0);
      await expect(page.getByText(/bootloader/i)).toHaveCount(0);
    }
    await expect(connect).toBeEnabled();
    await shot(page, late ? 'cancelled-late' : 'cancelled');
    expect(await worker.evaluate(() => {
      type Board = { device: { state: string; xboot: { pageWrites: unknown[] } } };
      const { device } = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { board: Board } }).__RUN_FAKE_SERIAL__.board;
      return { state: device.state, writes: device.xboot.pageWrites.length };
    })).toEqual({ state: late ? 'bootloader' : 'app', writes: 0 });
    if (late) return;
    await reopen(page, worker);
    await expect(page.locator('[data-step=release] [data-action=update-release]').first()).toBeEnabled({ timeout: 20_000 });
    await expect(page.locator('[data-step=done]')).toHaveCount(0);
    await shot(page, 'cancel-return');
  } else {
    const receipt = page.locator('[data-step=done]');
    await expect(receipt).toContainText('450.02', { timeout: 120_000 });
    await expect(receipt).not.toContainText('restored');
    await expect(receipt).not.toContainText('switch check');
    await shot(page, 'same-layout');
  }
});

test('interrupted update stays in recovery and retries the same checked image', async ({ page }) => {
  test.setTimeout(240_000);
  const worker = await open(page);
  await board(worker);
  await checklist(page);
  await expect.poll(() => worker.evaluate(() => {
    const b = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { board?: { device: { xboot: { pageWrites: readonly unknown[] } } } } }).__RUN_FAKE_SERIAL__.board;
    return b?.device.xboot.pageWrites.length ?? 0;
  }), { timeout: 90_000 }).toBeGreaterThan(30);
  await worker.evaluate(() => {
    (globalThis as unknown as { __RUN_FAKE_SERIAL__: { board: { endpoint: { disconnect(reason: string): void } } } }).__RUN_FAKE_SERIAL__.board.endpoint.disconnect('USB pulled');
  });
  await expect(page.locator('[data-step=recovery]')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-action=update-connect]')).toBeEnabled();
  await expect(page.locator('[data-step=board]')).not.toContainText('450.01');
  await expect(page.locator('[data-safety=W28]')).toBeVisible();
  await shot(page, '10-interrupted');
  await page.getByRole('button', { name: 'Try the update again' }).click();
  await expect(page.locator('[data-safety=W49]')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-safety=W28]')).toBeVisible();
  await shot(page, '11-recovery');
  await worker.evaluate(() => {
    const b = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { board: { endpoint: { reconnect(): void }; device: { powerCycle(): void } } } }).__RUN_FAKE_SERIAL__.board;
    b.endpoint.reconnect(); b.device.powerCycle();
  });
  await expect(page.locator('[data-post-flash=restoreRequired]')).toBeVisible({ timeout: 120_000 });
});

test('unsupported browser offers no Connect', async ({ page }) => {
  await page.addInitScript(() => {
    // Remove the capability only in this test's browser realm.
    Object.defineProperty(Navigator.prototype, 'serial', { get: () => undefined, configurable: true });
  });
  await page.goto('/update/');
  await expect(page.locator('[data-step=unsupported]')).toBeVisible();
  await expect(page.locator('[data-action=update-connect]')).toHaveCount(0);
  await shot(page, '12-unsupported');
});

test('disconnecting at the ticked checklist writes nothing', async ({ page }) => {
  test.setTimeout(60_000);
  const worker = await open(page);
  await board(worker);
  await pick(page, 'sim-edge-next-451.00.hex');
  await tickAll(page);
  await page.locator('[data-action=update-disconnect]').click();
  await expect(page.locator('[data-region=flash-confirm]')).toHaveCount(0);
  await expect(page.locator('[data-action=update-connect]')).toBeEnabled();
  expect(await worker.evaluate(() => {
    const d = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { board: { device: { history: string[]; xboot: { pageWrites: unknown[] } } } } }).__RUN_FAKE_SERIAL__.board.device;
    return { writes: d.xboot.pageWrites.length, history: d.history };
  })).toMatchObject({ writes: 0 });
});


test('the update page lists only GitHub releases at or above the hardware minimum', async ({ page }) => {
  const capture = process.env['RUN_GITHUB_CATALOG_CAPTURE'];
  if (capture) await stubFirmwareCatalog(page, JSON.parse(readFileSync(capture, 'utf8')) as unknown);
  const worker = await open(page);
  await worker.evaluate(() => {
    (globalThis as unknown as { __RUN_FAKE_SERIAL__: unknown }).__RUN_FAKE_SERIAL__ = { ports: [], next: { build: { fb: 450.06, fv: 0.97, hv: 8, layout: 10002 } } };
  });
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  // The tab's card: the newest release offered, the other one in the Other versions fold.
  await expect(page.locator('[data-step=release] [data-release]')).toHaveCount(2);
  const offer = page.locator('[data-step=release] section[data-release="tinyg-450.08.hex"]');
  await expect(offer.locator('[data-action=update-release]')).toHaveText('Update to 450.08');
  await shot(page, 'github-releases');
  await page.locator('[data-step=release] .fw-options > summary').click();
  const row = page.locator('[data-step=release] .fw-option[data-release="tinyg-450.07.hex"]');
  await expect(row).toContainText('Pre-release');
  await expect(row.locator('summary')).toHaveText('Release notes');
  await expect(row.locator('button')).toHaveText('Install 450.07');
  await shot(page, 'github-releases-open');
});

test('a bootloader link disconnects through the flasher and returns to Connect', async ({ page }) => {
  const worker = await open(page);
  await worker.evaluate(() => {
    (globalThis as unknown as { __RUN_FAKE_SERIAL__: unknown }).__RUN_FAKE_SERIAL__ = { ports: [], flashable: { start: 'bootloader', id: 'SIM-UPDATE-1' } };
  });
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: false });
  await expect(page.locator('[data-step=bootloader]')).toBeVisible();
  await shot(page, 'bootloader');
  await page.locator('[data-action=update-disconnect]').click();
  await expect(page.locator('[data-action=update-connect]')).toBeEnabled();
  await expect(page.locator('body')).not.toContainText('what it has queued');
  await expect(page.locator('[data-step=recovery]')).toBeVisible();
  await expect(page.locator('[data-safety=W28]')).toBeVisible();
  await expect(page.locator('[data-step=bootloader]')).toHaveCount(0);
  await shot(page, 'bootloader-disconnected');
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: false });
  await expect(page.locator('[data-step=bootloader]')).toBeVisible();
});

test('loss retires a fully ticked checklist before confirmation', async ({ page }) => {
  const worker = await open(page);
  await board(worker);
  await pick(page, 'sim-edge-next-450.02.hex');
  await tickAll(page);
  await worker.evaluate(() => {
    (globalThis as unknown as { __RUN_FAKE_SERIAL__: { board: { endpoint: { disconnect(reason: string): void } } } }).__RUN_FAKE_SERIAL__.board.endpoint.disconnect('USB pulled');
  });
  await expect(page.locator('[data-region=flash-confirm]')).toHaveCount(0);
  await expect(page.locator('body')).toContainText('The connection was lost. Reconnect to back up the settings.');
});
