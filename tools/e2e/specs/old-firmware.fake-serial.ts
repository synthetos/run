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
