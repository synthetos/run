/**
 * A program stop (M0) as the board run of 2026-12-31 saw it (O-1 to O-4): the warning once, on the card, or in the
 * strip wherever the card is out of sight; the Line fact,
 * the highlighted row and the text name the M0's own line; the strip never says "Machine idle" while the job owns the
 * machine, never "feedhold", and offers Resume as after a Pause.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { request } from './machineWorker.ts';
import { connect, open, phase, session, start } from './jobFlow.ts';

const BOARD = { build: { fb: 450.07, fv: 0.97, hv: 8, layout: 10003 }, eeprom: { __layout: 10003, p1csh: 12000 } };
// The M0 is line 11 of the file; the last move before it is line 10.
const FILE = ['G21 G90', 'M3 S8000 M8', 'G0 X0 Y0', ...Array.from({ length: 7 }, (_, i) => `G1 X${i % 2 === 0 ? 5 : 0} F600`), 'M0', 'G1 X9', 'G1 X0', 'M5', 'M30'].join('\n');
const SHOTS = process.env['RUN_SCREENSHOTS_DIR'];

/** A phone's indicator at its widest, where the strip has it (PairChipV2.tsx's markup; this host has no pairing). */
async function addPhone(page: Page): Promise<void> {
  await page.locator('[data-region="strip-connection"]').evaluate((el) => {
    const chip = Object.assign(document.createElement('button'), { className: 'pendant-chip', textContent: 'A phone has control.' });
    chip.setAttribute('data-control', 'held');
    el.after(chip);
  });
}

/** What the strip's parts do to each other: any two that overlap, and any that leaves the window. */
function stripFaults(page: Page): Promise<string[]> {
  return page.locator('[data-region="machine-strip"]').evaluate((strip) => {
    const parts = ['.state-title', '.strip-disconnect', '.pendant-chip', '.resume', '.readouts', '.stop-button', '.stop-job']
      .flatMap((name) => [...strip.querySelectorAll(name)].filter((e) => e.getClientRects().length > 0).map((e) => ({ name, r: e.getBoundingClientRect() })));
    const faults = parts.filter(({ r }) => r.left < 0 || r.right > innerWidth).map(({ name }) => `${name} leaves the window`);
    for (const [i, a] of parts.entries()) for (const b of parts.slice(i + 1)) if (a.r.left < b.r.right - 0.5 && b.r.left < a.r.right - 0.5) faults.push(`${a.name} over ${b.name}`);
    for (const name of ['.resume', '.stop-button', '.stop-job']) if (!parts.some((p) => p.name === name)) faults.push(`${name} is gone`);
    return faults;
  });
}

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
  const card = page.locator('.job-work-panel');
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
  for (const phone of [false, true]) {
    if (phone) await addPhone(page);
    for (const width of [1000, 1100, 1200, 1201, 1240, 1280, 1366, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      expect.soft(await stripFaults(page), `the strip at ${String(width)} px${phone ? ', a phone in control' : ''}`).toEqual([]);
    }
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await strip.locator('[data-machine-control="resume"]').click({ timeout: 5000 });
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('done');
});

/** Whether the card's warning is whole on the screen, and whether the strip has its own, with Resume. */
async function warnings(page: Page): Promise<{ card: boolean; strip: boolean; resume: boolean; stops: number[] }> {
  return page.evaluate(() => {
    const strip = document.querySelector('[data-region="machine-strip"]') as HTMLElement;
    const text = document.querySelector('.job-work-panel [data-safety="W17"]');
    const r = text?.getBoundingClientRect();
    const at = (y: number): Element | null => (r === undefined ? null : document.elementFromPoint(r.left + r.width / 2, y));
    return {
      card: r !== undefined && r.height > 0 && text!.contains(at(r.top + 2)) && text!.contains(at(r.bottom - 2)),
      strip: strip.querySelector('[data-safety="W30"]') !== null && strip.querySelector('[data-safety="W10"]') !== null,
      resume: strip.querySelector('[data-machine-control="resume"]')?.checkVisibility() === true,
      stops: ['[data-safety="W2"]', '[data-action="stop-job"]'].flatMap((q) => { const b = strip.querySelector(q)!.getBoundingClientRect(); return [b.left, b.top]; }),
    };
  });
}

for (const outputs of ['M3 S8000', 'M8']) {
  test(`at an M0 after ${outputs} the warning is always in sight: on the card, or else in the strip (JR-1)`, async ({ page }) => {
    test.setTimeout(120_000);
    const worker = await connect(page, BOARD);
    await open(page, FILE.replace('M3 S8000 M8', outputs));
    await start(page);
    await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('programStop');
    for (const [width, height] of [[1280, 800], [760, 900], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      const places: number[][] = [];
      for (const view of ['job', 'library', 'job'] as const) {
        await page.locator(`[data-region=rail] [data-view=${view}]`).click();
        const where = `${view} at ${String(width)} px`;
        await expect.poll(async () => { const w = await warnings(page); return w.card !== w.strip && w.resume; }, { message: `one warning and Resume: ${where}` }).toBe(true);
        const now = await warnings(page);
        if (view === 'library') expect(now.strip, where).toBe(true);
        if (view === 'job' && width === 1280) expect(now.card, where).toBe(true);
        places.push(now.stops);
        if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/m0-${outputs.slice(0, 2)}-${view}-${String(width)}.png` });
      }
      expect(places[1], `the stops stay put at ${String(width)} px`).toEqual(places[0]);
      // On a phone the card is under the picture: scrolled to, it says it, and the strip no longer does.
      await page.locator('.job-work-panel [data-safety="W17"]').scrollIntoViewIfNeeded();
      await expect.poll(async () => { const w = await warnings(page); return [w.card, w.strip]; }, { message: `scrolled to the card at ${String(width)} px` }).toEqual([true, false]);
      expect((await warnings(page)).stops, `the stops stay put at ${String(width)} px`).toEqual(places[0]);
    }
  });
}

for (const outputs of ['M3 S8000', 'M8']) {
  test(`at an M0 after ${outputs} a dialog over the card brings the strip's warning, and its closing takes it away (JR-6)`, async ({ page }) => {
    test.setTimeout(120_000);
    const worker = await connect(page, BOARD);
    await open(page, FILE.replace('M3 S8000 M8', outputs));
    await page.setViewportSize({ width: 1280, height: 800 });
    await start(page);
    await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('programStop');
    const where = async () => { const { strip, resume } = await warnings(page); return { strip, resume }; };
    await expect.poll(where).toEqual({ strip: false, resume: true });
    const { stops } = await warnings(page);
    await page.locator('.preview-row-report').first().click();
    await expect(page.locator('.report-dialog')).toBeVisible();
    await expect.poll(where).toEqual({ strip: true, resume: true });
    expect((await warnings(page)).stops).toEqual(stops);
    await page.locator('[data-action="report-close"]').click();
    await expect.poll(where).toEqual({ strip: false, resume: true });
  });
}

test('on arrival at an M0 with the card in view the strip never shows its own warning (JR-7)', async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await connect(page, BOARD);
  await open(page, FILE);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(() => {
    const scope = globalThis as unknown as { __drawn: number };
    scope.__drawn = 0;
    const look = (): void => {
      if (document.querySelector('[data-region="machine-strip"] [data-safety="W30"]') !== null) scope.__drawn++;
      requestAnimationFrame(look);
    };
    look();
  });
  await start(page);
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('programStop');
  await expect.poll(async () => (await warnings(page)).card).toBe(true);
  await expect.poll(async () => (await warnings(page)).strip).toBe(false);
  expect(await page.evaluate(() => (globalThis as unknown as { __drawn: number }).__drawn), 'frames with the warning in the strip').toBe(0);
});

test('Stop job at an M0 names the M0 line',async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await connect(page, BOARD);
  await open(page, FILE);
  await start(page);
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('programStop');
  expect(await request(worker, { v: 3, kind: 'intent', intent: 'stopJob' })).toMatchObject({ ok: true });
  await expect.poll(() => phase(worker), { timeout: 15_000 }).toBe('stopped');
  await expect(page.locator('[data-job="line"]')).toHaveText('Stopped at file line 11');
});
