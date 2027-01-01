/** Start as soon as it is on after a job, while the board's other offsets are still being read. */
import type { Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, open, phase, session, settled, start, zigzag } from './jobFlow.ts';
import { request } from './machineWorker.ts';

const confirm = { unhomed: true, workZero: true, spindle: true, travel: null };
const going = /^(running|ending)$/;

/** Asked of the worker, not of the page: the first moment lasts some milliseconds. */
async function startAtOnce(worker: Worker): Promise<unknown> {
  for (;;) {
    const s = await session(worker) as unknown as { job: { phase: string }; connectionReads: string | null; startReads?: string | null };
    if (s.job.phase === 'done' && (s.startReads ?? s.connectionReads) === null) break;
  }
  return request(worker, { v: 3, kind: 'job', command: { op: 'start', breakpoints: [], confirm } });
}

test('the session takes Start from the first moment it says that it may', async ({ page }) => {
  test.setTimeout(90_000);
  const worker = await connect(page);
  await open(page, zigzag(6));
  await start(page);
  for (let run = 0; run < 3; run += 1) {
    await expect.poll(() => phase(worker)).toMatch(going);
    expect(await startAtOnce(worker)).toMatchObject({ ok: true });
  }
});

test('the same file starts again from the page, and its tick stays', async ({ page }) => {
  test.setTimeout(90_000);
  const worker = await connect(page);
  await open(page, zigzag(6));
  await start(page);
  for (let run = 0; run < 3; run += 1) {
    await expect.poll(() => phase(worker)).toMatch(going);
    await page.locator('[data-action="run-again"]').click({ timeout: 20_000 });
    const tick = await settled(page.locator('[data-job="confirm-start-box"]'));
    await tick.check();
    await page.waitForTimeout(300);
    await expect(tick).toBeChecked();
    await start(page);
    await expect(page.locator('[data-action="refused-ok"]')).toHaveCount(0);
  }
});
