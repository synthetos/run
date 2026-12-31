import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { request } from './machineWorker.ts';
import { stubFirmwareCatalog } from './firmwareCatalogFixture.ts';
import { connect, open, phase, start, zigzag } from './jobFlow.ts';

const file = 'sim-edge-next-451.00.hex';
const hex = readFileSync(resolve(import.meta.dirname, '../../../firmware/sim', file), 'utf8');
const command = { op: 'begin', source: { kind: 'release', hv: 99, fb: 451, file }, hex,
  sha256: createHash('sha256').update(hex).digest('hex'), settingsBackup: 'unreadable', baseline: null, recovery: false };

async function firmware(page: Page) {
  await page.route('**/firmware/sim/' + file, route => route.fulfill({ body: hex }));
  await page.locator('[data-region="rail"] [data-view="board"]').click();
  await page.locator('[data-board-tab="firmware"]').click();
  await page.locator('.fw-options > summary').click();
  const row = page.locator('[data-release="' + file + '"]');
  await expect(row).toBeVisible();
  return row;
}

async function marks(page: Page) {
  return page.evaluate(() => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open('device-safety');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const read = open.result.transaction('kv').objectStore('kv').count(IDBKeyRange.bound('bootloader#', 'bootloader$'));
      read.onsuccess = () => resolve(read.result);
      read.onerror = () => reject(read.error);
      open.result.close();
    };
  }));
}

async function wire(worker: Worker) {
  return worker.evaluate(() => {
    interface Entry { kind: string; data: Uint8Array }
    interface Port { endpoint: { transcript: { entries(): Entry[] } } }
    const { ports } = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: Port[] } }).__RUN_FAKE_SERIAL__;
    return ports.at(-1)!.endpoint.transcript.entries().filter(e => e.kind === 'host-write').map(e => String.fromCharCode(...e.data));
  });
}

async function state(worker: Worker) {
  return (await request(worker, { v: 3, kind: 'status' }) as {status: {session: {base: string; epoch: number}}}).status.session;
}

async function denied(page: Page, worker: Worker, base: string, reason = 'only while the machine is idle') {
  const before = await state(worker);
  expect(before.base).toBe(base);
  const sent = (await wire(worker)).length;
  const result = await request(worker, { v: 3, kind: 'flash', command });
  expect(result).toMatchObject({ ok: false, message: expect.stringContaining(reason) });
  expect(await marks(page)).toBe(0);
  expect(await state(worker)).toMatchObject({ epoch: before.epoch, base });
  expect((await wire(worker)).slice(sent).join('')).not.toMatch(/"(?:boot|sys|x|y|z|1)":/);
}

for (const theme of ['light', 'dark'] as const) {
  test('one reason for all blocked releases in ' + theme, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await stubFirmwareCatalog(page);
    const worker = await connect(page, { build: { hv: 8, fb: 450.07, layout: 10003 } });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator('[data-region="rail"] [data-view="board"]').click();
    await page.locator('[data-board-tab="firmware"]').click();
    const list = page.locator('#board-pane-firmware .release-list');
    const buttons = list.locator('[data-action="update-release"]');
    await expect(buttons.first()).toBeEnabled();
    await expect(list.locator('.fw-sheet')).toBeVisible();
    const folder = process.env['FIRMWARE_SHOTS'];
    if (folder) await page.screenshot({ path: folder + '/idle-' + theme + '.png' });
    expect(await request(worker, { v: 3, kind: 'motion', command: { op: 'jog', axes: { x: 1 }, distanceMm: 5, feed: 50 } })).toMatchObject({ ok: true });
    await expect(buttons.first()).toBeDisabled();
    const reason = list.getByText(/only while the machine is idle/);
    await expect(reason.first()).toBeVisible();
    if (folder) await page.screenshot({ path: folder + '/busy-' + theme + '.png' });
    await expect(reason).toHaveCount(1);
    await expect(list.locator('.fw-option').getByText(/only while the machine is idle/)).toHaveCount(0);
  });
}

test('running and held jobs refuse Update now and direct begin before backup or mark', async ({ page }) => {
  const worker = await connect(page, { build: { hv: 99 } });
  await open(page, zigzag(150));
  await start(page);
  await expect.poll(() => phase(worker)).toBe('running');
  const row = await firmware(page);
  await denied(page, worker, 'RUNNING');
  await expect(row.locator('[data-action="update-release"]')).toBeDisabled();
  await expect(page.locator('[data-releases="blocked"]')).toContainText('only while the machine is idle');
  expect(await request(worker, { v: 3, kind: 'intent', intent: 'feedhold' })).toMatchObject({ ok: true });
  await expect.poll(async () => (await state(worker)).base).toBe('HELD');
  await denied(page, worker, 'HELD');
});

for (const base of ['JOGGING', 'HOMING', 'RUNNING'] as const) {
  test(base + ' retires a ticked checklist and refuses a direct begin', async ({ page }) => {
    const worker = await connect(page, { build: { hv: 99 }, eeprom: { __layout: 10002, xsx: 1, xsv: 100, xtm: 200 } });
    const row = await firmware(page);
    await row.locator('[data-action="update-release"]').click();
    const dialog = page.locator('[data-region="flash-confirm"]').first();
    await expect(dialog).toBeVisible();
    for (const box of await dialog.locator('input[type="checkbox"]').all()) await box.check();
    await expect(dialog.locator('[data-action="confirm-flash"]')).toBeEnabled();
    const move = base === 'JOGGING'
      ? { op: 'jog', axes: { x: 1 }, distanceMm: 5, feed: 50 }
      : { op: 'home', axes: ['x'] };
    if (base === 'RUNNING') {
      expect(await request(worker, { v: 3, kind: 'job', command: { op: 'load', name: 'run.nc', text: zigzag(150), c22: false } })).toMatchObject({ ok: true });
      await expect.poll(() => phase(worker)).toBe('ready');
      expect(await request(worker, { v: 3, kind: 'job', command: { op: 'start', breakpoints: [],
        confirm: { unhomed: true, workZero: true, spindle: true, travel: null } } })).toMatchObject({ ok: true });
    } else expect(await request(worker, { v: 3, kind: 'motion', command: move })).toMatchObject({ ok: true });
    await expect.poll(async () => (await state(worker)).base).toBe(base);
    await denied(page, worker, base);
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('[data-releases="blocked"]')).toContainText('only while the machine is idle');
  });
}

test('settings apply retires the checklist while the session base is still idle', async ({ page }) => {
  const worker = await connect(page, { build: { hv: 99 }, eepromWriteMs: 600 });
  const row = await firmware(page);
  await row.locator('[data-action="update-release"]').click();
  const dialog = page.locator('[data-region="flash-confirm"]');
  await expect(dialog).toBeVisible();
  await request(worker, { v: 3, kind: 'read', tokens: ['xvm'] });
  const snapshot = async () => (await request(worker, { v: 3, kind: 'status' }) as {
    status: { session: { epoch: number; identity: { id: string; fb: number; fbs?: string }; values: { xvm?: { value: number } } } }
  }).status.session;
  await expect.poll(async () => (await snapshot()).values.xvm?.value).toBeGreaterThan(0);
  const { identity, epoch, values } = await snapshot();
  const guard = { boardId: identity.id, fb: identity.fb, fbs: identity.fbs ?? null, epoch, writeId: 0, expected: { xvm: values.xvm!.value } };
  expect(await request(worker, { v: 3, kind: 'settingWrite', key: 'xvm', value: 1234, guard })).toMatchObject({ ok: true });
  await denied(page, worker, 'IDLE_UNHOMED', 'Something else is in progress');
  await expect(dialog).toHaveCount(0);
  await expect(row.locator('[data-action="update-release"]')).toBeEnabled();
});
