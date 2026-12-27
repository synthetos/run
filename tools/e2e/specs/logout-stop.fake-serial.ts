import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { fakeRecords, setupRecord, stubAccount } from './accountRecords.ts';
import { machineWorker } from './machineWorker.ts';
import { connect } from './wizardPage.ts';
// Force the ordering at the worker boundary. Loopback cannot complete the hosted C1 flow.
async function delayedLogout(page: Page, worker: Worker) {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/auth/logout', async route => {
    await wait;
    await route.fulfill({ status: 204 });
  });
  const posting = page.waitForRequest('**/auth/logout');
  await page.locator('[data-region="rail"] [data-view="settings"]').click();
  await page.locator('[data-screen="settings"] [data-action="sign-out"]').click();
  await posting;
  await connect(worker);
  await expect(page.locator('.stop-button.pause')).toBeEnabled();
  const response = page.waitForResponse('**/auth/logout');
  release();
  await response;
  return '[data-gate="sign-in"]';
}

for (const width of [1280, 390]) {
  test(`a port opening during sign-out keeps stops available at ${width}px until disconnect`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
    await stubAccount(page);
    await fakeRecords(page, [setupRecord({ dismissed: true })]);
    const worker = await machineWorker(page);
    const gate = page.locator(await delayedLogout(page, worker));
    await expect(gate).toBeVisible();
    const strip = page.locator('.statebar');
    await expect(page.locator('.app')).not.toHaveAttribute('inert', '', { timeout: 2000 });
    for (const child of ['.topbar', '.body', '.footer']) await expect(page.locator('.app > ' + child)).toHaveAttribute('inert', '');
    await expect(gate.locator('a')).toHaveCount(0);
    for (const action of ['Pause', 'Stop job']) {
      const from = (await writes(worker)).length;
      await strip.locator(action === 'Pause' ? '.stop-button.pause' : '[data-action="stop-job"]').click({ timeout: 3000 });
      await expect.poll(async () => (await writes(worker)).slice(from)).toContain('!');
      if (action === 'Stop job') await expect.poll(async () => (await writes(worker)).slice(from)).toContain('M5\n');
      await expect(gate).toBeVisible();
    }
    await strip.locator('[data-action="disconnect"]').click();
    await expect(page.locator('.app')).toHaveAttribute('inert', '');
    await expect(gate.locator('[data-action="sign-in"]')).toBeVisible();
  });
}
function writes(worker: Worker): Promise<string[]> {
  return worker.evaluate(() => {
    type Entry = { kind: string; data: Uint8Array };
    type Port = { endpoint: { transcript: { entries(): Entry[] } } };
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: Port[] } }).__RUN_FAKE_SERIAL__;
    return (registry.ports[0]?.endpoint.transcript.entries() ?? [])
      .filter(e => e.kind === 'host-write').map(e => String.fromCharCode(...e.data));
  });
}
