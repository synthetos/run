/**
 * Stop job whose M5 the board never gets (W-2): the "Machine message" window says first that the spindle and coolant may
 * still be on. It fits without scrolling, with Pause and Stop job free above it, and a second stop takes the words away.
 */
import { expect, test } from './fixtures.ts';
import { connect, open, phase, start, zigzag } from './jobFlow.ts';

const MAY_BE_ON = "The spindle and coolant may still be on: use your E-stop or the controller's own stop.";

test('a stop that could not turn the spindle off says so in the message window', async ({ page }, testInfo) => {
  const worker = await connect(page);
  await open(page, zigzag(200, [], ['M3 S16000']));
  await start(page);
  await expect.poll(() => phase(worker), { timeout: 10_000 }).toBe('running');
  await worker.evaluate(() => {
    const { ports } = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: { endpoint: { hostWrite(bytes: Uint8Array): void } }[] } }).__RUN_FAKE_SERIAL__;
    const endpoint = ports.at(-1)!.endpoint;
    const send = endpoint.hostWrite.bind(endpoint);
    let lost = 0;
    endpoint.hostWrite = (bytes) => {
      if (lost < 2 && new TextDecoder().decode(bytes).trim() === 'M5') lost++;
      else send(bytes);
    };
  });
  const stop = page.locator('.statebar').getByRole('button', { name: 'Stop job' });
  await stop.click();
  const notice = page.locator('[data-event-notice="fault"] p');
  const words = `Fault. ${MAY_BE_ON} The machine did not answer a command. Press Stop job, then acknowledge the fault.`;
  await expect(notice).toHaveText(words, { timeout: 15_000 });
  // OK closes it; the next stop fails as well, so it comes again.
  await page.locator('[data-action="dismiss-notice"]').click();
  await expect(notice).toHaveCount(0);
  await stop.click();
  await expect(notice).toHaveText(words, { timeout: 15_000 });
  for (const [width, height] of [[1280, 800], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await expect(notice).toBeInViewport({ ratio: 1 });
    await expect(page.locator('[data-action="dismiss-notice"]')).toBeInViewport({ ratio: 1 });
    expect(await page.locator('.banner-stack').evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    await stop.click({ trial: true });
    await page.screenshot({ path: testInfo.outputPath(`message-${String(width)}.png`) });
  }
  // Hidden for good: no window, and the line at the top goes on saying it until a stop has turned them off (MW-4).
  await page.locator('[data-action="hide-notice"]').click();
  await expect(notice).toHaveCount(0);
  const line = page.locator('.statebar').getByText(MAY_BE_ON);
  for (const [width, height] of [[390, 844], [1280, 800]] as const) {
    await page.setViewportSize({ width, height });
    await expect(line).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath(`hidden-${String(width)}.png`) });
  }
  await stop.click();
  await expect(page.locator('.statebar').getByText('The machine did not answer a command.')).toBeVisible({ timeout: 15_000 });
  await expect(line).toHaveCount(0);
  await expect(notice).toHaveCount(0);
});
