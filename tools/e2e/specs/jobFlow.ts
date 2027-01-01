/**
 * Shared steps for the job specs (fake-serial TEST build): connect the simulated board, open a file in the Run
 * view, tick the stepper and Start. Taken from jobs.fake-serial.ts so the job card layout spec drives the same flow.
 */
import type { Locator, Page, Worker } from '@playwright/test';
import { expect } from './fixtures.ts';
import { machineWorker, request } from './machineWorker.ts';

export const PORT = { usbVendorId: 0x0403, usbProductId: 0x6015, grantIndex: 0 } as const;

export interface Job {
  readonly phase: string;
  readonly total: number;
  readonly sent: number;
  readonly acked: number;
  readonly executing: { readonly n: number; readonly line: number } | null;
  readonly message: string | null;
  readonly refused: { readonly line: number } | null;
}

export interface Session {
  readonly base: string;
  readonly identity?: { readonly id?: string } | null;
  readonly overlays: readonly string[];
  readonly footerRev: number | null;
  readonly fault: { readonly cause: string } | null;
  readonly reports: { readonly phase: string };
  readonly rxm: { readonly busy: boolean; readonly current: number | null; readonly pending: boolean; readonly leftAsFound: boolean; readonly memoryKnown: boolean };
  readonly job: Job | null;
  readonly live?: { readonly home?: number; readonly srList?: readonly string[] };
}

export async function session(worker: Worker): Promise<Session> {
  return ((await request(worker, { v: 3, kind: 'status' })) as { status: { session: Session } }).status.session;
}

export async function phase(worker: Worker): Promise<string | undefined> {
  return (await session(worker)).job?.phase;
}

export async function connect(page: Page, board?: Record<string, unknown>): Promise<Worker> {
  await page.setViewportSize({ width: 1440, height: 900 });
  const worker = await machineWorker(page);
  if (board !== undefined) {
    await worker.evaluate((o) => {
      const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: unknown[]; devices: unknown[]; next?: unknown } };
      scope.__RUN_FAKE_SERIAL__ ??= { ports: [], devices: [] };
      scope.__RUN_FAKE_SERIAL__.next = o;
    }, board);
  }
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  // This spec drives the Advanced pane (tabs, the DRO sources); Simple is the default (OD-13).
  await page.locator('[data-action="ui-level-advanced"]').click();
  await expect.poll(async () => (await session(worker)).reports.phase, { timeout: 10_000 }).toBe('done');
  await expect.poll(async () => (await session(worker)).base, { timeout: 10_000 }).toBe('IDLE_UNHOMED');
  return worker;
}

/** A job of `n` short moves back and forth (each about 0.4 s on the simulated board), then `tail`. */
export function zigzag(n: number, tail: readonly string[] = [], head: readonly string[] = []): string {
  const lines = ['G21 G90', ...head, 'G0 X0 Y0'];
  for (let i = 0; i < n; i++) lines.push(`G1 X${i % 2 === 0 ? 5 : 0} Y${(i * 0.5).toFixed(1)} F800`);
  return `${[...lines, ...tail, 'M30'].join('\n')}\n`;
}

/** Opens `text` in the Run view and waits until the worker has checked it with the board. */
export async function open(page: Page, text: string, name = 'job.nc'): Promise<void> {
  await page.locator('[data-job-step="run"]').click();
  await page.locator('[data-region="job"] [data-preview="file"]').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  await expect(page.locator('[data-ready-item="file"]')).toHaveAttribute('data-mark', 'done', { timeout: 15_000 });
}

/**
 * The one question Start asks: C30 alone (Start job), or under the travel's words, C40 or C41 (Start anyway).
 * `words` is C30's own text.
 */
export function startQuestion(page: Page) {
  const dialog = page.locator('[role="alertdialog"]').filter({ hasText: 'Keep a hand on the E-stop.' });
  return {
    dialog,
    words: dialog.locator('p').filter({ hasText: 'Keep a hand on the E-stop.' }),
    go: dialog.locator('[data-action="travel-start"], [data-action="motion-confirm"]'),
    cancel: dialog.locator('[data-action="travel-cancel"], [data-action="motion-cancel"]'),
  };
}

/**
 * The Run step's one tick (owner, 2026-11-09: it confirms what applies, C31, C36 and C32), then
 * Start, and the one question when it is asked.
 */
export async function start(page: Page): Promise<void> {
  const tick = page.locator('[data-job="confirm-start-box"]');
  // After a job, while the offsets are read, the tick is not there for a moment.
  await expect.poll(async () => await tick.count() > 0 || await page.locator('[data-action="start-job"]').isEnabled(), { intervals: [50], timeout: 10_000 }).toBe(true);
  if ((await tick.count()) > 0) await (await settled(tick)).check();
  await expect(page.locator('[data-ready-item][data-mark="blocked"], [data-ready-item][data-mark="waiting"]')).toHaveCount(0);
  await press(page.locator('[data-action="start-job"]'));
  const { dialog, go } = startQuestion(page);
  await expect(dialog.or(page.locator('[data-job="status"]')).first()).toBeVisible();
  if (await page.locator('[data-job="status"]').isVisible() && !(await dialog.isVisible())) return;
  await press(go);
}

/** Start, its tick, Resume and "Open another file" take no press in their first 500 ms (pressGuard.ts). Waits that out. */
export async function settled(control: Locator, ms = 600): Promise<Locator> {
  await expect(control).toBeEnabled();
  for (let since = Date.now(); Date.now() - since < ms;) {
    await control.page().waitForTimeout(50);
    if (!(await control.isEnabled())) since = Date.now();
  }
  return control;
}

export const press = async (control: Locator): Promise<void> => (await settled(control)).click();

/** Resume at a tool change takes no press in its first second (toolResume.ts). One press goes on. */
export async function resumeTool(page: Page): Promise<void> {
  await (await settled(page.locator('.job-work-panel > .job-step-actions [data-action="tool-resume"]'), 1100)).click();
}

/** The tick, then Start; the question is left open. */
export async function tickAndStart(page: Page): Promise<void> {
  await (await settled(page.locator('[data-job="confirm-start-box"]'))).check();
  await press(page.locator('[data-action="start-job"]'));
}
