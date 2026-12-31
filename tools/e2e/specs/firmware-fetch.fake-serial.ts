/** Simulated v8 images and a stubbed GitHub behind the real bench proxy. Cancel at C6. */
import { createHash } from 'node:crypto';
import { toIntelHex, X192A3 } from '../../../packages/flasher/src/index.ts';
import type { Page, Route, Worker } from '@playwright/test';
import { simFirmwareImage } from '@synthetos/testkit';
import { benchFirmware, benchFirmwareAssets, type BenchFirmware } from '../../gates/src/bench/firmware.ts';
import type { FetchLike } from '../../../workers/run/src/firmwareProxy.ts';
import { expect, test } from './fixtures.ts';
import { FIRMWARE_CATALOG, stubFirmwareCatalog } from './firmwareCatalogFixture.ts';
import { machineWorker, request } from './machineWorker.ts';

const PORT = { usbVendorId: 0x0403, usbProductId: 0x6015, grantIndex: 0 } as const;
const IMAGE = Buffer.from(toIntelHex(simFirmwareImage({ fb: 450.07, fv: 0.97, hv: 8, layout: 10003 }, 0x8000, 45007), X192A3));
const IMAGE_SHA = createHash('sha256').update(IMAGE).digest('hex');
const HEX_URL = 'https://github.com/synthetos/TinyG/releases/download/450.07/tinyg-450.07.hex';
const SUMS_URL = 'https://github.com/synthetos/TinyG/releases/download/450.07/SHA256SUMS';
const ROUTE = '**/firmware/synthetos/TinyG/450.07/tinyg-450.07.hex';
const CATALOG = { format: 'synthetos-run/github-releases@1', releases: [FIRMWARE_CATALOG.releases[0]!, { repo: 'synthetos/TinyG', tag: '450.07', file: 'tinyg-450.07.hex', date: '2026-10-29T00:00:00Z', notes: 'Older release fixture.', prerelease: true, sha256: IMAGE_SHA, size: IMAGE.length, unavailable: null }] };
test.beforeEach(async ({ page }) => { await stubFirmwareCatalog(page, CATALOG); });

interface Status {
  readonly status: { readonly session: { readonly base: string; readonly identity: { readonly fb?: number; readonly hv?: number } | null } };
}

/** The bench firmware handler over the signed list and a stubbed GitHub (`body` for the hex). */
async function benchRoute(body: Uint8Array<ArrayBuffer>): Promise<{ proxy: BenchFirmware; github: string[]; hits: number; handler: (route: Route) => Promise<void> }> {
  const github: string[] = [];
  const fetchFn: FetchLike = (url) => {
    github.push(url);
    if (url === HEX_URL) return Promise.resolve(new Response(body.slice()));
    if (url === SUMS_URL) return Promise.resolve(new Response(`${IMAGE_SHA}  tinyg-450.07.hex\n`));
    return Promise.resolve(new Response('no', { status: 404 }));
  };
  const assets = await benchFirmwareAssets(CATALOG);
  expect(assets.map(a => a.asset)).toEqual(['tinyg-450.08.hex', 'tinyg-450.07.hex']);
  const proxy = benchFirmware(assets, fetchFn);
  const state = {
    proxy,
    github,
    hits: 0,
    handler: async (route: Route): Promise<void> => {
      state.hits += 1;
      const res = await proxy.respond(route.request().method(), new URL(route.request().url()).pathname);
      await route.fulfill({ status: res.status, headers: { ...res.headers }, body: Buffer.from(res.body) });
    },
  };
  return state;
}

/** A flashable board whose application image reports hardware version 8 (edge-next 450.08). */
async function hv8Board(worker: Worker): Promise<void> {
  const image = [...simFirmwareImage({ fb: 450.08, fv: 0.97, hv: 8, layout: 10003 }, 0x8000, 45008)];
  await worker.evaluate(
    ({ image: bytes }) => {
      const g = globalThis as unknown as Record<string, { ports: unknown[]; flashable?: unknown } | undefined>;
      const reg = g['__RUN_FAKE_SERIAL__'] ?? { ports: [] };
      g['__RUN_FAKE_SERIAL__'] = reg;
      reg.flashable = { eeprom: { __layout: 10003, st: 1, zsn: 1 }, id: 'SIM-HV8-1', flash: new Uint8Array(bytes) };
    },
    { image },
  );
}

async function status(worker: Worker): Promise<Status['status']> {
  return ((await request(worker, { v: 3, kind: 'status' })) as Status).status;
}

function pageWrites(worker: Worker): Promise<number> {
  return worker.evaluate(() => (globalThis as unknown as { __RUN_FAKE_SERIAL__?: { board?: { device: { xboot: { pageWrites: unknown[] } } } } }).__RUN_FAKE_SERIAL__?.board?.device.xboot.pageWrites.length ?? 0);
}

async function openBoard(page: Page, worker: Worker): Promise<void> {
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect.poll(async () => (await status(worker)).session.base, { timeout: 15_000 }).toMatch(/IDLE_UNHOMED|CONNECTED_UNKNOWN/);
  const s = await status(worker);
  expect(s.session.identity?.fb).toBe(450.08);
  expect(s.session.identity?.hv).toBe(8);
  await page.locator('[data-region="rail"] [data-view="board"]').click();
  await expect(page.locator('[data-screen="board"]')).toBeVisible();
}

async function openFirmware(page: Page, worker: Worker): Promise<void> {
  await openBoard(page, worker);
  await page.locator('[data-board-tab="firmware"]').click();
}

test('reopening Firmware retries an unavailable release list and keeps a successful result', async ({ page }) => {
  let requests = 0;
  let offline = true;
  await page.route('**/api/firmware/releases', route => {
    requests++;
    return offline ? route.fulfill({ status: 503 }) : route.fallback();
  });
  const worker = await machineWorker(page);
  await hv8Board(worker);
  // Opening a port fetches the worker's own approval list. Count only the
  // page's retry on Firmware entry, after that independent request has settled.
  await openBoard(page, worker);
  const initial = requests;
  await page.locator('[data-board-tab="firmware"]').click();
  await expect.poll(() => requests).toBe(initial + 1);
  await expect(page.locator('[data-releases="none"]')).toContainText('Run could not reach GitHub');
  const reopen = async () => {
    await page.locator('[data-board-tab="backups"]').click();
    await page.locator('[data-board-tab="firmware"]').click();
  };
  await page.locator('[data-board-tab="backups"]').click();
  const before = requests;
  offline = false;
  await page.locator('[data-board-tab="firmware"]').click();
  await expect.poll(() => requests).toBe(before + 1);
  const release = page.getByText('Your board is up to date');
  await expect(release).toBeVisible();
  await reopen();
  await expect(release).toBeVisible();
  expect(requests).toBe(before + 1);
});

test('450.07 is listed as an older build from GitHub Releases; Update fetches it through the firmware route, checks it, and asks C6; nothing is flashed', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const bench = await benchRoute(new Uint8Array(IMAGE));
  await page.route(ROUTE, bench.handler);
  const worker = await machineWorker(page);
  await hv8Board(worker);
  await openFirmware(page, worker);
  await expect(page.locator('.fw-options')).toHaveCount(0);
  await page.locator('[data-action="ui-level-advanced"]').click();
  await page.locator('.fw-options > summary').click();
  const release = page.locator('[data-release="tinyg-450.07.hex"]');
  await expect(release).toBeVisible({ timeout: 20_000 });
  await expect(release).toHaveAttribute('data-release-age', 'older');
  await expect(release).toHaveAttribute('data-release-source', 'github');
  // C8: an older build says it is a downgrade, with what that does to the settings beside it.
  await expect(release.locator('[data-action="update-release"]')).toHaveText('Install 450.07');
  await expect(release.locator('[data-release-note="downgrade"]')).toContainText('starts with every setting at its default');
  await expect(release.locator('.installed')).toContainText('GitHub Releases: synthetos/TinyG 450.07');
  await expect(release.locator('.installed')).toContainText('sha256 ' + IMAGE_SHA.slice(0, 4) + '…' + IMAGE_SHA.slice(-4));
  // No old-firmware warning: 450.07 is listed, not below the minimum, and the board runs 450.08.
  await expect(page.locator('[data-old-firmware="true"]')).toHaveCount(0);
  await expect(release.locator('[data-action="update-release"]')).toBeEnabled({ timeout: 20_000 });
  await release.locator('[data-action="update-release"]').click();
  // The download card, then the C6 question about the checked image.
  const confirm = page.locator('[data-region="flash-confirm"]');
  await expect(confirm).toBeVisible({ timeout: 30_000 });
  await expect(confirm.locator('[data-safety="C6"]')).toContainText(IMAGE_SHA.slice(0, 4) + '…' + IMAGE_SHA.slice(-4));
  await expect(confirm.locator('[data-safety="C6"]')).toContainText('450.07');
  expect(bench.hits).toBe(1);
  expect(bench.github).toEqual([HEX_URL]);
  await confirm.locator('[data-action="cancel-flash"]').click();
  await expect(confirm).toHaveCount(0);
  // The download card shows the checked image; nothing was written and the board still runs 450.08.
  const card = page.locator('[data-region="firmware-download"]');
  await expect(card).toHaveAttribute('data-download-phase', 'ready');
  await expect(card).toContainText(/([0-9]+ KB) of \1/);
  expect(await pageWrites(worker)).toBe(0);
  expect((await status(worker)).session.identity?.fb).toBe(450.08);
  await page.locator('.fw-options > summary').click();
  // A second Update is served from the handler's memory: GitHub is not asked again.
  await release.locator('[data-action="update-release"]').click();
  await expect(confirm).toBeVisible({ timeout: 30_000 });
  expect(bench.hits).toBe(2);
  expect(bench.github).toHaveLength(1);
  await confirm.locator('[data-action="cancel-flash"]').click();
});

test('a GitHub that serves other bytes is refused by the route (404): the panel offers the local copy, which is checked against the GitHub entry', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const tampered = new Uint8Array(IMAGE);
  tampered[200] = tampered[200] === 0x30 ? 0x31 : 0x30;
  const bench = await benchRoute(tampered);
  await page.route(ROUTE, bench.handler);
  const worker = await machineWorker(page);
  await hv8Board(worker);
  await openFirmware(page, worker);
  await expect(page.locator('.fw-options')).toHaveCount(0);
  await page.locator('[data-action="ui-level-advanced"]').click();
  await page.locator('.fw-options > summary').click();
  const release = page.locator('[data-release="tinyg-450.07.hex"]');
  await expect(release.locator('[data-action="update-release"]')).toBeEnabled({ timeout: 20_000 });
  await release.locator('[data-action="update-release"]').click();
  const message = page.locator('[data-flash-message="true"]');
  await expect(message).toContainText('not served by this site', { timeout: 30_000 });
  await expect(message).toContainText('Use a local copy');
  await expect(page.locator('[data-region="firmware-download"]')).toHaveAttribute('data-download-phase', 'failed');
  expect(bench.hits).toBe(1);
  expect(bench.github).toEqual([HEX_URL]);
  await expect(page.locator('[data-region="flash-confirm"]')).toHaveCount(0);
  // A tampered local copy is refused on the page; the real one is accepted and C6 is asked.
  const input = page.locator('[data-action="release-local"]');
  await input.setInputFiles({ name: 'tinyg-450.07.hex', mimeType: 'text/plain', buffer: Buffer.from(tampered) });
  await expect(message).toContainText('SHA-256 is not the one the GitHub release list names', { timeout: 20_000 });
  await expect(page.locator('[data-region="flash-confirm"]')).toHaveCount(0);
  await input.setInputFiles({ name: 'tinyg-450.07.hex', mimeType: 'text/plain', buffer: IMAGE });
  const confirm = page.locator('[data-region="flash-confirm"]');
  await expect(confirm).toBeVisible({ timeout: 30_000 });
  await expect(confirm.locator('[data-safety="C6"]')).toContainText(IMAGE_SHA.slice(0, 4) + '…' + IMAGE_SHA.slice(-4));
  await confirm.locator('[data-action="cancel-flash"]').click();
  expect(await pageWrites(worker)).toBe(0);
});
