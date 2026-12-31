/**
 * Bench 201, 2026-12-31 (P1-1, reload-midjob): the page is reloaded in the middle of a job. The board finishes the
 * lines it has and rests with the spindle on, so nothing it reports says that the job was cut off. Run's own record
 * does, and it has to survive the reload.
 */
import type { Page, Worker } from '@playwright/test';
import { w6CutJobBody, w6CutJobBodySpindleOn, w6CutJobQuestion } from '../../../packages/safety/src/strings.ts';
import { expect, test } from './fixtures.ts';
import { connect, open, session, start, zigzag } from './jobFlow.ts';
import { MACHINE_WORKER_PATH } from './machineWorker.ts';
import { openPoweredBoard } from './poweredBoard.ts';

function writes(worker: Worker): Promise<string[]> {
  return worker.evaluate(() => {
    interface Port { endpoint: { transcript: { entries(): { kind: string; data: Uint8Array }[] } } }
    const { ports } = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: Port[] } }).__RUN_FAKE_SERIAL__;
    return (ports.at(-1)?.endpoint.transcript.entries() ?? [])
      .filter(e => e.kind === 'host-write').map(e => String.fromCharCode(...e.data));
  });
}

async function reload(page: Page): Promise<Worker> {
  const started = page.waitForEvent('worker', { predicate: w => MACHINE_WORKER_PATH.test(new URL(w.url()).pathname) });
  await page.reload();
  const worker = await started;
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  return worker;
}

for (const [width, height] of [[1280, 800], [390, 844]] as const) {
  test(`Spindle off can be pressed while the cut-off question is open, at ${width}`, async ({ page }) => {
    const before = await connect(page);
    await open(page, zigzag(120, ['M5'], ['M3 S1000']));
    await start(page);
    await expect.poll(async () => (await session(before)).job?.acked ?? 0, { timeout: 20_000 }).toBeGreaterThan(5);
    const worker = await reload(page);
    await page.setViewportSize({ width, height });
    await openPoweredBoard(worker, ['M3 S1000'], {}, true);
    const question = page.locator('[data-region="unknown-exits"]');
    await expect(question).toContainText(w6CutJobBodySpindleOn(), { timeout: 15_000 });
    const off = question.getByRole('button', { name: 'Spindle off', exact: true });
    await expect(off).toBeInViewport({ ratio: 1 });
    // A real click: it fails when anything lies over the button.
    await off.click();
    await expect.poll(() => writes(worker)).toContain('M5\n');
    expect((await writes(worker)).filter(line => /[!%~]/.test(line)), 'the board was at rest: no hold, no flush').toEqual([]);
    await expect(question).toContainText(w6CutJobBody());
    await expect(question).not.toContainText('The spindle is on.');
    await expect(off).toHaveCount(0);
    expect((await session(worker)).overlays).toContain('UNKNOWN');
  });
}

test('a reload in the middle of a job: the page says the job was cut off and that the spindle is on', async ({ page }) => {
  const before = await connect(page);
  await open(page, zigzag(120, ['M5'], ['M3 S1000']));
  await start(page);
  await expect.poll(async () => (await session(before)).job?.acked ?? 0, { timeout: 20_000 }).toBeGreaterThan(5);
  expect((await writes(before)).some(line => line.includes('M3 S1000'))).toBe(true);

  const worker = await reload(page);
  await openPoweredBoard(worker, ['M3 S1000'], {}, true);
  const question = page.locator('[data-region="unknown-exits"]');
  await expect(question.locator('#unknown-question-title')).toHaveText(w6CutJobQuestion(), { timeout: 15_000 });
  await expect(question).toContainText(w6CutJobBodySpindleOn());
  // The tool did move, so "It hasn't moved" is not an answer here.
  await expect(question.locator('[data-action="unknown-verify"]')).toHaveCount(0);
  await expect.poll(async () => (await session(worker)).reports.phase).toBe('done');
  expect((await writes(worker)).filter(line => /M[3457]|G0|G1|G28|[!%~]/.test(line)), 'Run changes nothing by itself').toEqual([]);

  // Stop job works beside the question, turns the spindle off, and does not answer it.
  await page.locator('[data-region="machine-strip"] [data-action="stop-job"]').click();
  await expect.poll(() => writes(worker)).toContain('M5\n');
  await expect(question).not.toContainText('The spindle is on.');
  await expect(question).toContainText(w6CutJobBody());
  expect((await session(worker)).overlays).toContain('UNKNOWN');

  await question.locator('[data-action="unknown-later"]').click();
  await page.locator('[data-job-step="run"]').click();
  await expect(page.locator('[data-ready-item="machine"]')).toHaveAttribute('data-mark', 'blocked');
  await expect(page.locator('[data-action="start-job"]')).toBeDisabled();
});
