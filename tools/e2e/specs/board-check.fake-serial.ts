/** Escape during the board's own file validation, independent of preview rendering. */
import type { Page, Worker } from '@playwright/test';
import { expectOwnPause, traceEscape, tracePage, traceWorker } from './escapeTrace.ts';
import { expect, test } from './fixtures.ts';
import { machineWorker, request } from './machineWorker.ts';

const marker = 'G1 X10 Y5 F800 (board-check marker)';
const signal = 'entered marked board line';

async function connect(page: Page) {
  await tracePage(page);
  const worker = await machineWorker(page);
  const port = { usbVendorId: 0x0403, usbProductId: 0x6015, grantIndex: 0 };
  expect(await request(worker, { v: 3, kind: 'open', port })).toMatchObject({ ok: true });
  await expect.poll(async () => {
    const reply = await request(worker, { v: 3, kind: 'status' }) as { status: { session: { base: string } } };
    return reply.status.session.base;
  }, { timeout: 10_000 }).toBe('IDLE_UNHOMED');
  await traceWorker(worker);
  await expectOwnPause(page, worker, 'SIM-EN-0001');
  return worker;
}

// Observe findControlByte on one physical line in the machine worker. Neither the
// whole-file hash nor any page-side preview can match this exact string.
async function watchLine(worker: Worker) {
  await worker.evaluate(({ marker, signal }) => {
    const read = String.prototype.charCodeAt;
    String.prototype.charCodeAt = function (this: string, index: number) {
      if (index === 0 && this.length === marker.length && String(this) === marker) {
        String.prototype.charCodeAt = read;
        console.debug(signal);
      }
      return read.call(this, index);
    };
  }, { marker, signal });
}

function million(line: number) {
  const pair = 'G1 X10 Y5 F800\nG1 X0 Y0\n';
  const prefix = pair.repeat(Math.floor((line - 1) / 2)) + (line % 2 === 0 ? 'G1 X10 Y5 F800\n' : '');
  return prefix + marker + '\n' + (line % 2 ? 'G1 X0 Y0\n' : '') + pair.repeat(Math.floor((1_000_000 - line) / 2));
}

for (const line of [1, 500_000, 1_000_000]) {
  test(`Escape during board check at line ${line} reaches the wire under 100 ms`, async ({ page }) => {
    test.setTimeout(120_000);
    const worker = await connect(page);
    await watchLine(worker);
    const entered = page.waitForEvent('console', { predicate: msg => msg.text() === signal, timeout: 90_000 });
    const command = { op: 'load', name: 'million.nc', text: million(line), c22: false };
    const loading = request(worker, { v: 3, kind: 'job', command });
    await entered;
    const trace = await traceEscape(page, worker);
    expect(await loading).toMatchObject({ ok: true });
    expect(trace.writes[0]).toBeGreaterThanOrEqual(0);
    expect(trace.writes[0]).toBeLessThan(100);
    expect(trace.writes).toHaveLength(2);
    expect(trace.writes[1]).toBeLessThan(5000);
  });
}

test('an uninterrupted million-line load eventually commits its whole plan', async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await connect(page);
  const command = { op: 'load', name: 'million.nc', text: million(1), c22: false };
  expect(await request(worker, { v: 3, kind: 'job', command })).toMatchObject({ ok: true });
  await expect.poll(async () => {
    const reply = await request(worker, { v: 3, kind: 'status' }) as { status: { session: { job: { phase: string; total: number } } } };
    const { phase, total } = reply.status.session.job;
    if (phase !== 'loading') console.log({ phase, total });
    return phase;
  }, { timeout: 60_000 }).not.toBe('loading');
  expect(await request(worker, { v: 3, kind: 'status' })).toMatchObject({ status: { session: { job: { phase: 'ready', total: 1_000_000 } } } });
});
