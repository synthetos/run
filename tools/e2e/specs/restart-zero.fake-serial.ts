/**
 * After a restart of the board the saved zeros stand somewhere else (SAFETY §3, H19, H72): Start says which to set
 * again and leads there, the Zero step says it too, Go to zero is off, a reload of the page forgets nothing, and each
 * zero that is set takes its axis out of the sentence. RUN_SCREENSHOTS=1 writes the pictures to RUN_SHOT_DIR.
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { machineWorker, motion, request } from './machineWorker.ts';
import { PORT, session } from './jobFlow.ts';
import { openPoweredBoard } from './poweredBoard.ts';

const SQUARE = ['G21 G90 G17', 'G0 Z5', 'G0 X0 Y0', 'G1 Z-1 F200', 'G1 X20 F900', 'G1 Y20', 'G1 X0', 'G1 Y0', 'G0 Z5', 'M30'].join('\n');
const ALL = 'The board restarted. Set X, Y and Z zero again.';
const SHOTS = process.env['RUN_SCREENSHOTS'] === '1' ? process.env['RUN_SHOT_DIR'] : undefined;

const step = (page: Page, id: string) => page.locator(`[data-job-step="${id}"]`);
const zeroRow = (page: Page) => page.locator('[data-ready-item="zero"]');
const again = (page: Page) => page.locator('[data-job-panel="zero"] [data-place="zero-again"]');
const zeroButton = (page: Page, name: string) => page.getByRole('button', { name: `Set ${name} work zero here`, exact: true });

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS !== undefined) await page.screenshot({ animations: 'disabled', path: `${SHOTS}/${name}.png` });
}

async function rest(worker: Worker): Promise<void> {
  await expect.poll(async () => {
    const s = await session(worker) as unknown as { base: string; motion: unknown };
    return [s.base, s.motion];
  }, { timeout: 15_000 }).toEqual(['IDLE_UNHOMED', null]);
}

async function openFile(page: Page, worker: Worker, text = SQUARE, phase = 'ready'): Promise<void> {
  await step(page, 'file').click();
  await page.locator('[data-region="job"] [data-preview="file"]').setInputFiles({ name: 'square.nc', mimeType: 'text/plain', buffer: Buffer.from(text) });
  await expect.poll(async () => (await session(worker) as unknown as { job: { phase: string } | null }).job?.phase, { timeout: 15_000 }).toBe(phase);
}

/** The board restarts away from its zero; the person acknowledges that and sets the position by hand. */
async function restarted(page: Page, level: 'simple' | 'advanced'): Promise<Worker> {
  await page.setViewportSize({ width: 1280, height: 800 });
  const worker = await machineWorker(page);
  await openPoweredBoard(worker, []);
  if (level === 'advanced') await page.locator('[data-action="ui-level-advanced"]').click();
  await expect.poll(async () => (await session(worker)).reports.phase, { timeout: 15_000 }).toBe('done');
  expect(await motion(worker, { op: 'jog', axes: { x: 1 }, distanceMm: 5, feed: 1000 })).toMatchObject({ ok: true });
  await rest(worker);
  await worker.evaluate(() => {
    const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__: { devices: { receive(byte: number, overrun: boolean): void }[] } };
    scope.__RUN_FAKE_SERIAL__.devices.at(-1)?.receive(0x18, false);
  });
  await page.getByRole('alertdialog').getByRole('button', { name: 'Acknowledge fault' }).click({ timeout: 20_000 });
  await expect(page.locator('[data-region="unknown-exits"]')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-action="unknown-verify"]')).toHaveCount(0);
  await expect(page.locator('#unknown-question-title')).toHaveText('Position not verified');
  await expect(page.locator('[data-action="unknown-later"]')).toHaveText('Later');
  await shot(page, `question-${level}`);
  await page.locator('[data-action="unknown-later"]').click();
  expect(await motion(worker, { op: 'setPosition', axes: ['x', 'y', 'z'] })).toMatchObject({ ok: true });
  await rest(worker);
  return worker;
}

for (const level of ['simple', 'advanced'] as const) {
  test(`${level}: Start names the zeros and leads to them, and each one set again leaves the sentence`, async ({ page }) => {
    test.setTimeout(90_000);
    const worker = await restarted(page, level);
    await openFile(page, worker);

    await step(page, 'run').click();
    await expect(zeroRow(page)).toHaveAttribute('data-mark', 'blocked');
    await expect(zeroRow(page)).toContainText(ALL);
    await expect(page.locator('[data-action="start-job"]')).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Go to X, Y and Z zero', exact: true })).toBeDisabled();
    await shot(page, `start-${level}`);
    await zeroRow(page).getByRole('button', { name: 'Go to Zero', exact: true }).click();

    await expect(again(page)).toHaveText(ALL);
    await expect(step(page, 'zero')).toHaveAttribute('data-state', 'blocked');
    await expect(zeroButton(page, 'X, Y and Z')).toHaveClass(/primary/);
    await expect(zeroButton(page, 'Z')).not.toHaveClass(/primary/);
    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
    const card = await page.locator('[data-job-panel="zero"]').evaluate((e) => e.scrollHeight - e.clientHeight);
    expect(card).toBeLessThanOrEqual(0);
    await shot(page, `zero-${level}`);

    await zeroButton(page, 'Z').click();
    await expect(again(page)).toHaveText('The board restarted. Set X and Y zero again.');
    await expect(zeroButton(page, 'X')).toHaveClass(/primary/);
    await expect(zeroButton(page, 'X, Y and Z')).not.toHaveClass(/primary/);
    await shot(page, `zero-xy-${level}`);
    await zeroButton(page, 'X, Y and Z').click();
    await expect(again(page)).toHaveCount(0);
    await step(page, 'run').click();
    await expect(page.locator('[data-ready-item="file"]')).toHaveAttribute('data-mark', 'done');
    await expect(page.locator('.ready-item.mark-blocked')).toHaveCount(0);
  });
}

for (const level of ['simple', 'advanced'] as const) {
  test(`${level}: a file that moves A asks for its zero too, and Position has its row until then`, async ({ page }) => {
    test.setTimeout(90_000);
    const worker = await restarted(page, level);
    const row = page.locator('[data-position-axis=a]');
    await expect(row).toHaveCount(0);
    await openFile(page, worker, SQUARE.replace('G0 X0 Y0', 'G0 X0 Y0 A90'));
    await step(page, 'zero').click();
    await expect(again(page)).toHaveText('The board restarted. Set X, Y, Z and A zero again.');
    await expect(row.locator('[data-position="work"]')).toHaveText(/\d\.\d{3}/);
    await expect(zeroButton(page, 'A')).not.toHaveClass(/primary/);
    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
    await shot(page, `zero-xyza-${level}`);
    await zeroButton(page, 'X, Y and Z').click();
    await expect(again(page)).toHaveText('The board restarted. Set A zero again.');
    await expect(zeroButton(page, 'A')).toHaveClass(/primary/);
    const card = await page.locator('[data-job-panel="zero"]').evaluate((e) => e.scrollHeight - e.clientHeight);
    expect(card).toBeLessThanOrEqual(0);
    await shot(page, `zero-a-${level}`);
    await zeroButton(page, 'A').click();
    await expect(again(page)).toHaveCount(0);
    // It stays while the person is at the step that asked for it.
    await expect(row).toHaveCount(1);
    await step(page, 'run').click();
    await expect(row).toHaveCount(0);
    await step(page, 'zero').click();
    await expect(row).toHaveCount(0);
  });
}

for (const [name, width, height] of [['usual', 1280, 800], ['small', 1280, 700], ['phone', 390, 844]] as const) {
  test(`${name} window: the row of A takes its own height in Position and nothing else`, async ({ page }) => {
    test.setTimeout(90_000);
    const worker = await restarted(page, 'simple');
    /** What does not fit: of the page, sideways, in the Zero card, and in the panel Position is in. */
    const hidden = async (file: string, rows: number) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await openFile(page, worker, file);
      await step(page, 'zero').click();
      await page.setViewportSize({ width, height });
      await expect(page.locator('[data-position-axis]')).toHaveCount(rows);
      await expect(again(page)).toBeVisible();
      return page.evaluate(() => {
        const over = (selector: string) => { const e = document.querySelector(selector); return e === null ? NaN : e.scrollHeight - e.clientHeight; };
        const { scrollWidth, scrollHeight } = document.documentElement;
        return { wide: scrollWidth - innerWidth, page: scrollHeight - innerHeight, card: over('[data-job-panel="zero"]'), panel: over('.run-inspector'), view: over('.job-view') };
      });
    };
    const three = await hidden(SQUARE, 3);
    const four = await hidden(SQUARE.replace('G0 X0 Y0', 'G0 X0 Y0 A90'), 4);
    const { height: row } = (await page.locator('[data-position-axis="a"]').boundingBox())!;
    expect(four).toMatchObject({ wide: 0, page: 0, card: 0 });
    // One box is inside the other, so the row can show in both.
    expect(four.panel).toBeLessThanOrEqual(three.panel + row + 1);
    expect(four.view).toBeLessThanOrEqual(three.view + row + 1);
    await shot(page, `zero-xyza-${name}`);
    await again(page).scrollIntoViewIfNeeded();
    await shot(page, `zero-xyza-${name}-card`);
    await page.locator('[data-position-axis="a"]').evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await shot(page, `zero-xyza-${name}-position`);
  });
}

test('a file with two systems: the one still to be zeroed is selected first, one blue button at a time', async ({ page }) => {
  test.setTimeout(90_000);
  const worker = await restarted(page, 'simple');
  await openFile(page, worker, `${SQUARE.replace('M30', 'G55')}\nG0 X0 Y0\nG1 Z-1 F200\nG1 X20 F900\nG0 Z5\nM30`);
  await step(page, 'zero').click();
  const select = page.locator('[data-action="zero-select"]');
  const next = page.locator('[data-action="job-step-next"]');
  const all = zeroButton(page, 'X, Y and Z');

  await expect(again(page)).toHaveText('The board restarted. Set X, Y and Z zero in G54 and G55 again.');
  await expect(all).toHaveClass(/primary/);
  await expect(next).not.toHaveClass(/primary/);
  await all.click();

  const other = 'The board restarted. Set X, Y and Z zero in G55 again.';
  await expect(again(page)).toHaveText(other);
  await expect(select).toHaveText('Select G55 first');
  await expect(select).toHaveAttribute('title', other);
  await expect(all).toBeDisabled();
  await expect(next).not.toHaveClass(/primary/);
  await shot(page, 'zero-two-systems');
  await select.click();
  await expect(select).toHaveCount(0);
  await expect(all).toHaveClass(/primary/);
  await all.click();
  await expect(again(page)).toHaveCount(0);
  await expect(next).toHaveClass(/primary/);
});

test('a board that was switched off while no page was open: the next page asks for the zeros, and for nothing else', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  const first = await machineWorker(page);
  await openPoweredBoard(first, []);
  await expect.poll(async () => (await session(first)).reports.phase, { timeout: 15_000 }).toBe('done');
  // On for longer than the clocks may be apart.
  await page.waitForTimeout(10_000);
  expect(await request(first, { v: 3, kind: 'close' })).toMatchObject({ ok: true });
  // A new page has a new simulated board, which has just been switched on.
  const worker = await machineWorker(page);
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).reports.phase, { timeout: 15_000 }).toBe('done');
  await expect(page.locator('[data-region="unknown-exits"]')).toHaveCount(0);
  await openFile(page, worker);
  await step(page, 'run').click();
  await expect(zeroRow(page)).toContainText(ALL);
  await expect(page.locator('[data-action="start-job"]')).toBeDisabled();
});

test('a reload of the page forgets no zero that is still to be set', async ({ page }) => {
  test.setTimeout(90_000);
  const first = await restarted(page, 'simple');
  await expect.poll(async () => Object.keys((await session(first) as unknown as { positionCount: { zeros: object } }).positionCount.zeros)).toHaveLength(6);
  expect(await request(first, { v: 3, kind: 'close' })).toMatchObject({ ok: true });
  const worker = await machineWorker(page);
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).reports.phase, { timeout: 15_000 }).toBe('done');
  await openFile(page, worker);
  await step(page, 'run').click();
  await expect(zeroRow(page)).toContainText(ALL);
  await expect(page.locator('[data-action="start-job"]')).toBeDisabled();
});

async function inhibitedBoard(page: Page): Promise<Worker> {
  const worker = await machineWorker(page);
  await openPoweredBoard(worker, ['{"gc":"G28.3 X5 Y3"}', '{"xam":2}', '{"yam":2}']);
  await expect.poll(async () => (await session(worker)).reports.phase, { timeout: 15_000 }).toBe('done');
  return worker;
}

test.describe('inhibited axes at Start', () => {
  test.use({ hasTouch: true });
  test('each motor appears once and leaves the Board modes row when its position is set', async ({ page }) => {
    test.setTimeout(90_000);
    const worker = await inhibitedBoard(page);
    // The controller now reads Standard again. Only the worker remembers the risk.
    await worker.evaluate(() => {
      type Device = { settings: { setRam(key: string, value: number): void } };
      const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__: { devices: Device[] } };
      const board = scope.__RUN_FAKE_SERIAL__.devices.at(-1)!;
      board.settings.setRam('xam', 1);
      board.settings.setRam('yam', 1);
    });
    expect(await request(worker, { v: 3, kind: 'read', tokens: ['x', 'y'] })).toMatchObject({ ok: true });
    await expect.poll(() => session(worker)).toMatchObject({
      positionCount: { inhibitedReasons: [{ cause: expect.stringContaining('motor of X') }, { cause: expect.stringContaining('motor of Y') }] },
    });
    await openFile(page, worker, SQUARE.replace('G17', 'G17 M3 S12000'));
    await step(page, 'run').tap();
    const modes = page.locator('[data-ready-item="modes"]');
    const start = page.locator('[data-action="start-job"]');
    await expect(modes).toHaveAttribute('data-mark', 'blocked');
    for (const [width, height] of [[1280, 700], [1280, 720], [1280, 800], [768, 1024], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme });
        await expect(start).toBeDisabled();
        await expect(modes.locator('summary')).toContainText(/(Home X and Y, or set their position|Set the position of X and Y)\./);
        if (width === 1280 && height >= 720) {
          expect(await modes.evaluate(el => {
            const list = el.closest('.ready-scroll')!;
            return list.scrollHeight - list.clientHeight;
          })).toBe(0);
        }
        await shot(page, `inhibited-${width}-${height}-${colorScheme}`);
        await expect(modes).toBeInViewport({ ratio: 1 });
        await expect(start).toBeInViewport({ ratio: 1 });
        if (width === 390 && colorScheme === 'light') {
          const summary = modes.locator('summary');
          await summary.tap();
          await expect(modes.locator('details')).toHaveJSProperty('open', true);
          await expect(modes).toContainText(/until X is re-homed.*until Y is re-homed/);
          await expect(start).toBeInViewport({ ratio: 1 });
          await shot(page, 'inhibited-open');
          await summary.tap();
        }
      }
    }
    for (const axis of ['x', 'y'] as const) {
      expect(await motion(worker, { op: 'setPosition', axes: [axis] })).toMatchObject({ ok: true });
      await rest(worker);
      await expect(modes).not.toContainText('motor of ' + axis.toUpperCase());
      await expect(modes).toHaveAttribute('data-mark', axis === 'x' ? 'blocked' : 'done');
    }
  });
});

test('inhibited axes at file check appear in one refusal and clear after setting position', async ({ page }) => {
  const worker = await inhibitedBoard(page);
  await openFile(page, worker, SQUARE, 'blocked');
  await step(page, 'run').click();
  const ready = page.locator('[data-job=ready]');
  await expect(ready.locator('.mark-blocked')).toHaveCount(1);
  await expect(ready.locator('[data-ready-summary=file]')).toContainText('X and Y must read 0.');
  await expect(ready.locator('[data-ready-summary=file]')).not.toContainText('other problem');
  await shot(page, 'inhibited-file');
  await expect(page.locator('[data-action="start-job"]')).toBeDisabled();
  expect(await motion(worker, { op: 'setPosition', axes: ['x', 'y'] })).toMatchObject({ ok: true });
  await rest(worker);
  await expect(ready.locator('[data-ready-item="modes"]')).toHaveAttribute('data-mark', 'done');
  await expect.poll(() => session(worker)).toMatchObject({ job: { phase: 'ready', report: { blocks: [], blocked: false } } });
  await expect(ready).not.toContainText('inhibited');
  await expect(ready).not.toContainText('must read 0');
});

test('inhibited motors and a different file error stay distinct through a new check', async ({ page }) => {
  const worker = await inhibitedBoard(page);
  await openFile(page, worker, SQUARE.replace('G17', 'G17 M3 S12000').replace('M30', 'G38.2\nM30'), 'blocked');
  await step(page, 'run').click();
  const ready = page.locator('[data-job=ready]');
  const row = ready.locator('.ready-modes summary');
  const start = page.locator('[data-action="start-job"]');
  for (const [width, height] of [[1280, 720], [1280, 800], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await shot(page, `inhibited-mixed-${width}-${height}`);
    if (height === 720) await shot(page, 'inhibited-mixed');
    const sizes = await ready.evaluate(el => {
      const list = el.parentElement!;
      const summary = el.querySelector('.ready-modes summary')!;
      const label = summary.querySelector('.ready-label')!.getBoundingClientRect();
      const mark = summary.closest('li')!.querySelector('.ready-mark')!.getBoundingClientRect();
      const end = summary.querySelector('.ready-summary')!.getBoundingClientRect().bottom;
      return { height: list.clientHeight, overflow: list.scrollHeight - list.clientHeight,
        lines: Math.round((end - label.top) / parseFloat(getComputedStyle(summary).lineHeight)),
        offset: Math.abs(mark.top + mark.height / 2 - label.top - label.height / 2) };
    });
    expect(sizes.offset).toBeLessThanOrEqual(2);
    expect.soft(sizes.lines).toBeLessThanOrEqual(width === 390 ? 3 : 2);
    expect(sizes.overflow).toBe(0);
    await expect(ready.locator('[data-ready-item=spindle]')).toBeInViewport({ ratio: 1 });
    await expect(start).toBeInViewport({ ratio: 1 });
  }
  await expect(row).toContainText('Line 2: X and Y must read 0. +1 other problem');
  await row.click();
  await expect(ready.locator('.ready-modes')).toContainText(/Line 2: X is inhibited[\s\S]*Y is inhibited[\s\S]*Line 10:/);
  await expect(ready.locator('.ready-modes')).not.toContainText('Line 6:');
  await shot(page, 'inhibited-mixed-open');
  await row.click();
  expect(await motion(worker, { op: 'setPosition', axes: ['x', 'y'] })).toMatchObject({ ok: true });
  await rest(worker);
  await expect(ready).not.toContainText('inhibited');
  await expect(ready).not.toContainText('must read 0');
  await expect(ready).toContainText('Line 10:');
  await expect(page.locator('[data-action="start-job"]')).toBeDisabled();
});
