/** A zero pressed while the board does not answer a read: it is not sent, and the open Jog tab says so. */
import { expect, test } from './fixtures.ts';
import { machineWorker, request } from './machineWorker.ts';
import { PORT, session } from './jobFlow.ts';

const NOT_SENT = 'Not sent: the board did not answer in time.';

test('a zero that was not sent says so in the open Jog tab, until the next press', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const worker = await machineWorker(page);
  await request(worker, { v: 3, kind: 'open', port: PORT });
  await expect.poll(() => session(worker)).toMatchObject({ reports: { phase: 'done' } });
  await page.locator('[data-action=ui-level-advanced]').click();
  await page.locator('#insp-tab-jog').click();
  const jog = page.locator('.sec-jog');
  const zero = page.getByRole('button', { name: 'Set X work zero here' });
  await expect(zero).toBeEnabled();
  // The next read by hand never reaches the board.
  await worker.evaluate(() => {
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: { endpoint: { hostWrite(bytes: Uint8Array): void } }[] } }).__RUN_FAKE_SERIAL__;
    const endpoint = registry.ports.at(-1)!.endpoint;
    const send = endpoint.hostWrite.bind(endpoint);
    let lost = false;
    endpoint.hostWrite = (bytes) => {
      if (lost || new TextDecoder().decode(bytes).trim() !== '{"sys":null}') return send(bytes);
      lost = true;
    };
  });
  expect(await request(worker, { v: 3, kind: 'read', tokens: ['sys'] })).toMatchObject({ ok: true });
  await zero.click();
  await expect(jog).toContainText(NOT_SENT);
  await page.screenshot({ path: testInfo.outputPath('not-sent-jog.png') });
  await expect(jog.getByRole('button', { name: 'X+', exact: true })).toBeEnabled();
  await jog.getByRole('button', { name: 'X+', exact: true }).click();
  await expect(jog).not.toContainText('Not sent');
});
