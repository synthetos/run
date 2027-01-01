/**
 * The position after a reload (SAFETY §4.6, §5 W6; owner 2026-12-30): the question comes only when the board of the
 * unfinished session is back and still homed. A reload starts a new worker, so each test puts the board it wants in
 * front of the reloaded page and names the boards of the unfinished sessions itself.
 */
import type { Locator, Page, Worker } from '@playwright/test';
import { w6CutJobQuestion, w6ReloadBody, w6ReloadLater, w6ReloadQuestion, w6ReloadVerify, w6Strip } from '../../../packages/safety/src/strings.ts';
import { expect, test } from './fixtures.ts';
import { connect, open, session, start, zigzag } from './jobFlow.ts';
import { MACHINE_WORKER_PATH } from './machineWorker.ts';
import { openPoweredBoard } from './poweredBoard.ts';

const HOMED = { homed: ['x', 'y', 'z'] };
const OTHER = ['ANOTHER-BOARD'];

interface Reloaded { readonly worker: Worker; readonly board: string; readonly question: Locator; readonly card: Locator }

/** Connects, runs `before`, and reloads the page. No board is connected yet. */
async function reload(page: Page, before?: (worker: Worker) => Promise<void>): Promise<Reloaded> {
  const first = await connect(page);
  await expect.poll(async () => (await session(first)).identity?.id ?? '').not.toBe('');
  const board = (await session(first)).identity?.id ?? '';
  await before?.(first);
  const started = page.waitForEvent('worker', { predicate: (w) => MACHINE_WORKER_PATH.test(new URL(w.url()).pathname) });
  await page.reload();
  const worker = await started;
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  return { worker, board, question: page.locator('[data-region="unknown-exits"]'), card: page.locator('[data-position="unknown"]') };
}

/** Every read is done, so what the page shows now is what it keeps. */
async function settled(worker: Worker): Promise<void> {
  await expect.poll(async () => (await session(worker)).reports.phase, { timeout: 15_000 }).toBe('done');
}

test('the same board, still homed: one question, and "Position is right" ends it', async ({ page }) => {
  const { worker, board, question } = await reload(page);
  await openPoweredBoard(worker, [], HOMED, { previousBoards: [board] });
  await expect(question.locator('#unknown-question-title')).toHaveText(w6ReloadQuestion(), { timeout: 15_000 });
  await expect(question).toContainText(w6ReloadBody());
  await expect(question.getByRole('button')).toHaveText([w6ReloadVerify(), w6ReloadLater()]);
  await settled(worker);
  await question.getByRole('button', { name: w6ReloadVerify() }).click();
  await expect.poll(async () => (await session(worker)).overlays).toEqual([]);
  await expect(question).toHaveCount(0);
});

test('the same board, still homed: "Not sure" keeps the position unverified, with the exits in the Position card', async ({ page }) => {
  const { worker, board, question, card } = await reload(page);
  await openPoweredBoard(worker, [], HOMED, { previousBoards: [board] });
  await question.getByRole('button', { name: w6ReloadLater() }).click({ timeout: 15_000 });
  await expect(question).toHaveCount(0);
  await expect(card).toContainText('Position not verified');
  await expect(card.getByRole('button', { name: /^Set machine zero here/ })).toBeVisible();
  expect((await session(worker)).overlays).toEqual(['UNKNOWN']);
});

test('the same board, not homed: no question, the position is simply not homed', async ({ page }) => {
  const { worker, board, question, card } = await reload(page);
  await openPoweredBoard(worker, [], {}, { previousBoards: [board] });
  await settled(worker);
  await expect.poll(async () => (await session(worker)).base).toBe('IDLE_UNHOMED');
  expect((await session(worker)).overlays).toEqual([]);
  await expect(question).toHaveCount(0);
  await expect(card).toHaveCount(0);
});

test('another board, homed: no question, and the position stays not verified', async ({ page }) => {
  const { worker, question, card } = await reload(page);
  await openPoweredBoard(worker, [], HOMED, { previousBoards: OTHER });
  await settled(worker);
  await expect(card).toContainText('Position not verified');
  await expect(card.getByRole('button', { name: /^Set machine zero here/ })).toBeVisible();
  await expect(page.locator('[data-region="machine-strip"]')).toContainText(w6Strip());
  await expect(question).toHaveCount(0);
  await card.getByRole('button', { name: 'Check…' }).click();
  await expect(question).toContainText('Position not verified.');
  await expect(question).not.toContainText('moving');
  await question.getByRole('button', { name: w6ReloadLater() }).click();
  expect((await session(worker)).overlays).toEqual(['UNKNOWN']);
});

test('this board, homed, was settled since the other board was left open: nothing is asked and nothing is in doubt', async ({ page }) => {
  const { worker, board, question, card } = await reload(page);
  await openPoweredBoard(worker, [], HOMED, { previousBoards: OTHER, settledBoards: OTHER.map((other) => [other, board] as const) });
  await settled(worker);
  await expect.poll(async () => (await session(worker)).overlays).toEqual([]);
  await expect(question).toHaveCount(0);
  await expect(card).toHaveCount(0);
});

for (const homed of [true, false]) test(`a job that was cut off wins over the question, ${homed ? 'homed' : 'not homed'}`, async ({ page }) => {
  const { worker, board, question } = await reload(page, async (first) => {
    await open(page, zigzag(120, ['M5'], ['M3 S1000']));
    await start(page);
    await expect.poll(async () => (await session(first)).job?.acked ?? 0, { timeout: 20_000 }).toBeGreaterThan(5);
  });
  await openPoweredBoard(worker, [], homed ? HOMED : {}, { previousBoards: [board] });
  await expect(question.locator('#unknown-question-title')).toHaveText(w6CutJobQuestion(), { timeout: 15_000 });
  await settled(worker);
  await expect(question.locator('#unknown-question-title')).toHaveText(w6CutJobQuestion());
  await expect(question.locator('[data-action="unknown-verify"]')).toHaveCount(0);
  expect((await session(worker)).overlays).toEqual(['UNKNOWN']);
});
