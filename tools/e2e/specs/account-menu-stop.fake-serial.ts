import { expectFullView } from './layoutEvidence.ts';
import type { Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, open, phase, session, start, zigzag } from './jobFlow.ts';
import { fakeRecords, setupRecord, stubAccount } from './accountRecords.ts';

function stopWrites(worker: Worker): Promise<string[]> {
  return worker.evaluate(() => {
    type Entry = { readonly kind: string; readonly data: Uint8Array };
    type Port = { endpoint: { transcript: { entries(): readonly Entry[] } } };
    const port = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: Port[] } }).__RUN_FAKE_SERIAL__.ports.at(-1);
    if (port === undefined) throw new Error('Missing fake serial port');
    return port.endpoint.transcript.entries()
      .filter(e => e.kind === 'host-write')
      .map(e => String.fromCharCode(...e.data))
      .filter(write => ['!', '%', 'M5\n', 'M9\n', 'G90\n', '~'].includes(write));
  });
}

for (const width of [1280, 390]) {
  for (const action of ['Pause', 'Stop job']) {
    test(`${action} reaches the running job with the account menu open at ${width}px`, async ({ page }) => {
      await stubAccount(page);
      await fakeRecords(page, [setupRecord({ dismissed: true, step: 7, done: [1, 2, 3, 4, 5, 6, 7] })]);
      const worker = await connect(page);
      await open(page, zigzag(60));
      await start(page);
      await expect.poll(async () => (await session(worker)).job?.acked ?? 0, { timeout: 20_000 }).toBeGreaterThan(5);
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      await page.locator('.account-button').click();
      const menu = page.locator('#account-menu');
      await expect(menu).toBeVisible();
      const from = (await stopWrites(worker)).length;
      const stop = action === 'Stop job';
      const strip = page.locator('[data-region="machine-strip"]');
      await strip.locator(stop ? '[data-action="stop-job"]' : '.stop-button.pause').click({ timeout: 3000 });
      await expect.poll(() => phase(worker), { timeout: 15_000 }).toBe(stop ? 'stopped' : 'paused');
      // Direct and broadcast requests both feedhold. Polls can repeat ! until the board holds.
      await expect.poll(async () => (await stopWrites(worker)).slice(from).join(''))
        .toMatch(stop ? /^!{2,}%M5\nM9\nG90\n$/ : /^!{2,}$/);
      await expectFullView(menu);
      await expectFullView(menu.locator('.account-id'));
      await menu.locator('[data-action="report-problem"]').click({ trial: true });
    });
  }
}

test('an observer can reach both stops from the account menu while another tab owns the port', async ({ page }) => {
  const worker = await connect(page);
  const observer = await page.context().newPage();
  await observer.setViewportSize({ width: 1280, height: 800 });
  await stubAccount(observer);
  await fakeRecords(observer, [setupRecord({ dismissed: true })]);
  await observer.goto('/');
  await expect(observer.locator('[data-observer="controlled"]')).toBeVisible();
  await observer.locator('.account-button').click();
  const menu = observer.locator('#account-menu');
  const strip = observer.locator('[data-region="machine-strip"]');
  for (const selector of ['.stop-button.pause', '[data-action="stop-job"]']) {
    await expect(menu).toBeVisible();
    const from = (await stopWrites(worker)).length;
    await strip.locator(selector).click({ timeout: 3000 });
    await expect.poll(async () => (await stopWrites(worker)).slice(from)).toContain('!');
  }
});
