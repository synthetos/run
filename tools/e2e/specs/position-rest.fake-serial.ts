import { expect, test } from './fixtures.ts';
import { connect, open, phase, session, start, zigzag } from './jobFlow.ts';

async function svgMarker(page: import('@playwright/test').Page) {
  // Use the SVG renderer so that each displayed marker is observable in the DOM.
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = new Proxy(get, {
      apply(target, canvas, args) {
        return String(args[0]).startsWith('webgl') ? null : Reflect.apply(target, canvas, args);
      },
    });
  });
}

test('the live marker survives every animation frame while lines stream', async ({ page }) => {
  await svgMarker(page);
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

test('warm-up and mid-job dwell keep the chip, DRO, marker and Planner current on every frame', async ({ page }) => {
  await svgMarker(page);
  await connect(page);
  await open(page, 'G21 G90\nM3 S1000\nG4 P5\nG1 X10 F600\nG4 P10\nG1 X0\nM30\n');
  await expect(page.locator('[data-preview=marker]')).toBeAttached();
  await expect(page.locator('[data-insight-row=age]')).toContainText('Live ·');
  const monitor = await page.evaluateHandle(() => {
    const failures = new Set<string>();
    let frames = 0;
    let frame = 0;
    function sample() {
      frames++;
      for (const selector of ['[data-position=freshness]', '[data-region=dro] [data-lag]', '[data-preview=marker]']) {
        const el = document.querySelector(selector);
        // Once the job ends, the planned marker is neutral until the
        // endpoint read restores the missing coordinate.
        const x = document.querySelector('[data-position-axis=x] [data-position=machine]')?.textContent;
        if (selector === '[data-preview=marker]' && el?.classList.contains('lag-none') && x && !/\d/.test(x)) continue;
        if (!el?.classList.contains('lag-fresh')) failures.add(selector + ': ' + String(el?.getAttribute('class')));
      }
      const age = document.querySelector('[data-insight-row=age]')?.textContent;
      if (!age?.includes('Live ·')) failures.add(String(age));
      frame = requestAnimationFrame(sample);
    }
    sample();
    return () => {
      cancelAnimationFrame(frame);
      return { frames, failures: Array.from(failures) };
    };
  });
  await start(page);
  // Observe both dwell exits. The separate job-end test covers draining.
  for (const target of [10, 0]) {
    await page.waitForFunction(x => {
      const value = document.querySelector('[data-position-axis=x] [data-position=machine]')?.textContent;
      return value && parseFloat(value) === x;
    }, target);
  }
  const result = await monitor.evaluate(stop => stop());
  expect(result.frames).toBeGreaterThan(10);
  expect(result.failures).toEqual([]);
});
