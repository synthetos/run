/**
 * The machine Web Lock of a tab's OWN worker (owner report 2026-11-19: one
 * tab, after a firmware update, Recovery and a reload, said "Machine is
 * controlled in another tab" and showed W29).
 *
 * The firmware path connects the worker without LIVE entry (Reconnect,
 * Start firmware, the post-flash reconnect), and every Connect holds the
 * lock while it is still `opening`. In those states the tab's own worker
 * holds the lock while the tab is not LIVE. That is not another tab: no
 * observer bar, and no W29 when the lock goes. A real second tab still
 * observes and is told when the lock goes: quietly here, after a Disconnect
 * at rest (tab-stop.fake-serial.ts has W29).
 */
import type { Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { heldLocks, machineWorker, request } from './machineWorker.ts';

const PORT = { usbVendorId: 0x0403, usbProductId: 0x6015, grantIndex: 0 } as const;
const BOARD = 'SIM-EN-0001';

async function connectedOutsideLiveEntry(worker: Worker): Promise<void> {
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect
    .poll(async () => ((await request(worker, { v: 3, kind: 'status' })) as { status: { session: { base: string } } }).status.session.base, { timeout: 10_000 })
    .toBe('IDLE_UNHOMED');
}

test("a tab's own worker lock is never 'another tab'; a real second tab still observes it and is told when it goes", async ({ page }) => {
  // The fixture also fails the test on a W29 on this page; this spec watches the observer bar as well.
  const worker = await machineWorker(page);
  await page.evaluate(() => {
    const seen = ((globalThis as unknown as { __seen: Set<string> }).__seen = new Set<string>());
    new MutationObserver(() => {
      if (document.querySelector('[data-safety="W29"]') !== null) seen.add('W29');
      if (document.querySelector('[data-observer="controlled"]') !== null) seen.add('observer');
    }).observe(document.body, { childList: true, subtree: true });
  });
  await connectedOutsideLiveEntry(worker);
  await expect.poll(() => heldLocks(page, 'synthetos-machine:')).toEqual([`synthetos-machine:${BOARD}`]);

  const tabB = await page.context().newPage();
  await tabB.goto('/');
  await expect(tabB.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect(tabB.locator('[data-observer="controlled"]')).toContainText(BOARD);
  // Several lock polls (250 ms each) have run in tab A by now.
  await expect(page.locator('[data-observer="controlled"]')).toHaveCount(0);

  expect(await request(worker, { v: 3, kind: 'close' })).toMatchObject({ ok: true });
  await expect(tabB.locator('[data-action="dismiss-w29"]')).toBeVisible();
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => [...(globalThis as unknown as { __seen: Set<string> }).__seen])).toEqual([]);
});

/** Every write the worker made to the simulated board, as text. */
function writes(worker: Worker): Promise<string[]> {
  return worker.evaluate(() => {
    interface Entry {
      readonly kind: string;
      readonly data: Uint8Array;
    }
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: { endpoint: { transcript: { entries(): readonly Entry[] } } }[] } }).__RUN_FAKE_SERIAL__;
    return (registry?.ports[0]?.endpoint.transcript.entries() ?? []).filter((e) => e.kind === 'host-write').map((e) => String.fromCharCode(...e.data));
  });
}

test('in the own-lock, not-LIVE state Pause and Stop job stay available and reach this tab worker (D1, SAFETY §4.4)', async ({ page }) => {
  const worker = await machineWorker(page);
  await connectedOutsideLiveEntry(worker);
  const pause = page.locator('[data-region="stop-controls"] .stop-button.pause').first();
  const stopJob = page.locator('[data-region="stop-controls"] [data-action="stop-job"]').first();
  await expect(pause).toBeEnabled();
  await expect(stopJob).toBeEnabled();
  const before = (await writes(worker)).filter((w) => w === '!').length;
  await pause.click();
  await expect.poll(async () => (await writes(worker)).filter((w) => w === '!').length).toBeGreaterThan(before);
  // Phase 1 answers Stop job with `!` (SAFETY §4.4 READ_ONLY row).
  const paused = (await writes(worker)).filter((w) => w === '!').length;
  await stopJob.click();
  await expect.poll(async () => (await writes(worker)).filter((w) => w === '!').length).toBeGreaterThan(paused);
  await expect(page.locator('[data-observer="controlled"]')).toHaveCount(0);
});
