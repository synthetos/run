/**
 * DP-1: a double press on "Run again" must not start the job, nor tick its confirmation, where Start or the tick comes
 * up under the finger (pressGuard.ts). Mouse and touch, a laptop and a phone, after a stop, a whole run and a fault.
 * A later press works, and Stop job acts on the first press, however early.
 */
import type { Locator, Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, open, phase, press, session, start, zigzag } from './jobFlow.ts';
import { motion, request } from './machineWorker.ts';

test.use({ hasTouch: true });

const GAPS = [50, 150, 400] as const;
const HOMING = { eeprom: { __layout: 10003, xsn: 1, xsv: 1500, xtm: 100, ysn: 1, ysv: 1500, ytm: 100, zsx: 1, zsv: 1500, ztm: 10, aam: 3 } };
type Input = 'mouse' | 'touch';

const again = (page: Page) => page.locator('[data-action="run-again"]');
const startButton = (page: Page) => page.locator('[data-action="start-job"]');
const box = (page: Page) => page.locator('[data-job="confirm-start-box"]');

/** A board whose Start asks nothing: homed, and the plan is the board's own zero. */
async function asksNothing(page: Page, moves = 60): Promise<Worker> {
  const worker = await connect(page, HOMING);
  await open(page, zigzag(moves));
  await expect.poll(async () => {
    const { job, values } = await session(worker) as unknown as { job: { phase: string } | null; values: Record<string, { status: number } | undefined> };
    return [job?.phase, ...['x', 'y', 'z'].map((axis) => values[axis]?.status)];
  }, { timeout: 15_000 }).toEqual(['ready', 0, 0, 0]);
  expect(await motion(worker, { op: 'home', axes: ['x', 'y', 'z'] })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).base, { timeout: 20_000 }).toBe('IDLE_HOMED');
  await page.locator('[data-job-step="zero"]').click();
  await page.getByRole('button', { name: 'Set X, Y and Z work zero here' }).click();
  await page.locator('[data-job-step="run"]').click();
  await expect(box(page)).toHaveCount(0);
  return worker;
}

async function asksTick(page: Page): Promise<Worker> {
  const worker = await connect(page);
  await open(page, zigzag(60));
  await expect(box(page)).toBeVisible();
  return worker;
}

/** Stopped, with the offsets and the file checked again: Start is on from the moment it is drawn. */
async function stopped(page: Page, worker: Worker): Promise<void> {
  await expect.poll(() => phase(worker)).toBe('running');
  expect(await request(worker, { v: 3, kind: 'intent', intent: 'stopJob' })).toMatchObject({ ok: true });
  await settledAs(page, worker, 'stopped');
}

async function settledAs(page: Page, worker: Worker, ending: string): Promise<void> {
  await expect(again(page)).toBeVisible({ timeout: 40_000 });
  await expect.poll(async () => {
    const s = await session(worker) as unknown as { values: Record<string, { at: number }>; job: { endedAt: number; phase: string } };
    return (s.values['g59']?.at ?? 0) > s.job.endedAt && s.job.phase;
  }, { timeout: 20_000 }).toBe(ending);
}

async function middle(control: Locator): Promise<[number, number]> {
  await control.scrollIntoViewIfNeeded();
  const b = (await control.boundingBox())!;
  return [b.x + b.width / 2, b.y + b.height / 2];
}

async function twice(page: Page, control: Locator, input: Input, gap: number): Promise<void> {
  const [x, y] = await middle(control);
  const once = () => input === 'mouse' ? page.mouse.click(x, y) : page.touchscreen.tap(x, y);
  const at = Date.now();
  await once();
  await page.waitForTimeout(Math.max(0, gap - (Date.now() - at)));
  await once();
}

/** Wherever the layout puts the tick: a press on it as it comes up does not set it. */
async function tickAtOnce(page: Page, input: Input): Promise<void> {
  await again(page).click();
  const [x, y] = await middle(box(page));
  await (input === 'mouse' ? page.mouse.click(x, y) : page.touchscreen.tap(x, y));
  await page.waitForTimeout(700);
  await expect.soft(box(page)).not.toBeChecked();
}

/** Nothing started, and nothing was ticked. */
async function nothingTaken(page: Page, worker: Worker, ending: string): Promise<void> {
  await page.waitForTimeout(700);
  expect.soft(await phase(worker)).toBe(ending);
  await expect.soft(page.locator('[role="alertdialog"]').filter({ visible: true })).toHaveCount(0);
  if (await box(page).count() > 0) await expect.soft(box(page)).not.toBeChecked();
}

for (const input of ['mouse', 'touch'] as const) for (const [width, height] of [[1280, 800], [390, 844]] as const) {
  for (const tick of [false, true]) test(`after Stop job, ${tick ? 'with the tick' : 'asking nothing'}, ${input}, ${width}`, async ({ page }) => {
    test.setTimeout(150_000);
    const worker = await (tick ? asksTick : asksNothing)(page);
    await page.setViewportSize({ width, height });
    for (const gap of GAPS) {
      await start(page);
      await stopped(page, worker);
      await twice(page, again(page), input, gap);
      await nothingTaken(page, worker, 'stopped');
    }
    if (tick) {
      await start(page);
      await stopped(page, worker);
      await tickAtOnce(page, input);
    }
    // The next press, a moment later, starts it.
    await start(page);
    await expect.poll(() => phase(worker)).toBe('running');
  });
}

for (const input of ['mouse', 'touch'] as const) for (const [width, height] of [[1280, 800], [390, 844]] as const) {
  test(`after a whole run, ${input}, ${width}`, async ({ page }) => {
    test.setTimeout(150_000);
    const worker = await asksNothing(page, 4);
    await page.setViewportSize({ width, height });
    const chosen: unknown[] = [];
    page.on('filechooser', (chooser) => chosen.push(chooser));
    for (const gap of GAPS) {
      // The second press of the round before may have been Back.
      await page.locator('[data-job-step="run"]').click();
      await start(page);
      // "Open another file" comes up where Pause and Stop job stood: a press meant for them opens nothing.
      const other = page.locator('[data-action="open-another"]');
      await other.waitFor({ timeout: 40_000 });
      const [x, y] = await middle(other);
      await (input === 'mouse' ? page.mouse.click(x, y) : page.touchscreen.tap(x, y));
      await settledAs(page, worker, 'done');
      expect.soft(chosen).toHaveLength(0);
      await twice(page, again(page), input, gap);
      await nothingTaken(page, worker, 'done');
    }
  });
}

for (const input of ['mouse', 'touch'] as const) for (const [width, height] of [[1280, 800], [390, 844]] as const) for (const gap of [...GAPS, null]) {
  test(`after a fault that was acknowledged, ${input}, ${width}, ${gap === null ? 'on the tick' : gap + ' ms'}`, async ({ page }) => {
    const worker = await asksTick(page);
    await start(page);
    await expect.poll(async () => (await session(worker)).job?.acked ?? 0, { timeout: 20_000 }).toBeGreaterThan(4);
    await worker.evaluate(() => {
      const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: { endpoint: { device: { resetBoard(): void } } }[] } }).__RUN_FAKE_SERIAL__;
      registry.ports.at(-1)!.endpoint.device.resetBoard();
    });
    await page.getByRole('button', { name: 'Acknowledge fault' }).first().click();
    // "Is the position still right?"
    await page.locator('[data-action="unknown-verify"]').click();
    await expect(page.locator('[role="alertdialog"]').filter({ visible: true })).toHaveCount(0);
    await page.setViewportSize({ width, height });
    await (gap === null ? tickAtOnce(page, input) : twice(page, again(page), input, gap));
    await nothingTaken(page, worker, 'failed');
  });
}

test('the keyboard: an early Enter and a held one start nothing, a fresh one later starts the job', async ({ page }) => {
  test.setTimeout(90_000);
  const worker = await asksNothing(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await start(page);
  await stopped(page, worker);
  await again(page).focus();
  await page.keyboard.press('Enter');
  await startButton(page).focus();
  await page.keyboard.press('Enter');
  await nothingTaken(page, worker, 'stopped');
  // Held since before Start had the focus: only repeats reach it.
  await page.locator('.job-panel-heading').click();
  await page.keyboard.down('Enter');
  await startButton(page).focus();
  for (let i = 0; i < 10; i += 1) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await nothingTaken(page, worker, 'stopped');
  await page.keyboard.press('Enter');
  await expect.poll(() => phase(worker)).toBe('running');
});

test('a screen reader: its click without a pointer starts nothing at first, and starts the job later', async ({ page }) => {
  test.setTimeout(90_000);
  const worker = await asksNothing(page);
  await start(page);
  await stopped(page, worker);
  const click = (control: Locator) => control.evaluate((el) => { (el as HTMLElement).click(); });
  await click(again(page));
  await click(startButton(page));
  await nothingTaken(page, worker, 'stopped');
  await click(startButton(page));
  await expect.poll(() => phase(worker)).toBe('running');
});

test('Stop job acts at once, in its first moment too', async ({ page }) => {
  const worker = await asksNothing(page);
  await press(startButton(page));
  await page.locator('.job-step-actions [data-machine-control="job-stop"]').click();
  await expect.poll(() => phase(worker), { timeout: 15_000 }).toBe('stopped');
});
