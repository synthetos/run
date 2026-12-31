/**
 * The bit of the file's first tool change is already in the spindle (C42, SAFETY H74; owner, 2026-12-31), in the built
 * app (fake-serial TEST build). The one start tick names it, the Tools row counts only the changes Run stops for, and
 * the job runs through its first M6. Where the bit is not certain the tick does not name it, and Run stops as always.
 * With RUN_SCREENSHOTS_DIR set, the Run step and the running job in both themes.
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, open, phase, start } from './jobFlow.ts';
import { ownTools } from './ownTools.ts';

test.beforeEach(({ page }) => ownTools(page));

const SHOTS = process.env['RUN_SCREENSHOTS_DIR'];
const NAMED = 'T1, 3.175 mm 2-flute up-cut in the spindle';

/** Short moves back and forth, long enough to look at the running job. */
const CUT = Array.from({ length: 24 }, (_, i) => `G1 X${i % 2 === 0 ? 5 : 0} F800`);
const file = (...lines: string[]): string => ['G21 G90', ...lines, 'M5', 'M30', ''].join('\n');

const tick = (page: Page) => page.locator('[data-job="confirm-start"]');
const toolsRow = (page: Page) => page.locator('[data-ready-summary="tool"]');

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return;
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.waitForTimeout(300);
    await page.locator('.job-work-panel').screenshot({ path: `${SHOTS}/${name}-${theme}.png` });
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}-page.png` });
  }
}

/** The tool change lines the simulated board was sent. */
function toolChanges(worker: Worker): Promise<string[]> {
  return worker.evaluate(() => {
    interface Entry { readonly kind: string; readonly data: Uint8Array }
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: { endpoint: { transcript: { entries(): readonly Entry[] } } }[] } }).__RUN_FAKE_SERIAL__;
    return (registry?.ports.at(-1)?.endpoint.transcript.entries() ?? []).filter((e) => e.kind === 'host-write')
      .map((e) => String.fromCharCode(...e.data)).filter((line) => line.includes('M6'));
  });
}

test('the tick names the bit, the Tools row goes, and the job runs through its first tool change', async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await connect(page);
  await open(page, file('T1 M6', 'M3 S18000', ...CUT), 'plate.nc');
  await expect(tick(page)).toContainText(NAMED);
  await expect(toolsRow(page)).toHaveCount(0);
  await expect(page.getByText('Tool change (T1): Run stops here, unless you confirm this bit at Start.').first()).toBeVisible();
  await shot(page, 'tick-named');
  await start(page);
  // The first cut after the change is running: no stop, and the board was sent the M6 once.
  await expect.poll(() => toolChanges(worker), { timeout: 20_000 }).toEqual(['N2 T1 M6\n']);
  await expect.poll(() => phase(worker), { timeout: 10_000 }).toBe('running');
  await expect(page.locator('[data-job="tool-change"]')).toHaveCount(0);
  await shot(page, 'running');
  await expect.poll(() => phase(worker), { timeout: 60_000 }).toBe('done');
  expect(await toolChanges(worker)).toEqual(['N2 T1 M6\n']);
});

test('a second tool change stays in the Tools row', async ({ page }) => {
  await connect(page);
  await open(page, file('T1 M6', 'M3 S18000', ...CUT, 'T2 M6', 'M3 S18000', ...CUT), 'two-tools.nc');
  await expect(tick(page)).toContainText(NAMED);
  await expect(toolsRow(page)).toContainText('1 tool change');
  await shot(page, 'tick-two-tools');
});

test('a move before the tool change: the tick does not name the bit, and Run stops for it', async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await connect(page);
  await open(page, file('G0 X1', 'T1 M6', 'M3 S18000', ...CUT), 'move-first.nc');
  await expect(tick(page)).toBeVisible();
  await expect(tick(page)).not.toContainText('in the spindle');
  await expect(toolsRow(page)).toContainText('1 tool change');
  await shot(page, 'tick-not-named');
  await start(page);
  await expect.poll(() => phase(worker), { timeout: 20_000 }).toBe('toolChange');
  expect(await toolChanges(worker)).toEqual([]);
  await shot(page, 'stopped');
});

test('the file describes another T1: the row says so, and the tick does not name the bit', async ({ page }) => {
  await connect(page);
  await open(page, file('(Boss top: T1 D6 flat end mill)', 'T1 M6', 'M3 S18000', ...CUT), 'other-tool.nc');
  await expect(toolsRow(page)).toHaveText('T1 doesn’t match the file.');
  await expect(tick(page)).toBeVisible();
  await expect(tick(page)).not.toContainText('in the spindle');
  await shot(page, 'tick-other-tool');
});
