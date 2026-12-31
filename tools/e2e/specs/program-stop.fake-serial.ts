/**
 * A program stop (M0) as the board run of 2026-12-31 saw it (O-1 to O-4): the warning once, on the card; the Line fact,
 * the highlighted row and the text name the M0's own line; the strip never says "Machine idle" while the job owns the
 * machine, never "feedhold", and offers Resume as after a Pause.
 */
import { expect, test } from './fixtures.ts';
import { request } from './machineWorker.ts';
import { connect, open, phase, session, start } from './jobFlow.ts';

const BOARD = { build: { fb: 450.07, fv: 0.97, hv: 8, layout: 10003 }, eeprom: { __layout: 10003, p1csh: 12000 } };
// The M0 is line 11 of the file; the last move before it is line 10.
const FILE = ['G21 G90', 'M3 S8000', 'G0 X0 Y0', ...Array.from({ length: 7 }, (_, i) => `G1 X${i % 2 === 0 ? 5 : 0} F600`), 'M0', 'G1 X9', 'G1 X0', 'M5', 'M30'].join('\n');
const SHOTS = process.env['RUN_SCREENSHOTS_DIR'];

test('at an M0: one warning, the M0 line everywhere, Resume in the strip, never Machine idle', async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await connect(page, BOARD);
  await open(page, FILE);
  await page.setViewportSize({ width: 1280, height: 800 });
  // Every state the strip says while the job owns the machine, as the page draws it.
  await page.evaluate(() => {
    const said = ((globalThis as unknown as { __said: string[] }).__said = [] as string[]);
    const title = document.querySelector('[data-strip="state"]') as HTMLElement;
    const note = (): void => {
      const running = document.querySelector('[data-job="status"]')?.getAttribute('data-phase');
      if (running !== undefined && !['done', 'stopped', 'failed', 'checking', 'preparing'].includes(running ?? '')) said.push(`${String(running)}: ${title.innerText}`);
    };
    new MutationObserver(note).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-phase'] });
  });
  await start(page);
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('programStop');

  const strip = page.locator('[data-region="machine-strip"]');
  const card = page.locator('[data-region="job"]');
  await expect(card.locator('[data-safety="W17"]')).toBeVisible();
  const said = await page.evaluate(() => [...new Set((globalThis as unknown as { __said: string[] }).__said)]);
  expect.soft(said.filter((s) => s.includes('Machine idle')), `the strip said: ${said.join(' | ')}`).toEqual([]);

  // O-1: once, on the card.
  await expect.soft(strip.locator('[data-strip="state"]')).toHaveText('Paused · spindle still on');
  await expect.soft(strip).not.toContainText(/feedhold does not|MAY BE RUNNING/i);
  await expect.soft(card.locator('[data-job="status"]')).not.toContainText('may still be running');

  // O-2: the same line in the fact, the strip and the list.
  expect.soft((await session(worker)).job?.executing?.line).toBe(11);
  await expect.soft(card.locator('[data-job="status"]')).toContainText('file line 11');
  await expect.soft(strip).toContainText('file line 11');
  await expect.soft(page.locator('.preview-list [data-executing="true"]')).toContainText('M0');

  // O-4: Resume in the strip, beside Pause and Stop job, which stay.
  await expect.soft(strip.locator('[data-safety="W2"]')).toBeEnabled();
  await expect.soft(strip.locator('[data-action="stop-job"]')).toBeEnabled();
  if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/program-stop.png` });
  await strip.locator('[data-machine-control="resume"]').click({ timeout: 5000 });
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('done');
});

test('Stop job at an M0 names the M0 line', async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await connect(page, BOARD);
  await open(page, FILE);
  await start(page);
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('programStop');
  expect(await request(worker, { v: 3, kind: 'intent', intent: 'stopJob' })).toMatchObject({ ok: true });
  await expect.poll(() => phase(worker), { timeout: 15_000 }).toBe('stopped');
  await expect(page.locator('[data-job="line"]')).toHaveText('Stopped at file line 11');
});
