import { expect, test } from './fixtures.ts';
import { connect, open, phase, session, start, zigzag } from './jobFlow.ts';

test('the live marker survives every animation frame while lines stream', async ({ page }) => {
  // Use the SVG renderer so that each displayed marker is observable in the DOM.
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = new Proxy(get, {
      apply(target, canvas, args) {
        return String(args[0]).startsWith('webgl') ? null : Reflect.apply(target, canvas, args);
      },
    });
  });
  const worker = await connect(page);
  await open(page, zigzag(180).replaceAll('F800', 'F3000'));
  await expect(page.locator('[data-preview=marker]')).toBeAttached();
  await start(page);
  await expect.poll(() => phase(worker)).toBe('running');
  const before = (await session(worker)).job!.sent;
  await worker.evaluate(() => {
    type Port = { endpoint: { device: { setReportSuppression(on: boolean): void } } };
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: Port[] } }).__RUN_FAKE_SERIAL__;
    registry.ports.at(-1)?.endpoint.device.setReportSuppression(true);
  });
  const frames = await page.evaluate(() => new Promise<{ total: number; missing: number }>(resolve => {
    const from = performance.now();
    let total = 0;
    let missing = 0;
    function frame() {
      total++;
      if (!document.querySelector('[data-preview=marker]')) missing++;
      if (performance.now() - from < 4500) requestAnimationFrame(frame);
      else resolve({ total, missing });
    }
    requestAnimationFrame(frame);
  }));
  expect(await phase(worker)).toBe('running');
  expect((await session(worker)).job!.sent).toBeGreaterThan(before);
  expect(frames.total).toBeGreaterThan(10);
  await expect(page.locator('[data-preview=marker]')).toHaveClass(/lag-red/, { timeout: 900 });
  expect(frames).toMatchObject({ missing: 0 });
});
