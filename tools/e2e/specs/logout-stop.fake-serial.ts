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
    await expect(gate).toContainText('Disconnect the machine to sign in.', { timeout: 1200 });
    const dir = process.env['RUN_SCREENSHOTS_DIR'];
    if (dir) {
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        await page.screenshot({ path: `${dir}/logout-${width}-${colorScheme}.png`, animations: 'disabled' });
      }
    }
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

test('signed-out observer cannot reach Connect or its checklist by pointer or keyboard', async ({ page }) => {
  const worker = await machineWorker(page);
  await connect(worker);
  const observer = await page.context().newPage();
  await observer.route('**/api/session', route => route.fulfill({ json: { account: null, signIn: true } }));
  await observer.goto('/');
  await expect(observer.locator('[data-gate="sign-in"]')).toBeVisible();
  const strip = observer.locator('.statebar');
  const pause = strip.locator('.stop-button.pause');
  await expect(pause).toBeEnabled();
  const area = strip.locator('[data-region="strip-connection"]');
  await expect(area).toHaveAttribute('inert', '');
  const button = area.locator('[data-action="connect"]');
  await expect(button).toBeVisible();
  const point = await button.evaluate(el => {
    const r = el.getBoundingClientRect();
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    return { x, y, inside: el.contains(document.elementFromPoint(x, y)) };
  });
  expect(point.inside).toBe(false);
  await observer.mouse.click(point.x, point.y);
  await pause.focus();
  await observer.keyboard.press('Tab');
  await expect(strip.locator('[data-action="stop-job"]')).toBeFocused();
  for (let i = 0; i < 10; i++) {
    await observer.keyboard.press('Tab');
    expect(await area.evaluate(el => el.contains(document.activeElement))).toBe(false);
  }
  await expect(observer.locator('.strip-dialog, [data-entry="c1"], [data-entry="refused"]')).toHaveCount(0);
  const from = (await writes(worker)).length;
  await pause.click();
  await expect.poll(async () => (await writes(worker)).slice(from)).toContain('!');
});
