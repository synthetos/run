/**
 * Spindle off at a breakpoint (SAFETY H75): the title and the tile follow the board's report, and the one press that
 * goes on says "spindle on". With BREAKPOINT_SHOTS set, pictures are saved at every size in both themes.
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, open, phase, settled, start } from './jobFlow.ts';

const FILE = `${['G21 G90', 'M3 S16000', 'G1 X2 F800', 'G1 X0', 'G1 X2', 'G1 X0', 'G1 X2', 'G1 X0', 'G1 X20', 'G1 X0', 'M5', 'M30'].join('\n')}\n`;
const SIZES = [[1280, 800], [1280, 700], [768, 1024], [390, 844]] as const;

const title = (page: Page) => page.locator('[data-strip="state"]');
const resume = (page: Page) => page.locator('.job-work-panel > .job-step-actions [data-action="job-resume"]');
const tile = (page: Page) => page.locator('.job-work-panel .run-wells > div').first();

/** What went to the board, without the reads and the line numbers. */
function sent(worker: Worker): Promise<string[]> {
  return worker.evaluate(() => {
    interface Entry { readonly kind: string; readonly data: Uint8Array }
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: { endpoint: { transcript: { entries(): readonly Entry[] } } }[] } }).__RUN_FAKE_SERIAL__;
    return registry.ports.at(-1)!.endpoint.transcript.entries().filter((e) => e.kind === 'host-write')
      .map((e) => String.fromCharCode(...e.data).trim().replace(/^N\d+ /, '')).filter((x) => x !== '' && !x.startsWith('{') && x !== '\x05');
  });
}

async function atBreakpoint(page: Page): Promise<Worker> {
  const worker = await connect(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, FILE, 'plate.nc');
  await page.locator('[data-tab="gcode"]').click();
  await page.locator('.preview-row[data-line="9"] [data-gcode="breakpoint"]').click();
  await start(page);
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('breakpoint');
  return worker;
}

/** In Advanced the spindle has a tab of its own beside the picture. */
async function spindleOff(page: Page): Promise<void> {
  const tab = page.getByRole('tab', { name: 'Spindle', exact: true });
  if (await tab.isVisible()) await tab.click();
  await page.getByRole('button', { name: 'Off', exact: true }).click();
}

/** At every size: the heading, the tile and the button are whole, and nothing of the card is cut. */
async function everySize(page: Page, name: string): Promise<void> {
  const dir = process.env['BREAKPOINT_SHOTS'];
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    if (width > 390) for (const part of [page.locator('.job-work-panel [data-safety="W43"]'), tile(page), resume(page)]) await expect(part).toBeInViewport({ ratio: 0.99 });
    const cut = await page.locator('.job-work-panel :is(.breakpoint-head, .run-wells dt, .run-wells dd, .job-step-actions button)').evaluateAll(
      (els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent));
    expect.soft(cut, `${name} ${width}x${height}`).toEqual([]);
    if (!dir) continue;
    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate((t) => { document.documentElement.dataset['theme'] = t; }, theme);
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${dir}/${name}-${width}x${height}-${theme}.png` });
    }
    await page.evaluate(() => { document.documentElement.dataset['theme'] = 'light'; });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}

/** Presses the button that says "spindle on" as it is drawn and up to 900 ms later, by the page itself. */
const pressAsDrawn = (page: Page): Promise<number> => page.evaluate(() => new Promise<number>((done) => {
  let presses = 0;
  const find = () => {
    const el = document.querySelector('.job-step-actions [data-action="job-resume"]');
    return el?.textContent === 'Resume, spindle on' ? el : null;
  };
  const once = () => {
    const el = find();
    if (el === null) return;
    presses += 1;
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
  };
  const end = () => done(presses);
  const watch = new MutationObserver(() => {
    if (find() === null) return;
    watch.disconnect();
    once();
    for (const ms of [150, 400, 600, 900]) setTimeout(once, ms);
    setTimeout(end, 950);
  });
  watch.observe(document.body, { childList: true, subtree: true, characterData: true });
}));

test('switched off and on again: one press, one M3 with its speed, then the next line', async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await atBreakpoint(page);
  await expect(title(page)).toHaveText('Paused · spindle still on');
  await expect(tile(page)).toHaveText(/^Spindle on16.000 rpm$/);
  await expect(resume(page)).toHaveText('Resume');
  await everySize(page, 'on');
  await spindleOff(page);
  await expect(resume(page)).toHaveText('Resume, spindle on');
  await expect(title(page)).toHaveText('Paused');
  await expect(tile(page)).toHaveText(/^Off · starts at16.000 rpm$/);
  await expect(page.locator('.job-work-panel')).not.toContainText('still on');
  await everySize(page, 'off');
  const before = (await sent(worker)).length;
  await (await settled(resume(page), 1100)).dblclick();
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('done');
  expect((await sent(worker)).slice(before).slice(0, 2)).toEqual(['M3 S16000', 'G1 X20']);
  expect((await sent(worker)).slice(before).filter((x) => /^M3\b/.test(x))).toHaveLength(1);
});

test('the button takes no press in its first second', async ({ page }) => {
  test.setTimeout(90_000);
  const worker = await atBreakpoint(page);
  await page.getByRole('button', { name: 'Simple', exact: true }).click();
  const early = pressAsDrawn(page);
  await spindleOff(page);
  expect(await early).toBe(5);
  expect(await phase(worker)).toBe('breakpoint');
  expect((await sent(worker)).filter((x) => /^M3\b/.test(x))).toEqual(['M3 S16000']);
  await everySize(page, 'simple-off');
});

test('on another step the card beside it has the same button', async ({ page }) => {
  test.setTimeout(90_000);
  const worker = await atBreakpoint(page);
  await spindleOff(page);
  await page.locator('[data-job-step="check"]').click();
  const card = page.locator('[data-job="breakpoint"]');
  await expect(card.locator('[data-safety="W43"]')).toHaveText('Stopped at breakpoint · before line 9');
  const go = card.locator('[data-action="job-resume"]');
  await expect(go).toHaveText('Resume, spindle on');
  await (await settled(go, 1100)).click();
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('done');
  expect((await sent(worker)).filter((x) => /^M3\b/.test(x))).toHaveLength(2);
});
