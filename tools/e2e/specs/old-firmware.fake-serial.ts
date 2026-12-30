import { readFile } from 'node:fs/promises';
import { simFirmwareImage } from '@synthetos/testkit';
import { FIRMWARE_CATALOG, stubFirmwareCatalog } from './firmwareCatalogFixture.ts';
import { expect, test } from './fixtures.ts';
import { PORT, session } from './jobFlow.ts';
import { machineWorker, request } from './machineWorker.ts';

test('a stock 440.20 v8 can back up its settings and reach the current release directly from Connect', async ({ page }) => {
  await page.removeLocatorHandler(page.locator('[data-action="firmware-offer-later"]'));
  const current = { ...FIRMWARE_CATALOG.releases[0]!, tag: '450.07', file: 'tinyg-450.07.hex', prerelease: false };
  await stubFirmwareCatalog(page, { ...FIRMWARE_CATALOG, releases: [current, ...FIRMWARE_CATALOG.releases.slice(0, 4)] });
  const worker = await machineWorker(page);
  const image = [...simFirmwareImage({ fb: 440.20, fv: 0.97, hv: 8, layout: 44020 }, 0x8000, 44020)];
  await worker.evaluate(bytes => {
    const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: unknown[]; flashable?: unknown } };
    const reg = scope.__RUN_FAKE_SERIAL__ ??= { ports: [] };
    reg.flashable = { eeprom: { __build: 440.20, xvm: 744 }, id: 'SIM-OLD-440', flash: new Uint8Array(bytes) };
  }, image);
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).overlays).toContain('READ_ONLY');
  const offer = page.locator('[data-region="firmware-offer"]');
  await expect(offer).toContainText('450.07');
  await offer.locator('[data-action="firmware-offer-go"]').click();
  const row = page.locator('[data-release="tinyg-450.07.hex"]');
  await expect(row).toHaveAttribute('data-release-focus', '');
  await expect(row.locator('[data-action="update-release"]')).toBeEnabled();
  await page.locator('[data-board-tab="backups"]').click();
  const download = page.waitForEvent('download');
  await page.locator('[data-action="backup"]').click();
  const file = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(file.board.fb).toBe(440.20);
  expect(file.unanswered).toEqual([]);
  expect(file.tokens).toMatchObject({ xvm: 744, '1mi': 8, zsn: 0, zsx: 1 });
  expect((await session(worker)).overlays).toContain('READ_ONLY');
});

// UF-2: reproduce an existing device-safety record, without running a new flash.
// The old worker already wrote zsn and recorded a required switch test.
for (const changed of [false, true]) test(changed
  ? 'a 440.20 backup restores changed spindle ranges before the switch check'
  : 'reconnect after a 440.20 restore stranded on bjd/cjd resumes at the switch check', async ({ page }) => {
  const id = 'SIM-OLD-440';
  const old = await machineWorker(page);
  const image = [...simFirmwareImage({ fb: 440.20, fv: 0.97, hv: 8, layout: 44020 }, 0x8000, 44020)];
  await old.evaluate(({ image, id }) => {
    (globalThis as unknown as { __RUN_FAKE_SERIAL__: unknown }).__RUN_FAKE_SERIAL__ = {
      ports: [], flashable: { id, flash: new Uint8Array(image), eeprom: { __build: 440.20, bjd: 0, cjd: 0 } },
    };
  }, { image, id });
  expect(await request(old, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(old)).overlays).toContain('READ_ONLY');
  await page.locator('[data-region="rail"] [data-view="board"]').click();
  await page.locator('[data-board-tab="backups"]').click();
  const download = page.waitForEvent('download');
  await page.locator('[data-action="backup"]').click();
  const backup = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  const { tokens, takenAt } = backup;
  expect(tokens).toMatchObject({ bjd: 0, cjd: 0, zsn: 0 });
  await page.evaluate(({ id, backup }) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('run-backups', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('settings', 'readwrite');
      tx.oncomplete = () => { open.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
      tx.objectStore('settings').put({
        id: 'settings/' + id + '/' + backup.takenAt, boardId: id, dialect: backup.board.dialect, fb: backup.board.fb,
        takenAt: backup.takenAt, trigger: 'before-update', file: backup,
      });
    };
  }), { id, backup });
  await page.evaluate(({ id, tokens, takenAt }) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('device-safety', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('kv', 'readwrite');
      tx.oncomplete = () => { open.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
      tx.objectStore('kv').put({
        boardId: id, baseline: tokens, backupId: 'settings/' + id + '/' + takenAt, at: new Date().toISOString(), unit: 1,
        progress: { fb: 450.07, verified: true, restoreNeeded: true, switchesChanged: true },
      }, 'flashRestorePending/' + id);
    };
  }), { id, tokens, takenAt });
  const worker = await machineWorker(page);
  const target = [...simFirmwareImage({ fb: 450.07, fv: 0.97, hv: 8, layout: 10004 }, 0x8800, 45007)];
  await worker.evaluate(({ target, id, tokens, changed }) => {
    const migrated = Object.fromEntries(Object.entries(tokens as Record<string, number>).filter(([k]) => /^(?:si|gun|p1[cw]s[lh]|[xyzabc][a-z]{2}|[1-6][a-z]{2}|g5[4-9][xyzabc])$/.test(k)));
    (globalThis as unknown as { __RUN_FAKE_SERIAL__: unknown }).__RUN_FAKE_SERIAL__ = {
      ports: [], flashable: { id, flash: new Uint8Array(target), eeprom: { ...migrated, ...(changed ? { p1csl: 500, p1csh: 1500, p1wsl: 1500, p1wsh: 2500 } : {}), __build: 450.07, __layout: 10004, bjd: 0.05, cjd: 0.05 } },
    };
  }, { target, id, tokens, changed });
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).base).toMatch(/IDLE_UNHOMED|CONNECTED_UNKNOWN/);
  await page.locator('[data-region="rail"] [data-view="board"]').click();
  await page.locator('[data-board-tab="firmware"]').click();
  await expect(page.getByText(/The board keeps its current/)).toBeVisible();
  if (changed) {
    const restore = page.locator('[data-post-flash="restoreRequired"]');
    for (const key of ['p1csl','p1csh','p1wsl','p1wsh']) await expect(restore).toContainText(key);
    await restore.locator('[data-action="restore-after-flash"]').click();
    await page.locator('[data-action="apply-settings"]').click();
    const apply = page.locator('[data-dialog="apply-confirm"]');
    await expect(apply).toBeVisible();
    for (const box of await apply.locator('input[type="checkbox"]').all()) await box.check();
    await apply.locator('#apply-typed').fill('WRITE');
    await apply.locator('[data-action="confirm-apply"]').click();
  }
  const check = page.locator('[data-post-flash="switchCheck"]');
  await expect(check).toBeVisible({ timeout: 30_000 });
  await expect(check.getByText('The board keeps its current values for bjd (backup 0, board 0.05), cjd (backup 0, board 0.05).')).toHaveCount(1);
  await expect(check.locator('[data-action="switch-test-start"]')).toBeEnabled();
  // The original settings remain available even when the new board keeps its own values.
  await page.locator('[data-board-tab="backups"]').click();
  const saved = page.waitForEvent('download');
  await page.locator('[data-backup-trigger="before-update"] [data-action="backup-export"]').click();
  const exported = JSON.parse(await readFile(await (await saved).path(), 'utf8'));
  expect(exported).toEqual(backup);
});
