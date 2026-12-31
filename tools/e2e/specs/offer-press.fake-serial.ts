/**
 * The firmware offer opens by itself a moment after a connect. A press that began before it still counts: the offer
 * waits until the button is released. Real mouse and keyboard on the built app (fake-serial TEST build).
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { machineWorker, request } from './machineWorker.ts';

const PORT = { usbVendorId: 0x0403, usbProductId: 0x6015, grantIndex: 0 } as const;
const offer = (page: Page) => page.locator('[data-region="firmware-offer"]');
const advanced = (page: Page) => page.locator('[data-action="ui-level-advanced"]');

async function open(page: Page): Promise<Worker> {
  await page.removeLocatorHandler(page.locator('[data-action="firmware-offer-later"]'));
  const worker = await machineWorker(page);
  await expect(advanced(page)).toHaveAttribute('aria-pressed', 'false');
  return worker;
}

interface Status { readonly status: { readonly session: { readonly base: string } } }

/** Connects a board that is older than the newest release, and waits longer than the offer needs to open. */
async function connectOlder(page: Page, worker: Worker): Promise<void> {
  await worker.evaluate(() => {
    const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: unknown[]; next?: unknown } };
    scope.__RUN_FAKE_SERIAL__ ??= { ports: [] };
    scope.__RUN_FAKE_SERIAL__.next = { build: { fb: 450.07, fv: 0.97, hv: 8, layout: 10003 } };
  });
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  const base = async () => ((await request(worker, { v: 3, kind: 'status' })) as Status).status.session.base;
  await expect.poll(base, { timeout: 10_000 }).toBe('IDLE_UNHOMED');
  await page.waitForTimeout(3000);
}

test('a mouse press that began before the offer still counts', async ({ page }) => {
  const worker = await open(page);
  // The press also takes the focus from another control: that is not a release.
  await page.locator('[data-action="ui-level-simple"]').focus();
  await advanced(page).hover();
  await page.mouse.down();
  await connectOlder(page, worker);
  const early = await offer(page).count();
  await page.mouse.up();
  await expect(offer(page)).toBeVisible();
  await expect(advanced(page), `the press was lost; offers open while it was held: ${early}`).toHaveAttribute('aria-pressed', 'true');
  expect(early).toBe(0);
  // Once open it stays: a press on its own buttons does not make it step aside.
  await offer(page).locator('[data-action="firmware-offer-later"]').hover();
  await page.mouse.down();
  await expect(offer(page)).toBeVisible();
  await page.mouse.up();
  await expect(offer(page)).toHaveCount(0);
});

test('a Space press that began before the offer still counts', async ({ page }) => {
  const worker = await open(page);
  await advanced(page).focus();
  await page.keyboard.down('Space');
  await connectOlder(page, worker);
  const early = await offer(page).count();
  await page.keyboard.up('Space');
  await expect(offer(page)).toBeVisible();
  await expect(advanced(page), `the press was lost; offers open while it was held: ${early}`).toHaveAttribute('aria-pressed', 'true');
  expect(early).toBe(0);
});
