/**
 * "Use the machine's work zero" in Place job (owner, 2026-11-09, OD-28), in the built app (fake-serial TEST
 * build): it is offered only once the board is connected and the machine position is set; choosing it places the
 * job at the board's work zero and Run's zero check compares against it (so C31, shown for a difference, is not). It is display and plan only:
 * the board's work offsets are the same before and after.
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { machineWorker, request } from './machineWorker.ts';
import { PORT, session, zigzag } from './jobFlow.ts';

/** Every write to the simulated board, as text (as motion.fake-serial.ts reads them). */
function writes(worker: Worker): Promise<string[]> {
  return worker.evaluate(() => {
    interface Entry {
      readonly kind: string;
      readonly data: Uint8Array;
    }
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: { endpoint: { transcript: { entries(): readonly Entry[] } } }[] } }).__RUN_FAKE_SERIAL__;
    return (registry?.ports.at(-1)?.endpoint.transcript.entries() ?? []).filter((e) => e.kind === 'host-write').map((e) => String.fromCharCode(...e.data));
  });
}

async function placeJob(page: Page, program: string, switches = false) {
  await page.setViewportSize({ width: 1280, height: 720 });
  const worker = await machineWorker(page);
  if (switches) await worker.evaluate(() => {
    const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: unknown[]; next?: unknown } };
    scope.__RUN_FAKE_SERIAL__ ??= { ports: [] };
    scope.__RUN_FAKE_SERIAL__.next = { eeprom: {
      __layout: 10002, xsn: 1, xsv: 1500, xtm: 100, ysn: 1, ysv: 1500, ytm: 100, zsx: 1, zsv: 1500, ztm: 10, aam: 3,
    } };
  });
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).base, { timeout: 10_000 }).toBe('IDLE_UNHOMED');
  await page.locator('[data-job-step="run"]').click();
  await page.locator('[data-region="job"] [data-preview="file"]').setInputFiles({ name: 'job.nc', mimeType: 'text/plain', buffer: Buffer.from(program) });
  await expect(page.locator('[data-ready-item="file"]')).toHaveAttribute('data-mark', 'done', { timeout: 15_000 });
  // Not homed: not offered.
  await page.locator('[data-job-step="zero"]').click();
  const place = page.locator('[data-job-panel="zero"]');
  await expect(place.locator('[data-place="zero-source"]')).toHaveCount(0);
  await page.locator('[data-job-step="run"]').click();
  if (switches) {
    expect(await request(worker, { v: 3, kind: 'motion', command: { op: 'home', axes: ['x', 'y', 'z'] } })).toMatchObject({ ok: true });
    await expect.poll(async () => (await session(worker)).base, { timeout: 15_000 }).toBe('IDLE_HOMED');
  } else {
    await page.getByRole('button', { name: /Set (the )?machine zero here, without homing/ }).first().click();
    await page.locator('[data-region="home-quick"] button', { hasText: 'Set machine position' }).click();
    await expect(page.locator('[data-homed-by="hand"]').first()).toContainText('Position set by hand');
    expect((await session(worker)).base).toBe('IDLE_UNHOMED');
  }
  const from = (await writes(worker)).length;
  await page.locator('[data-job-step="zero"]').click();
  const source = place.locator('[data-place="zero-source"]');
  await place.locator('.job-more > button').click();
  await expect(source).toBeVisible();
  await source.getByRole('button', { name: 'The board’s work zero' }).click();
  // One plain sentence; the numbers are Advanced's "Work zero · machine mm".
  await expect(place.locator('[data-place="machine-zero"]')).toHaveText('Placed at the machine’s work zero. Nothing is sent to the board.');
  // No point on the stock to pick here, so no "Use …" suggestion.
  await expect(place.locator('[data-action="place-use-fit"]')).toHaveCount(0);
  // The step says where zero is, not the stock point it no longer uses.
  await expect(page.locator('[data-job-step="zero"]')).toContainText('machine’s work zero');
  // The stock point and its offsets step aside; the margins come from the board's zero.
  await expect(place.getByRole('radiogroup', { name: 'Zero point on the stock' })).toHaveCount(0);
  await expect(place.locator('[data-place="margins"]')).toBeVisible();
  await page.locator('[data-job-step="run"]').click();
  // The Run step's list (0.5.14): the work zero matches the plan; the full comparison is the work zero note.
  await expect(page.locator('[data-ready-summary="zero"]')).toHaveText('Matches your plan.');
  await expect(page.locator('[data-note="zero"]')).toContainText('The board’s work zero is where you planned it: the machine’s work zero');
  return { worker, from, source, place };
}

for (const key of ['Enter', 'Space']) {
  test(`a matching plan with no warnings starts directly from ${key}`, async ({ page }) => {
    const { worker } = await placeJob(page, zigzag(24), true);
    await expect(page.locator('[data-job="confirm-start"]')).toHaveCount(0);
    const start = page.locator('[data-action="start-job"]');
    await start.focus();
    await page.keyboard.press(key);
    await expect.poll(async () => (await session(worker)).job?.phase).toBe('running');
    await expect(page.locator('[data-safety="C30"]')).toHaveCount(0);
  });
}

test('manual position matches the plan but still needs unhomed confirmation', async ({ page }) => {
  await placeJob(page, zigzag(24));
  await expect(page.locator('[data-job="confirm-start-box"]')).toBeVisible();
  await expect(page.locator('[data-action="start-job"]')).toBeDisabled();
});

test('a matching work zero is named without C31 when the spindle requires confirmation', async ({ page }) => {
  test.setTimeout(90_000);
  const { worker, from, source, place } = await placeJob(page, zigzag(4, ['M5'], ['M3 S12000']));
  // The plan is the board's zero, so there is no difference to confirm: the one start tick carries no C31
  // ("the board's work zero"), and the start confirmation's Details have no C31 (OD-28, confirmed).
  await expect(page.locator('[data-job="confirm-start"]')).not.toContainText('the board\'s work zero');
  await expect(page.locator('[data-safety="C31"]')).toHaveCount(0);
  // C30 names the zero in plain words; the board's numbers are under Details, and there is no C31 there.
  await page.locator('[data-job="confirm-start-box"]').check();
  await page.locator('[data-action="start-job"]').click();
  const travel = page.locator('[data-action="travel-start"]');
  const c30 = page.locator('[data-safety="C30"]');
  await expect(travel.or(c30).first()).toBeVisible();
  if ((await travel.count()) > 0) await travel.click();
  await expect(c30.locator('[data-safety="W5"], [data-full="attestation"]')).toHaveCount(0);
  await expect(c30.locator('[data-full="C32"]')).toHaveCount(1);
  await expect(c30).toContainText('Work zero: the machine’s work zero (G54).');
  await expect(c30.locator('[data-details]')).toContainText('Work zero on the board: X ');
  await expect(c30.locator('[data-full="C31"]')).toHaveCount(0);
  await c30.locator('[data-action="motion-cancel"]').click();
  // Nothing that sets a zero was written.
  expect((await writes(worker)).slice(from).filter((w) => /G10|G92|G28\.3/.test(w))).toEqual([]);
  // Back to a point on the stock.
  await page.locator('[data-job-step="zero"]').click();
  await source.getByRole('button', { name: 'A point on the stock' }).click();
  await expect(place.getByRole('radiogroup', { name: 'Zero point on the stock' })).toBeVisible();
});
