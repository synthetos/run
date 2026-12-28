import type { Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, open as openJob, phase, start, zigzag } from './jobFlow.ts';
import { expectOwnPause, traceEscape, tracePage, traceWorker } from './escapeTrace.ts';

// Seed the EventLog's own event array on a real RX/TX append. Do not inject
// synthetic bytes into the parser, endpoint, or the two measured writes.
async function seedHistory(worker: Worker): Promise<void> {
  const count = await worker.evaluate(() => new Promise<number>(resolve => {
    const push = Array.prototype.push;
    Array.prototype.push = function (this: unknown[], ...entries: unknown[]) {
      const e = entries[0] as { dir?: string; t?: number; bytes?: Uint8Array } | undefined;
      if (e?.bytes instanceof Uint8Array && typeof e.t === 'number' && (e.dir === 'rx' || e.dir === 'tx') && Object.isFrozen(e)) {
        Array.prototype.push = push;
        const bytes = new Uint8Array(32).fill(65);
        for (let i = 0; i < 131_072; i++) push.call(this, Object.freeze({ t: e.t, dir: 'rx', bytes: bytes.slice() }));
        resolve(this.length);
      }
      return push.apply(this, entries);
    };
  }));
  expect(count).toBeGreaterThanOrEqual(131_072);
}

for (const trigger of ['open', '50ms', '150ms', 'items']) {
  test(`Escape reaches both routes while opening a large report at ${trigger}`, async ({ page }) => {
    test.setTimeout(120_000);
    await tracePage(page);
    const worker = await connect(page);
    await page.locator('[data-job-step="run"]').click();
    const text = 'G21 G90 G17\n' + '(pass)\n'.repeat(979_998) + 'G1 X10 F60\nG1 X0\n'.repeat(10_000) + 'M30\n';
    await page.locator('[data-region="job"] [data-preview="file"]').setInputFiles({
      name: 'million.nc', mimeType: 'text/plain', buffer: Buffer.from(text),
    });
    await expect.poll(() => phase(worker), { timeout: 60_000 }).toBe('ready');
    // Worker readiness can precede the page's confirmation. start() only
    // ticks the box if it already exists, and this job requires the tick.
    await expect(page.locator('[data-job="confirm-start-box"]')).toBeVisible();
    await start(page);
    await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('running');
    await seedHistory(worker);
    await traceWorker(worker);
    await expectOwnPause(page, worker, 'SIM-EN-0001');
    await page.locator('.account-button').click();
    const open = page.locator('#account-menu [data-action="report-problem"]');
    await expect(open).toBeVisible();
    await page.evaluate(items => {
      const signal = () => console.debug('report press');
      if (items) {
        const observer = new MutationObserver(() => {
          if (!document.querySelector('.report-items')) return;
          observer.disconnect();
          signal();
        });
        observer.observe(document.body, { childList: true, subtree: true });
      } else document.querySelector('#account-menu [data-action="report-problem"]')!.addEventListener('click', signal, { once: true });
    }, trigger === 'items');
    expect(await phase(worker)).toBe('running');
    const signal = page.waitForEvent('console', { predicate: m => m.text() === 'report press' });
    const opening = open.click().then(async () => {
      if (trigger !== 'items') return;
      await page.locator('[data-report-kind="run"]').click();
      await page.locator('[data-action="report-next"]').click();
    });
    await signal;
    if (trigger === '50ms' || trigger === '150ms') await new Promise(resolve => setTimeout(resolve, parseInt(trigger, 10)));
    const trace = await traceEscape(page, worker);
    process.stdout.write('Report window ' + JSON.stringify({ trigger, sources: trace.sources, writes: trace.writes }) + '\n');
    await opening;
    expectRoutes(trace);
    if (trigger === 'items') {
      const attach = page.locator('#report-item-transcript');
      await expect(attach).toBeEnabled();
      await expect(attach).not.toBeChecked();
      await attach.check();
      await expect(page.locator('[data-report-preview=transcript]')).toContainText('+0.000');
      await expect(page.locator('[data-report-preview=gcode]')).toContainText('(pass)');
    }
  });
}

function expectRoutes(trace: Awaited<ReturnType<typeof traceEscape>>): void {
  for (const route of ['direct', 'broadcast']) {
    expect(trace.sources.filter(s => s.route === route), route).toHaveLength(1);
  }
  for (const source of trace.sources) {
    expect(source.route).not.toBe('unknown');
    if (source.route === 'poll') {
      expect(source.status).toMatchObject({ hold: 0, stat: 5, vel: expect.any(Number) });
    }
  }
  expect(trace.writes[0]).toBeGreaterThanOrEqual(0);
  expect(trace.writes[0]).toBeLessThan(100);
  expect(trace.writes.at(-1)).toBeLessThan(5000);
}

test('Escape on a held job sends only the two route writes over five seconds', async ({ page }) => {
  await tracePage(page);
  const worker = await connect(page);
  await openJob(page, zigzag(40));
  await start(page);
  await expect.poll(() => phase(worker)).toBe('running');
  await expectOwnPause(page, worker, 'SIM-EN-0001');
  await page.locator('.stop-button.pause').click();
  await expect.poll(() => phase(worker)).toBe('paused');
  expect(await worker.evaluate(() => {
    interface Port { endpoint: { device: { snapshot(): { hold: number } } } }
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: Port[] } }).__RUN_FAKE_SERIAL__;
    return registry.ports[0]?.endpoint.device.snapshot().hold;
  })).toBe(6);
  await traceWorker(worker);
  const trace = await traceEscape(page, worker);
  expectRoutes(trace);
  expect(trace.writes).toHaveLength(2);
});
