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

for (const scenario of ['X step', 'XY job', 'tool change']) {
  test('a real minute of idle heartbeats after ' + scenario, async ({ page }) => {
    test.setTimeout(120_000);
    const worker = await connect(page);
    const step = page.getByRole('button', { name: 'X+', exact: true }).first();
    const jog = async () => {
      const x = async () => ((await session(worker)).live as { mpo: { x: number } }).mpo.x;
      const before = await x();
      await step.press('ArrowRight');
      await expect.poll(x).not.toBe(before);
      await expect.poll(async () => (await session(worker)).base).toBe('IDLE_UNHOMED');
    };
    if (scenario === 'X step') {
      await jog();
    } else {
      await open(page, zigzag(6, [], scenario === 'tool change' ? ['T1 M6'] : []));
      await start(page);
      await expect.poll(() => phase(worker), { timeout: 25_000 }).toBe(scenario === 'tool change' ? 'toolChange' : 'done');
    }
    // Wait on the worker and board too. Advancing page.clock alone cannot exercise this.
    await page.waitForTimeout(60_000);
    await expect(page.locator('[data-position=freshness]')).toHaveClass(/lag-fresh/);
    await expect(page.locator('[data-region=dro] [data-lag]')).toHaveAttribute('data-lag', 'fresh');
    await expect(page.locator('[data-insight=block]')).toContainText('Live ·');
    if (scenario === 'tool change') return;
    await expect(step).toBeEnabled();
    await jog();
    const go = page.getByRole('button', { name: 'Go to X zero', exact: true }).first();
    await go.press('Enter');
    await expect(page.locator('[data-safety=C25]')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.locator('[data-action=probe-open]').press('Enter');
    await expect(page.locator('[data-action=probe-spindle]')).toBeVisible();
  });
}
