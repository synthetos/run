/**
 * The machine strip holds still when the spindle starts or stops at rest (2026-12-31), in the built app
 * (fake-serial TEST build). On a computer, the Spindle reading keeps the room of its longest "on" value, so Feed
 * does not move (styles/strip-fit.css). On a phone, the strip keeps its height, so Pause and Stop job stay where
 * they were. With RUN_SCREENSHOTS_DIR set, the strip is captured off and on at 1280 and 390 px.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, open, phase, start, zigzag } from './jobFlow.ts';
import { request } from './machineWorker.ts';

const SHOTS = process.env['RUN_SCREENSHOTS_DIR'];
const STRIP = '[data-region="machine-strip"]';
const COMPUTERS = [1000, 1280, 1440, 1600] as const;
const PHONES = [320, 360, 390] as const;

interface Place {
  readonly feed: number;
  readonly spindle: number;
  readonly whole: boolean;
  readonly pause: number;
  readonly stop: number;
  readonly height: number;
}

/** Where Feed starts, the Spindle reading's width (and whether its value is whole), where the stops sit, the strip's height. */
async function place(page: Page, width: number): Promise<Place> {
  await page.setViewportSize({ width, height: 800 });
  return page.locator(STRIP).evaluate(async (strip) => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(resolve));
    const box = (selector: string): DOMRect => strip.querySelector(selector)!.getBoundingClientRect();
    const value = box('.ro-spindle .whole-value');
    const frame = box('.ro-spindle strong');
    return {
      feed: box('.ro-feed').left,
      spindle: box('.ro-spindle').width,
      whole: value.width > 0 && value.top < frame.bottom && value.left >= frame.left - 0.5 && value.right <= frame.right + 0.5,
      pause: box('[data-safety="W2"]').top,
      stop: box('[data-action="stop-job"]').top,
      height: strip.getBoundingClientRect().height,
    };
  });
}

async function places(page: Page): Promise<Map<number, Place>> {
  const found = new Map<number, Place>();
  for (const width of [...COMPUTERS, ...PHONES]) found.set(width, await place(page, width));
  return found;
}

async function pictures(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return;
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    await page.locator(STRIP).screenshot({ path: `${SHOTS}/${name}-${String(width)}.png` });
  }
}

/** Starts or stops the spindle from the Spindle tab, at a width where the tab shows. */
async function spindle(page: Page, on: boolean): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('[data-tab="spindle"]').click();
  const reading = page.locator(`${STRIP} [data-readout="Spindle"]`);
  if (on) {
    await page.getByRole('button', { name: 'CW', exact: true }).click();
    await page.locator('[data-action="motion-confirm"]').click();
    await expect(reading).toContainText('rpm');
    // The strip's own sentence at rest: it is what made the phone strip grow.
    await expect(page.locator(`${STRIP} .meta-text`)).toHaveText('The spindle is on.');
  } else {
    await page.getByRole('button', { name: 'Off', exact: true }).click();
    await expect(reading).toHaveText('Off');
    await expect(page.locator(`${STRIP} .meta-text`)).toHaveCount(0);
  }
}

function expectSame(before: Map<number, Place>, after: Map<number, Place>, moment: string): void {
  for (const width of COMPUTERS) {
    const [a, b] = [before.get(width)!, after.get(width)!];
    const detail = `${moment} at ${String(width)} px ${JSON.stringify({ before: a, after: b })}`;
    expect(Math.abs(b.feed - a.feed), `Feed stays put ${detail}`).toBeLessThanOrEqual(0.5);
    expect(Math.abs(b.spindle - a.spindle), `the Spindle reading keeps its width ${detail}`).toBeLessThanOrEqual(0.5);
    expect(Math.abs(b.height - a.height), `the strip keeps its height ${detail}`).toBeLessThanOrEqual(0.5);
    expect(b.whole && a.whole, `the Spindle value is whole ${detail}`).toBe(true);
  }
  for (const width of PHONES) {
    const [a, b] = [before.get(width)!, after.get(width)!];
    const detail = `${moment} at ${String(width)} px ${JSON.stringify({ before: a, after: b })}`;
    expect(Math.abs(b.height - a.height), `the strip keeps its height ${detail}`).toBeLessThanOrEqual(0.5);
    expect(Math.abs(b.pause - a.pause), `Pause stays put ${detail}`).toBeLessThanOrEqual(0.5);
    expect(Math.abs(b.stop - a.stop), `Stop job stays put ${detail}`).toBeLessThanOrEqual(0.5);
  }
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the strip holds still when the spindle starts and stops at rest (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await connect(page);
    await expect(page.locator(`${STRIP} [data-readout="Spindle"]`)).toHaveText('Off');
    const off = await places(page);
    await pictures(page, `${colorScheme}-off`);
    await spindle(page, true);
    const on = await places(page);
    await pictures(page, `${colorScheme}-on`);
    expectSame(off, on, 'when the spindle starts');
    await spindle(page, false);
    expectSame(on, await places(page), 'when the spindle stops');
  });
}

/** On each phone, the top of Pause and of Stop job and the strip's height. */
async function phoneStops(page: Page): Promise<Map<number, readonly number[]>> {
  const found = new Map<number, readonly number[]>();
  for (const width of PHONES) {
    await page.setViewportSize({ width, height: 800 });
    found.set(width, await page.locator(STRIP).evaluate(async (strip) => {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const box = (selector: string): DOMRect => strip.querySelector(selector)!.getBoundingClientRect();
      return [box('[data-safety="W2"]').top, box('[data-action="stop-job"]').top, strip.getBoundingClientRect().height];
    }));
  }
  return found;
}

/** The phones on which something moved, with both places. */
function movedStops(before: Map<number, readonly number[]>, after: Map<number, readonly number[]>): string[] {
  return [...after].flatMap(([width, now]) => {
    const was = before.get(width)!;
    return was.some((v, i) => Math.abs(v - now[i]!) > 0.5) ? [`${String(width)} px ${JSON.stringify({ was, now })}`] : [];
  });
}

test('on a phone, Pause and Stop job stay put from running to paused, program stop, tool change and stopped', async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await connect(page);
  await open(page, zigzag(40, ['M0', 'G1 X9 F800', 'M5', 'T2 M6', 'M3 S8000', 'G1 X0 F800', 'M5'], ['M3 S8000']));
  await start(page);
  await expect.poll(() => phase(worker), { timeout: 10_000 }).toBe('running');
  const running = await phoneStops(page);
  const expectPut = async (state: string): Promise<void> => {
    // Polled: the end of a job lets the screen lock go and the Run step asks for it again, so its line is out for a moment.
    await expect.poll(async () => movedStops(running, await phoneStops(page)), { message: `the stops moved: ${state}`, timeout: 5000 }).toEqual([]);
  };
  const resume = page.locator(`${STRIP} [data-machine-control="resume"]`);
  await page.locator(`${STRIP} [data-safety="W2"]`).click();
  await expect.poll(() => phase(worker), { timeout: 10_000 }).toBe('paused');
  await expect(page.locator(`${STRIP} [data-safety="W30"]`)).toBeVisible();
  await expectPut('paused');
  await resume.click();
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('programStop');
  // Layout B puts the card above the drawing. W17 yields to W30 only when scrolled away.
  const cardWarning = page.locator('.job-work-panel [data-safety="W17"]');
  await expect(cardWarning).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator(`${STRIP} [data-safety="W30"]`)).toHaveCount(0);
  await expectPut('program stop with card');
  await page.locator('.job-view').evaluate(view => { view.scrollTop = view.scrollHeight; });
  await expect(cardWarning).not.toBeInViewport();
  await expect(page.locator(`${STRIP} [data-safety="W30"]`)).toBeVisible();
  await expectPut('program stop');
  await resume.click();
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('toolChange');
  await expectPut('tool change');
  expect(await request(worker, { v: 3, kind: 'intent', intent: 'stopJob' })).toMatchObject({ ok: true });
  await expect.poll(() => phase(worker), { timeout: 15_000 }).toBe('stopped');
  await expectPut('stopped');
});
