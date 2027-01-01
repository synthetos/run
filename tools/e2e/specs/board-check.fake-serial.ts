/** Escape during the board's own file validation, independent of preview rendering. */
import type { Page, Worker } from '@playwright/test';
import { expectOwnPause, traceEscape, tracePage, traceWorker } from './escapeTrace.ts';
import { expect, test } from './fixtures.ts';
import { machineWorker, motion, request } from './machineWorker.ts';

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

async function stateOf(worker: Worker) {
  const reply = await request(worker, { v: 3, kind: 'status' }) as {
    status: { session: { values: Record<string, { at: number }>; motion: unknown; job: { phase: string; report?: { travel?: { confirm?: { text: string } } } } } };
  };
  return reply.status.session;
}

async function begin(worker: Worker) {
  const travel = (await stateOf(worker)).job.report?.travel?.confirm?.text ?? null;
  const confirm = { unhomed: true, workZero: true, spindle: true, travel };
  expect(await request(worker, { v: 3, kind: 'job', command: { op: 'start', breakpoints: [], confirm } })).toMatchObject({ ok: true });
}

async function changeZero(worker: Worker) {
  await begin(worker);
  await expect.poll(async () => (await stateOf(worker)).job.phase, { timeout: 60_000 }).toBe('toolChange');
  const before = (await stateOf(worker)).values['g54']!.at;
  const zero = { op: 'setZero', axes: ['z'] };
  expect(await motion(worker, zero)).toMatchObject({ ok: true });
  // The motion ends before the four setZero read-backs arrive. Wait for the last one.
  await expect.poll(async () => {
    const { motion, values } = await stateOf(worker);
    // The old group is removed while the readback is pending.
    const offset = values['g54'];
    return motion === null && offset !== undefined && offset.at > before && (values['pos']?.at ?? 0) >= offset.at
      && (values['mpo']?.at ?? 0) >= (values['pos']?.at ?? 0);
  }, { timeout: 10_000 }).toBe(true);
}

for (const stage of ['Start', 'Resume']) {
  test(`Escape during ${stage} replay reaches the wire under 100 ms`, async ({ page }) => {
    test.setTimeout(120_000);
    const worker = await connect(page);
    const text = million(10_000).replace('G1 X10 Y5 F800\nG1 X0 Y0\nG1 X10 Y5 F800', 'G21 G90 G17\nG1 Z5 F600\nT1 M6');
    const command = { op: 'load', name: 'million.nc', text, c22: false };
    expect(await request(worker, { v: 3, kind: 'job', command })).toMatchObject({ ok: true });
    await expect.poll(async () => (await stateOf(worker)).job.phase, { timeout: 60_000 }).toBe('ready');
    if (stage === 'Resume') await changeZero(worker);
    await watchLine(worker);
    const entered = page.waitForEvent('console', { predicate: msg => msg.text() === signal, timeout: 60_000 });
    const action = stage === 'Start' ? begin(worker) : request(worker, {
      v: 3, kind: 'job', command: { op: 'resume', skip: false, spindleRestart: false },
    });
    if (stage === 'Resume') await Promise.race([entered, action.then(result => { throw Error(JSON.stringify(result)); })]);
    else await entered;
    const trace = await traceEscape(page, worker);
    expect(trace.writes[0]).toBeGreaterThanOrEqual(0);
    expect(trace.writes[0]).toBeLessThan(100);
    expect(trace.writes).toHaveLength(2);
    expect(trace.writes[1]).toBeLessThan(5000);
    if (stage === 'Resume') expect(await action).toMatchObject({ ok: false });
    else await action;
    expect((await stateOf(worker)).job.phase).toBe(stage === 'Resume' ? 'toolChange' : 'failed');
  });
}
