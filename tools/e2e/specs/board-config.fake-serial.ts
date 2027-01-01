/**
 * Board settings in the built app (fake-serial TEST build; Board settings spec 2026-11-18, OD-44; SAFETY §4.6).
 *
 * - A read-only board (the edge-next simulator reporting 449.01, READ_ONLY): one notice says why with the way out,
 *   no setting control is enabled, there is no pending bar and no Restore.
 * - An approved board: X min set to "Homing and limit" on Inputs becomes one pending, high-risk change; Review and
 *   apply opens the diff; Apply asks C5 with the switch consequence; the backup downloads before anything is written;
 *   xsn is written once and read back; Revert writes the backed-up value back.
 */
import type { Locator, Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { session, type Session } from './jobFlow.ts';
import { machineWorker, request } from './machineWorker.ts';

const PORT = { usbVendorId: 0x0403, usbProductId: 0x6015, grantIndex: 0 } as const;
const READ_ONLY = { build: { fb: 449.01, fv: 0.97, hv: 8, layout: 10002 } };

async function connect(page: Page, board?: Record<string, unknown>): Promise<Worker> {
  await page.setViewportSize({ width: 1280, height: 900 });
  const worker = await machineWorker(page);
  if (board !== undefined) {
    await worker.evaluate((o) => {
      const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: unknown[]; next?: unknown } };
      scope.__RUN_FAKE_SERIAL__ ??= { ports: [] };
      scope.__RUN_FAKE_SERIAL__.next = o;
    }, board);
  }
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect.poll(async () => { const s = await session(worker); return s.reports.phase === 'done' || s.overlays.includes('READ_ONLY'); }, { timeout: 10_000 }).toBe(true);
  await page.locator('[data-region="rail"] [data-view="board"]').click();
  await page.locator('[data-action=ui-level-advanced]').click();
  await expect(page.locator('[data-screen="board"]')).toBeVisible();
  return worker;
}

/** The simulated board's value of one setting: as stored in its EEPROM (`stored`), or as it runs now. */
function boardValue(worker: Worker, key: string, stored: boolean): Promise<unknown> {
  return worker.evaluate(([k, s]) => {
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: { endpoint: { device: { settings: { eeprom: Record<string, unknown>; get(k: string): unknown } } } }[] } }).__RUN_FAKE_SERIAL__;
    const settings = registry?.ports.at(-1)?.endpoint.device.settings;
    return s ? settings?.eeprom[k as string] : settings?.get(k as string);
  }, [key, stored] as const);
}

/** Read diagnostics only after the original assertion has failed. Do not subscribe a second snapshot port. */
async function explainFailure(panel: Locator, worker: Worker): Promise<string> {
  const ui = await panel.evaluateAll(([root]) => {
    const step = root?.querySelector('[data-apply-step="xsn"][data-step-status="failed"]');
    if (!step) return null;
    return {
      detail: step.querySelector('.step-status small')?.textContent,
      message: root?.querySelector('[data-apply="failed"] > strong')?.textContent,
    };
  });
  if (ui === null) return '';
  type Status = Session & { settingWrite?: { key: string; outcome?: string } | null };
  const status: Status | null = await session(worker).catch(() => null);
  const write = status?.settingWrite;
  const outcome = ui.detail === 'The connection changed.' ? 'interrupted'
    : ui.detail?.startsWith('No result within ') ? 'unconfirmed'
    : !status ? 'unknown' : write?.key === 'xsn' ? write.outcome ?? 'pending' : 'refused';
  return JSON.stringify({ ...ui, outcome, base: status?.base ?? 'unavailable', overlays: status?.overlays ?? null });
}

test('a read-only board: one notice with the way out, nothing editable, no bar, no Restore', async ({ page }) => {
  await connect(page, READ_ONLY);
  const notice = page.locator('[data-region="read-only-notice"]');
  await expect(notice).toContainText("Run can't change settings on firmware 449.01. You can see every setting and back them up.");
  await expect(notice.locator('[data-action="notice-update"]')).toBeVisible();
  for (const tab of ['motors', 'axes', 'inputs', 'io', 'settings']) {
    await page.locator(`[data-board-tab="${tab}"]`).click();
    await expect(page.locator(`#board-pane-${tab} [data-setting-control]`).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(`#board-pane-${tab} [data-setting-control] :is(input, select, button):enabled`)).toHaveCount(0);
  }
  await expect(page.locator('[data-region="pending-bar"]')).toHaveCount(0);
  await page.locator('[data-board-tab="backups"]').click();
  await expect(page.locator('[data-action="backup-restore"]')).toHaveCount(0);
});

test('an approved board: X min to "Homing and limit", review, C5, backup first, written and read back, then Revert', async ({ page }) => {
  test.setTimeout(90_000);
  const worker = await connect(page);
  await page.locator('[data-board-tab="inputs"]').click();
  // The value the board reported, as the control shows it selected (the simulator answers its default until written).
  const selected = page.locator('#board-pane-inputs [data-setting-control="xsn"] [aria-checked="true"]');
  await expect(selected).toHaveCount(1, { timeout: 20_000 });
  const old = Number(await selected.getAttribute('data-value'));
  expect(old).not.toBe(3);
  expect(await boardValue(worker, 'xsn', true)).not.toBe(3);
  await page.locator('#board-pane-inputs [data-setting-control="xsn"] [data-value="3"]').click();

  const bar = page.locator('[data-region="pending-bar"]');
  await expect(bar.locator('[data-pending-count]')).toHaveText('1 change pending');
  await expect(bar).toContainText('1 high risk');
  await bar.locator('[data-action="review-apply"]').click();
  const panel = page.locator('[data-region="pending-changes"]');
  await expect(panel.locator('[data-pending-key="xsn"]')).toContainText('Homing and limit');
  await panel.locator('[data-action="apply-settings"]').click();

  const dialog = page.locator('[data-dialog="apply-confirm"]');
  await expect(dialog.locator('[data-risk-key="xsn"]')).toContainText('Changing the X min switch');
  await expect(dialog.locator('[data-action="confirm-apply"]')).toBeDisabled();
  for (const box of await dialog.locator('input[type="checkbox"]').all()) await box.check();
  const typed = dialog.locator('#apply-typed');
  if ((await typed.count()) > 0) await typed.fill('WRITE');
  const download = page.waitForEvent('download');
  await dialog.locator('[data-action="confirm-apply"]').click();
  expect((await download).suggestedFilename()).toMatch(/^synthetos-settings-SIM-EN-0001-\d{4}-\d{2}-\d{2}-before-write-\d{6}\.json$/);

  try {
    await expect(panel.locator('[data-apply-step="xsn"]')).toHaveAttribute('data-step-status', 'verified', { timeout: 20_000 });
  } catch (error) {
    const context = await explainFailure(panel, worker).catch(() => '');
    if (context && error instanceof Error) error.message += '\nX min write: ' + context;
    throw error;
  }
  await expect.poll(() => boardValue(worker, 'xsn', true), { timeout: 10_000 }).toBe(3);

  await expect(page.locator('[data-pending-count]')).toHaveText('Changes written');
  await panel.locator('[data-action="revert-settings"]').click();
  await expect(panel.locator('[data-pending-key="xsn"]')).toBeVisible();
  await panel.locator('[data-action="apply-settings"]').click();
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("[data-action=confirm-apply]")).toBeDisabled();
  expect(await boardValue(worker, "xsn", true)).toBe(3);
  await dialog.locator("input[type=checkbox]").first().check();
  await expect(dialog.locator("[data-action=confirm-apply]")).toBeDisabled();
  await dialog.locator("#apply-typed").fill("WRITE");
  await dialog.locator("[data-action=confirm-apply]").click();
  await expect(panel.locator('[data-apply="done"][data-apply-mode="revert"]')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-pending-count]')).toHaveText('Reverted');
  await expect(panel.locator('[data-apply="done"] .note')).toHaveCount(0);
  await expect.poll(() => boardValue(worker, 'xsn', true), { timeout: 10_000 }).toBe(old);
});

for (const id of ['SIM-EN-0001', 'SIM-EN-0002']) test(`a completed apply cannot follow a new connection to ${id}`, async ({ page }) => {
  const worker = await connect(page);
  await page.locator('[data-board-tab=axes]').click();
  await page.locator('#board-pane-axes [data-subtab=x]').click();
  const field = page.locator('#board-pane-axes [data-setting-control=xfr] input');
  await expect(field).toBeEnabled({ timeout: 15_000 });
  await field.fill('700');
  await field.blur();
  await page.locator('[data-action=review-apply]').click();
  await page.locator('[data-action=apply-settings]').click();
  await page.locator('[data-action=confirm-apply]').click();
  const revert = page.locator('[data-action=revert-settings]');
  await expect(revert).toBeEnabled({ timeout: 20_000 });
  await page.locator('.strip-disconnect').click();
  await expect(revert).toHaveCount(0);
  await worker.evaluate(boardId => {
    const reg = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { next: unknown } }).__RUN_FAKE_SERIAL__;
    reg.next = { id: boardId, eeprom: { __layout: 10003, xfr: 950 } };
  }, id);
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect(field).toHaveValue('950', { timeout: 15_000 });
  await expect(revert).toHaveCount(0);
  await expect(page.locator('[data-apply=done]')).toHaveCount(0);
  await expect(page.locator('[data-region=pending-changes]')).toHaveCount(0);
  expect(await session(worker)).toMatchObject({ identity: { id }, settingWrite: null });
  expect(await boardValue(worker, 'xfr', false)).toBe(950);
  expect(await boardValue(worker, 'xfr', true)).toBe(950);
});

for (const stale of [false, true]) test(stale ? 'a stale second reverse step stops at the worker after the first read-back' : 'both reverse steps pass the worker after each verified read-back', async ({ page }) => {
  const worker = await connect(page);
  const click = (action: string) => page.locator(`[data-action="${action}"]`).click();
  await page.locator('[data-board-tab=axes]').click();
  for (const [axis, value] of [['x', '700'], ['y', '650']] as const) {
    await page.locator(`#board-pane-axes [data-subtab=${axis}]`).click();
    const field = page.locator(`#board-pane-axes [data-setting-control=${axis}fr] input`);
    await field.fill(value);
    await field.blur();
  }
  await click('review-apply');
  await click('apply-settings');
  await click('confirm-apply');
  await click('revert-settings');
  // Change only the second outgoing guard, after the page has validated it.
  if (stale) await page.evaluate(() => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, options) {
      if (message.kind === 'settingWrite' && message.key === 'yfr') message.guard.expected.yfr = 999;
      Reflect.apply(send, this, [message, options]);
    };
  });
  await click('apply-settings');
  await click('confirm-apply');
  const result = page.locator('[data-apply-mode=revert]');
  await expect(result).toHaveAttribute('data-apply', stale ? 'failed' : 'done', { timeout: 15000 });
  await expect(result.locator('[data-apply-step=xfr]')).toHaveAttribute('data-step-status', 'verified');
  if (!stale) await expect(result.locator('[data-apply-step=yfr]')).toHaveAttribute('data-step-status', 'verified');
  else await expect(result.locator('[data-apply-step=yfr]')).toContainText("Reconnect and check the board's settings.");
  await expect(page.locator('[data-action=revert-settings]')).toHaveCount(0);
  const writes = await worker.evaluate(() => {
    type Entry = { kind: string; data: Uint8Array };
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: { endpoint: { transcript: { entries(): Entry[] } } }[] } }).__RUN_FAKE_SERIAL__;
    return registry.ports.at(-1)?.endpoint.transcript.entries().filter(e => e.kind === 'host-write')
      .map(e => new TextDecoder().decode(e.data).trim()).filter(line => /^\{"[xy]fr":\d/.test(line));
  });
  expect(writes).toEqual(['{"xfr":700}', '{"yfr":650}', '{"xfr":800}', ...(stale ? [] : ['{"yfr":800}'])]);
  expect(await boardValue(worker, 'yfr', true)).toBe(stale ? 650 : 800);
});

test('PWM speed endpoints require C5, backup and verified readback while the spindle is off', async ({ page }) => {
  const worker = await connect(page, { eeprom: { __layout: 10003, p1csl: 1000, p1csh: 2000 } });
  await page.locator('[data-board-tab="io"]').click();
  const io = page.locator('#board-pane-io');
  await io.locator('[data-subtab="pwm"]').click();
  for (const k of ['p1csl', 'p1csh', 'p1wsl', 'p1wsh']) await expect(io.locator(`[data-setting-control="${k}"] input`)).toBeEditable();
  await expect(io.locator('[data-setting-control="p1frq"] input')).toHaveCount(0);
  const speed = io.locator('[data-setting-control="p1csh"] input');
  await speed.fill('18000');
  await speed.blur();
  const bar = page.locator('[data-region="pending-bar"]');
  await expect(bar).toContainText('1 high risk');
  await bar.locator('[data-action="review-apply"]').click();
  const panel = page.locator('[data-region="pending-changes"]');
  await panel.locator('[data-action="apply-settings"]').click();
  const dialog = page.locator('[data-dialog="apply-confirm"]');
  await expect(dialog.locator('[data-risk-key="p1csh"]')).toContainText('18000 rpm');
  const apply = dialog.locator('[data-action="confirm-apply"]');
  await expect(apply).toBeDisabled();
  expect(await boardValue(worker, 'p1csh', true)).toBe(2000);
  for (const box of await dialog.locator('input[type="checkbox"]').all()) await box.check();
  const typed = dialog.locator('#apply-typed');
  if (await typed.count()) await typed.fill('WRITE');
  const download = page.waitForEvent('download');
  await apply.click();
  expect((await download).suggestedFilename()).toContain('before-write');
  await expect(panel.locator('[data-apply-step="p1csh"]')).toHaveAttribute('data-step-status', 'verified', { timeout: 20_000 });
  expect(await boardValue(worker, 'p1csh', true)).toBe(18000);
});
