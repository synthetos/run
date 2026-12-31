import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Page, Worker } from '@playwright/test';
import { expect } from './fixtures.ts';
import { request } from './machineWorker.ts';

const PORT = { usbVendorId: 0x0403, usbProductId: 0x6015, grantIndex: 0 } as const;
const SHOTS = process.env['RUN_FLASHER_SHOTS'];
const REPO = resolve(import.meta.dirname, '../../..');

interface Status {
  readonly status: { readonly session: { readonly base: string; readonly overlays: readonly string[]; readonly identity: { readonly fb?: number; readonly id?: string } | null; readonly classification: { readonly mode: string; readonly approvalSource?: string } | null } };
}

export async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return;
  if (name.startsWith('update-progress-')) {
    await page.screenshot({ path: join(SHOTS, `${name}.png`) });
    return;
  }
  const size = page.viewportSize();
  const previous = await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(SHOTS, `${name}-${theme}.png`) });
  }
  await page.emulateMedia({ colorScheme: previous });
  if (size) await page.setViewportSize(size);
}

export async function serveSim(page: Page): Promise<void> {
  await page.route('**/firmware/sim/*.hex', (route) => {
    const file = new URL(route.request().url()).pathname.split('/').at(-1) as string;
    route.fulfill({ status: 200, contentType: 'text/plain', body: readFileSync(join(REPO, 'firmware/sim', file), 'utf8') }).catch(() => undefined);
  });
}

/** Sets up the persistent flashable board before the first open. */
export async function flashableBoard(worker: Worker, eeprom: Record<string, number>, flash?: 'custom'): Promise<void> {
  await worker.evaluate(
    ({ eeprom: e }) => {
      const g = globalThis as unknown as Record<string, { ports: unknown[]; flashable?: unknown } | undefined>;
      const reg = g['__RUN_FAKE_SERIAL__'] ?? { ports: [] };
      g['__RUN_FAKE_SERIAL__'] = reg;
      reg.flashable = { eeprom: { ...e }, id: 'SIM-FLASH-1' };
    },
    { eeprom, flash },
  );
}

/** Calls a method on the persistent board inside the worker. */
export function boardDo(worker: Worker, what: 'pull' | 'replug' | 'press' | 'release', input = 0): Promise<unknown> {
  return worker.evaluate(
    ({ what: w, input: n }) => {
      interface Board {
        readonly device: { powerCycle(): void; setInput(n: number, c: boolean): void; readonly state: string };
        readonly endpoint: { disconnect(r: string): void; reconnect(): void };
      }
      const reg = (globalThis as unknown as { __RUN_FAKE_SERIAL__?: { board?: Board } }).__RUN_FAKE_SERIAL__;
      const b = reg?.board;
      if (b === undefined) throw new Error('no flashable board');
      if (w === 'pull') b.endpoint.disconnect('USB pulled');
      if (w === 'replug') {
        b.endpoint.reconnect();
        b.device.powerCycle();
      }
      if (w === 'press') b.device.setInput(n, true);
      if (w === 'release') b.device.setInput(n, false);
      return b.device.state;
    },
    { what, input },
  );
}

export function pageWrites(worker: Worker): Promise<number> {
  return worker.evaluate(() => (globalThis as unknown as { __RUN_FAKE_SERIAL__?: { board?: { device: { xboot: { pageWrites: unknown[]; eraseCount: number } } } } }).__RUN_FAKE_SERIAL__?.board?.device.xboot.pageWrites.length ?? 0);
}

export function eraseCount(worker: Worker): Promise<number> {
  return worker.evaluate(() => (globalThis as unknown as { __RUN_FAKE_SERIAL__?: { board?: { device: { xboot: { eraseCount: number } } } } }).__RUN_FAKE_SERIAL__?.board?.device.xboot.eraseCount ?? -1);
}

export async function status(worker: Worker): Promise<Status['status']> {
  return ((await request(worker, { v: 3, kind: 'status' })) as Status).status;
}

export async function connect(page: Page, worker: Worker, extra: Record<string, unknown> = {}): Promise<void> {
  expect(await request(worker, { v: 3, kind: 'open', port: PORT, ...extra })).toMatchObject({ ok: true });
  await expect.poll(async () => (await status(worker)).session.base, { timeout: 15_000 }).toMatch(/IDLE_UNHOMED|CONNECTED_UNKNOWN/);
  void page;
}

export async function openFirmware(page: Page, tab: 'firmware' | 'backups' = 'firmware'): Promise<void> {
  await page.locator('[data-region="rail"] [data-view="board"]').click();
  await expect(page.locator('[data-screen="board"]')).toBeVisible();
  await page.locator(`[data-board-tab="${tab}"]`).click();
}

/** Firmware's own sub-tabs (owner walk 2026-11-19): Update, Firmware backups (images), Custom firmware. */
export async function firmwarePart(page: Page, part: 'update' | 'images' | 'custom'): Promise<void> {
  await page.locator('[data-board-tab="firmware"]').click();
  await page.locator(`#board-pane-firmware [data-subtab="${part}"]`).click();
}

/** Ticks the C6 boxes in order and confirms. */
export async function confirmFlash(page: Page): Promise<void> {
  const dialog = page.locator('[data-region="flash-confirm"]').first();
  await expect(dialog).toBeVisible();
  const boxes = dialog.locator('input[type="checkbox"]');
  const n = await boxes.count();
  for (let i = 0; i < n; i++) await boxes.nth(i).check();
  await dialog.locator('[data-action="confirm-flash"]').click();
}

export async function waitDone(page: Page): Promise<void> {
  await expect(page.locator('[data-region="flash-done"]')).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('[data-version-check="ok"]')).toBeVisible({ timeout: 30_000 });
}

export async function expectUpdateFits(page: Page): Promise<void> {
  const original = page.viewportSize();
  for (const height of [700, 800]) {
    await page.setViewportSize({ width: 1280, height });
    await page.evaluate(() => document.fonts.ready);
    const fit = await page.locator('.fw-column').evaluate(col => {
      const bottom = Math.max(...Array.from(col.children, child => child.getBoundingClientRect().bottom));
      return {
        spare: Math.min(innerHeight, col.getBoundingClientRect().bottom) - bottom - col.scrollTop,
        overflow: Math.max(document.documentElement.scrollHeight - innerHeight, col.scrollHeight - col.clientHeight),
      };
    });
    expect(fit.overflow).toBeLessThanOrEqual(0);
    expect(fit.spare).toBeGreaterThanOrEqual(height === 800 ? 20 : 8);
    const options = page.locator('.release-list .fw-options[open]');
    if (await options.count()) {
      await expect(options.locator('.file-pick')).toBeInViewport({ ratio: 1 });
      expect(await options.locator('.fw-options-body').evaluate(el => el.clientHeight)).toBeGreaterThanOrEqual(48);
    }
  }
  if (original) await page.setViewportSize(original);
}
