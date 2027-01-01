/**
 * The Run step compares the board's work zero with Place job's planned zero (first-time walk 2026-11-08, S6), in
 * the built app (fake-serial TEST build): before the machine position is set it says the distance is not known;
 * once it is set (here with Set machine zero here), it says how far, in mm and in words. It never says "No plan is
 * recorded" while Place job has a planned zero, and C31 names the plan.
 */
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { machineWorker, motion, request } from './machineWorker.ts';
import { connect, open, phase, PORT, session, start, zigzag } from './jobFlow.ts';

test('Run names Place job’s planned zero and the difference from the board’s work zero', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  const worker = await machineWorker(page);
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).base, { timeout: 10_000 }).toBe('IDLE_UNHOMED');
  await page.locator('[data-job-step="run"]').click();
  await page.locator('[data-region="job"] [data-preview="file"]').setInputFiles({ name: 'job.nc', mimeType: 'text/plain', buffer: Buffer.from(zigzag(4)) });
  await expect(page.locator('[data-ready-item="file"]')).toHaveAttribute('data-mark', 'done', { timeout: 15_000 });
  // The list says it in a few words; the full comparison is the work zero note (Notes tab, owner 2026-11-09).
  await expect(page.locator('[data-ready-summary="zero"]')).toHaveText('Can’t compare.');
  const zero = page.locator('[data-note="zero"]');
  await expect(zero).toContainText('Your plan puts work zero at the front-left corner of the top of the stock');
  await expect(zero).toContainText('The machine position is not set (not homed)');
  await expect(zero).not.toContainText('No plan is recorded');
  // One plain sentence; no coordinates in the visible line (owner, 2026-11-09). This board has no homing set up, so
  // the note says to set the position and offers no Home button.
  await expect(zero.locator('.note-line')).toContainText('Can’t compare until the machine position is set.');
  await expect(zero.locator('[data-action="note-link"]')).toHaveCount(0);
  // Set the machine position here (G28.3): machine coordinates now relate to the bed, so the distance is known.
  await page.getByRole('button', { name: 'Set machine zero here, without homing' }).click();
  await page.locator('[data-region="home-quick"] button', { hasText: 'Set machine position' }).click();
  await expect(page.locator('[data-homed-by="hand"]').first()).toContainText('Position set by hand');
  expect((await session(worker)).base).toBe('IDLE_UNHOMED');
  await expect(zero).toContainText(/Work zero Z is \d+\.\d mm (above|below) the top of the stock you planned\./);
  await expect(zero.locator('.note-line')).toContainText(/Your work zero is \d+ mm from where you planned it( \(Z \d+\.\d mm (lower|higher)\))?\./);
  await expect(zero.locator('.note-line')).not.toContainText(/X -?\d/);
  await expect(zero).toContainText('You planned work zero at the front-left corner of the top of the stock');
  await expect(zero).not.toContainText('No plan is recorded');
  await expect(page.locator('[data-ready-summary="zero"]')).toHaveText(/^\d+ mm from your plan( \(Z \d+\.\d mm (lower|higher)\))?\.$/);
  await expect(page.locator('[data-job="confirm-start"]')).toContainText("the board's work zero");
  // The registered C31, in full, is under Details in the start confirmation.
  await page.locator('[data-job="confirm-start-box"]').check();
  await page.locator('[data-action="start-job"]').click();
  const travel = page.locator('[data-action="travel-start"]');
  await expect(travel.or(page.locator('[data-safety="C30"]')).first()).toBeVisible();
  if ((await travel.count()) > 0) await travel.click();
  await expect(page.locator('[data-safety="C30"] [data-full="C31"]')).toContainText('at the front-left corner of the top of the stock');
  await expect(page.locator('[data-safety="C30"] [data-full="C31"]')).not.toContainText('none recorded');
  // C30's work zero in plain words: the job cuts from the board's zero, which is not the plan's.
  await expect(page.locator('[data-safety="C30"]')).toContainText('Work zero: the board’s work zero, not your plan’s (G54).');
  await page.locator('[data-safety="C30"] [data-action="motion-cancel"]').click();
});

/** Ticks, presses Start, answers the travel question, and gives the start question. */
async function startQuestion(page: Page): Promise<Locator> {
  await page.locator('[data-job="confirm-start-box"]').check();
  await page.locator('[data-action="start-job"]').click();
  const travel = page.locator('[data-action="travel-start"]');
  const question = page.locator('[data-safety="C30"]');
  await expect(travel.or(question).first()).toBeVisible();
  if ((await travel.count()) > 0) await travel.click();
  await expect(question).toBeVisible();
  return question;
}

/** X 5 mm off, the board put in G55, and X, Y and Z zeroed there. G54 keeps its zero at 0. */
async function zeroedInG55(page: Page): Promise<void> {
  const worker = await connect(page);
  for (const command of [{ op: 'jog', axes: { x: 1 }, distanceMm: 5, feed: 600 }, { op: 'selectCoord', system: 2 }, { op: 'setZero', axes: ['x', 'y', 'z'] }]) {
    const reply = await motion(worker, command);
    expect(reply, `${command.op}: ${JSON.stringify(reply)}`).toMatchObject({ ok: true });
    // At rest, with the read-back in.
    await expect.poll(() => session(worker)).toMatchObject({ base: 'IDLE_UNHOMED', motion: null, live: { xyzAt: expect.any(Number) } });
  }
}

test('a zero set in G55 is not the zero of a file that cuts in G54: the row stays, and Start names G54 and its numbers', async ({ page }) => {
  await zeroedInG55(page);
  await open(page, zigzag(4, [], ['G54']), 'g54.nc');
  const row = page.locator('[data-ready-item="zero"]');
  await expect(row).toContainText('Can’t compare.');
  await expect(row.getByRole('button', { name: 'Go to Zero' })).toBeVisible();
  const one = await startQuestion(page);
  await expect(one).toContainText('(G54)');
  await expect(one.locator('[data-full="C31"]')).toContainText('X 0.000');
  await expect(one.locator('[data-full="C31"]')).not.toContainText('X 5.000');
  await one.locator('[data-action="motion-cancel"]').click();
});

test('a file that cuts in G54 and in G55 has no single zero: "Can’t compare.", and Start gives both', async ({ page }) => {
  await zeroedInG55(page);
  await open(page, zigzag(4, ['G55', 'G1 X1 F800'], ['G54']), 'both.nc');
  await expect(page.locator('[data-ready-item="zero"]')).toContainText('Can’t compare.');
  const two = await startQuestion(page);
  await expect(two).toContainText('(G54, G55)');
  await expect(two.locator('[data-full="C31"]')).toContainText(/G54 X 0\.000 .*G55 X 5\.000/);
  await two.locator('[data-action="motion-cancel"]').click();
});

for (const [name, head, rows] of [
  ['moves its zero with G92: the row stays after a Zero', ['G54', 'G92 Z10'], 1],
  ['only clears offsets the board does not have: the Zero counts', ['G54', 'G49', 'G92.1'], 0],
] as const) test(`a file that ${name}`, async ({ page }) => {
  const worker = await connect(page);
  expect(await motion(worker, { op: 'setZero', axes: ['x', 'y', 'z'] })).toMatchObject({ ok: true });
  await expect.poll(() => session(worker)).toMatchObject({ base: 'IDLE_UNHOMED', motion: null, live: { xyzAt: expect.any(Number) } });
  await open(page, zigzag(4, [], head), 'offset.nc');
  const row = page.locator('[data-ready-item="zero"]');
  await expect(row).toHaveCount(rows);
  if (rows > 0) await expect(row).toContainText('Can’t compare.');
});

test('after a job in G55 the board still prints its offset: a G54 file is not compared with it, and a Zero settles it', async ({ page }) => {
  test.setTimeout(90_000);
  await zeroedInG55(page);
  const worker = await machineWorker(page);
  await open(page, zigzag(4, [], ['G55']), 'g55.nc');
  await start(page);
  await expect.poll(() => phase(worker), { timeout: 60_000 }).toBe('done');
  await open(page, zigzag(4, [], ['G54']), 'g54.nc');
  const row = page.locator('[data-ready-item="zero"]');
  await expect(row).toContainText('Can’t compare.');
  const question = await startQuestion(page);
  await expect(question.locator('[data-full="C31"]')).toContainText('G54 not read');
  await expect(question.locator('[data-full="C31"]')).not.toContainText('X 5.000');
  await question.locator('[data-action="motion-cancel"]').click();
  expect(await motion(worker, { op: 'setZero', axes: ['x', 'y', 'z'] })).toMatchObject({ ok: true });
  await expect(row).toHaveCount(0);
});
