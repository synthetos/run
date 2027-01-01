/**
 * The Zero step on a board that homes, in the built app (fake-serial TEST build), from the second walk of 2027-01-01:
 * a zero that is set and still too high, in a file with two zeros and in one with a G92; a file whose first part names
 * no system; and the travel after Home. With RUN_SCREENSHOTS_DIR set, the changed cards at 1280 and 390 px.
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, phase, session, start } from './jobFlow.ts';
import { motion } from './machineWorker.ts';

const SHOTS = process.env['RUN_SCREENSHOTS_DIR'];
/** X and Y travel 100 mm, Z 60 mm with its switch at the top: a zero set there leaves no room for Z5. */
const SWITCHES = { eeprom: { __layout: 10003, xsn: 1, xsv: 1500, xtm: 100, ysn: 1, ysv: 1500, ytm: 100, zsx: 1, zsv: 1500, ztm: 60, aam: 3 } };
const CUT = ['G0 Z5', 'G0 X0 Y0', 'G1 Z-1 F300', 'G1 X20 F900', 'G1 Y20', 'G0 Z5'];
const file = (...lines: string[]) => ['G21 G90 G17', ...lines, 'M30', ''].join('\n');

const step = (page: Page, id: string) => page.locator(`[data-job-step="${id}"]`);
const card = (page: Page) => page.locator('[data-job-panel="zero"]');
const offer = (page: Page) => page.locator('[data-action="zero-select"]');
const next = (page: Page) => page.locator('[data-action="job-step-next"]');
const row = (page: Page, id: string) => page.locator(`[data-ready-item="${id}"]`);

async function shots(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return;
  for (const [width, height] of [[1280, 800], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await page.locator('[data-job-panel="zero"] .zero-act').first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/${name}-simple-${String(width)}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}

/** In Simple, with `text` open and checked; homed unless `home` is false. */
async function opened(page: Page, text: string, home = true): Promise<Worker> {
  const worker = await connect(page, SWITCHES);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('[data-action="ui-level-simple"]').click();
  await put(page, worker, text);
  if (home) await homed(worker);
  await step(page, 'zero').click();
  return worker;
}

async function put(page: Page, worker: Worker, text: string): Promise<void> {
  await step(page, 'run').click();
  await page.locator('[data-region="job"] [data-preview="file"]').setInputFiles({ name: 'part.nc', mimeType: 'text/plain', buffer: Buffer.from(text) });
  await checked(worker);
}

const checked = (worker: Worker) => expect.poll(() => phase(worker), { timeout: 15_000 }).toMatch(/^(ready|blocked)$/);

async function homed(worker: Worker): Promise<void> {
  expect(await motion(worker, { op: 'home', axes: ['x', 'y', 'z'] })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).base, { timeout: 40_000 }).toBe('IDLE_HOMED');
  await checked(worker);
}

/** From rest to rest: a press during a move is refused. The selection before it may still be read, and a refused press is dropped, so only one of these moves. */
async function jog(worker: Worker, axes: object, distanceMm: number): Promise<void> {
  await expect.poll(async () => (await motion(worker, { op: 'jog', axes, distanceMm, feed: 1500 })).ok, { timeout: 15_000 }).toBe(true);
  await expect.poll(async () => (await session(worker) as unknown as { motion: unknown }).motion, { timeout: 15_000 }).toBeNull();
}

async function zero(page: Page): Promise<void> {
  const button = page.getByRole('button', { name: 'Set X, Y and Z work zero here', exact: true });
  await expect(button).toBeEnabled({ timeout: 15_000 });
  await button.click();
}

const TWO = file('G54', ...CUT, 'G55', ...CUT);

test('two zeros, the first too high: that one is set again before the other system is offered', async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await opened(page, TWO);
  await zero(page);
  await expect(card(page)).toContainText('beyond its travel limit');
  await expect(card(page)).toContainText('Jog the tool');
  await expect(offer(page)).toHaveCount(0);
  await expect(next(page)).not.toHaveClass(/primary/);
  await shots(page, 'two-stays-in-first');
  await jog(worker, { z: -1 }, 20);
  await zero(page);
  await expect(offer(page)).toHaveText('Select G55 first');
});

test('two zeros, both set and the first too high: its system is offered again, and the job can start', async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await opened(page, TWO);
  await zero(page);
  await expect(card(page)).toContainText('beyond its travel limit');
  // Refused while the zero is still read back.
  await expect.poll(async () => (await motion(worker, { op: 'selectCoord', system: 2 })).ok, { timeout: 15_000 }).toBe(true);
  await jog(worker, { z: -1 }, 20);
  await jog(worker, { x: 1 }, 30);
  await zero(page);
  // Both are set, and the first part still goes past the top.
  await expect(offer(page)).toHaveText('Select G54 first');
  await expect(card(page)).toContainText('Select G54 first.');
  await expect(card(page)).not.toContainText('Work zero set here.');
  await expect(card(page)).not.toContainText('past the');
  await expect(next(page)).not.toHaveClass(/primary/);
  await shots(page, 'two-first-too-high');
  await step(page, 'run').click();
  await expect(row(page, 'file')).toContainText('(G54)');
  await expect(row(page, 'cut')).toHaveCount(0);
  await row(page, 'file').getByRole('button', { name: 'Go to Zero' }).click();
  await offer(page).click();
  await expect(card(page)).toContainText('Jog the tool');
  await zero(page);
  await expect(card(page)).toContainText('Work zero set here.');
  await expect(offer(page)).toHaveCount(0);
  await expect(next(page)).toHaveClass(/primary/);
  await step(page, 'run').click();
  await expect(row(page, 'file')).toHaveAttribute('data-mark', 'done');
  await expect(row(page, 'travel')).toHaveAttribute('data-mark', 'done');
});

test('a file with its own G92, zeroed too high: no "set here", and Run leads back', async ({ page }) => {
  test.setTimeout(90_000);
  const worker = await opened(page, file('G92 X0 Y0 Z0', ...CUT, 'G92.1'));
  await zero(page);
  await expect(card(page)).toContainText('beyond its travel limit');
  await expect(card(page)).toContainText('Jog the tool');
  await expect(card(page)).not.toContainText('Work zero set here.');
  await expect(next(page)).not.toHaveClass(/primary/);
  await shots(page, 'g92-too-high');
  await step(page, 'run').click();
  await row(page, 'file').getByRole('button', { name: 'Go to Zero' }).click();
  await jog(worker, { z: -1 }, 20);
  await zero(page);
  await expect(card(page)).toContainText('Work zero set here.');
  await expect(next(page)).toHaveClass(/primary/);
});

test('a first part without a system: the card says what to write, and then offers the second zero', async ({ page }) => {
  test.setTimeout(120_000);
  const help = 'Write G54 at the start of the file, then open it again to set each zero.';
  const worker = await opened(page, file(...CUT, 'G55', ...CUT));
  await jog(worker, { z: -1 }, 20);
  await zero(page);
  await expect(card(page)).toContainText(help);
  await expect(card(page)).not.toContainText('Zero set on the board');
  await expect(next(page)).not.toHaveClass(/primary/);
  await shots(page, 'first-part-unnamed');
  await step(page, 'run').click();
  await expect(row(page, 'file')).toContainText('(G55)');
  await row(page, 'file').getByRole('button', { name: 'Go to Zero' }).click();
  await expect(card(page)).toContainText(help);
  // With G54 written the first zero stands, and the second is the next press.
  await put(page, worker, file('G54', ...CUT, 'G55', ...CUT));
  await step(page, 'zero').click();
  await expect(card(page)).not.toContainText(help);
  await expect(offer(page)).toHaveText('Select G55 first');
});

test('a first part without a system, on a board without switches: the travel question leads to what helps, not in a circle (WK-3b)', async ({ page }) => {
  test.setTimeout(90_000);
  const worker = await connect(page, { eeprom: { __layout: 10003, xsn: 0, xsx: 0, ysn: 0, ysx: 0, zsn: 0, zsx: 0, xtm: 100, ytm: 100, ztm: 60, aam: 3 } });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('[data-action="ui-level-simple"]').click();
  await put(page, worker, file(...CUT, 'G55', 'G1 X120 F900'));
  await step(page, 'zero').click();
  await zero(page);
  await expect(card(page)).toContainText('Write G54 at the start of the file');
  await step(page, 'run').click();
  await page.locator('[data-job="confirm-start-box"]').check();
  await page.locator('[data-action="start-job"]').click();
  await page.locator('[data-action="travel-zero"]').click();
  await expect(card(page)).toContainText('Write G54 at the start of the file');
});

test('after Home the travel of the open file is judged again, without a new zero', async ({ page }) => {
  test.setTimeout(90_000);
  const worker = await opened(page, file(...CUT), false);
  await step(page, 'run').click();
  await expect(row(page, 'travel').getByRole('button', { name: /^Home / })).toBeVisible();
  await homed(worker);
  await expect(row(page, 'travel').getByRole('button', { name: /^Home / })).toHaveCount(0);
  await expect(row(page, 'file')).toContainText('beyond its travel limit');
});

test('Home after a job has run: its result stays while the file is checked again', async ({ page }) => {
  test.setTimeout(90_000);
  const worker = await opened(page, file('G1 X5 F600', 'G1 Y5'));
  await step(page, 'run').click();
  await start(page);
  await expect.poll(() => phase(worker), { timeout: 20_000 }).toBe('done');
  await expect(page.locator('[data-action="run-again"]')).toBeVisible();
  // Every change of the page counts: the check is over before a look from outside lands.
  const gone = await page.evaluateHandle(() => {
    const seen = { gone: 0 };
    new MutationObserver(() => { if (document.querySelector('[data-action="run-again"]') === null) seen.gone++; })
      .observe(document.body, { subtree: true, childList: true, attributes: true });
    return seen;
  });
  expect(await motion(worker, { op: 'home', axes: ['x', 'y', 'z'] })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).base).not.toBe('IDLE_HOMED');
  await expect.poll(async () => (await session(worker)).base, { timeout: 40_000 }).toBe('IDLE_HOMED');
  // The check starts after the reads and takes about a third of a second.
  await page.waitForTimeout(2000);
  expect(await phase(worker)).toBe('done');
  expect(await gone.jsonValue()).toEqual({ gone: 0 });
});
