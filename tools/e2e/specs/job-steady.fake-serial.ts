/**
 * The Job page keeps still while a job runs (owner 2026-12-31): the step bar, the picture, the row under it, the
 * lower pane and the card's footer have the same box at idle, running, paused, resumed and stopped by a fault, at both
 * laptop heights, in Simple and Advanced, light and dark. The override rows keep theirs, with a note and without.
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, open, phase, start, zigzag } from './jobFlow.ts';

const BOARD = { build: { fb: 450.07, fv: 0.97, hv: 8, layout: 10003 }, eeprom: { __layout: 10003, p1csh: 12000 } };
const FRAME = { steps: '.job-view .job-step-bar', picture: '.job-view .viewer', row: '.job-view .timeline', pane: '.job-view .dock' };
const FOOT = { footer: '.job-work-panel :is(.job-step-actions, .ready-buttons):has(button)' };
const ROWS = { overrides: '[data-region="overrides"]', feed: '[data-override="feed"]', spindle: '[data-override="spindle"]' };

type Boxes = Record<string, readonly number[] | null>;

function boxes(page: Page, parts: Readonly<Record<string, string>>): Promise<Boxes> {
  return page.evaluate((list) => Object.fromEntries(Object.entries(list).map(([name, selector]) => {
    const el = [...document.querySelectorAll(selector)].find((e) => e.getClientRects().length > 0);
    const r = el?.getBoundingClientRect();
    return [name, r === undefined ? null : [r.left, r.top, r.width, r.height]];
  })), parts);
}

function expectSame(now: Boxes, before: Boxes, state: string): void {
  for (const [name, was] of Object.entries(before)) {
    const is = now[name] ?? null;
    const moved = was === null || is === null ? Infinity : Math.max(...was.map((v, i) => Math.abs(v - (is[i] ?? Infinity))));
    expect.soft(moved, `${name} moved: ${state} ${JSON.stringify({ was, is })}`).toBeLessThanOrEqual(0.5);
  }
}

/** Every layout this page has at a laptop: both levels at both heights. */
async function everyLayout(page: Page, parts: Readonly<Record<string, string>>): Promise<Map<string, Boxes>> {
  const seen = new Map<string, Boxes>();
  for (const level of ['simple', 'advanced']) {
    await page.locator(`[data-action="ui-level-${level}"]`).click();
    for (const height of [800, 700]) {
      await page.setViewportSize({ width: 1280, height });
      await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
      seen.set(`${level} ${String(height)}`, await boxes(page, parts));
    }
  }
  return seen;
}

function expectAllSame(now: Map<string, Boxes>, before: Map<string, Boxes>, state: string): void {
  for (const [layout, was] of before) expectSame(now.get(layout) ?? {}, was, `${state}, ${layout}`);
}

function limitSwitch(worker: Worker): Promise<void> {
  return worker.evaluate(() => {
    const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__: { devices: { injectLimitSwitch(input: number): void }[] } };
    scope.__RUN_FAKE_SERIAL__.devices.at(-1)!.injectLimitSwitch(2);
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`nothing moves from idle to running to paused and back (${colorScheme})`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.emulateMedia({ colorScheme });
    const worker = await connect(page, BOARD);
    await open(page, zigzag(200, [], ['M3 S11000']));
    const idle = await everyLayout(page, { ...FRAME, ...FOOT });
    for (const [layout, all] of idle) expect(Object.values(all), `every part is shown: ${layout}`).not.toContain(null);

    await start(page);
    await expect.poll(() => phase(worker), { timeout: 20_000 }).toBe('running');
    const running = await everyLayout(page, { ...FRAME, ...FOOT, ...ROWS });
    expectAllSame(running, idle, 'running');
    await expect(page.locator('[data-override="spindle"] .ov-value')).toHaveText('100%');

    // A held note comes: 11 000 rpm and 20 % more is past this board's 12 000.
    for (const value of ['110%', '120%']) {
      await page.getByRole('button', { name: 'Spindle plus 10%' }).click();
      await expect(page.locator('[data-override="spindle"] .ov-value')).toHaveText(value);
    }
    await expect(page.locator('[data-override="spindle"] .ov-reason')).toHaveText('Held at its highest speed');
    expectAllSame(await everyLayout(page, { ...FRAME, ...FOOT, ...ROWS }), running, 'running, held');

    await page.locator('[data-region="machine-strip"] [data-safety="W2"]').click();
    await expect.poll(() => phase(worker), { timeout: 10_000 }).toBe('paused');
    expectAllSame(await everyLayout(page, { ...FRAME, ...FOOT, ...ROWS }), running, 'paused');

    await page.locator('[data-machine-control="resume"]:visible').first().click();
    await expect.poll(() => phase(worker), { timeout: 10_000 }).toBe('running');
    expectAllSame(await everyLayout(page, { ...FRAME, ...FOOT, ...ROWS }), running, 'resumed');

    // A limit switch ends the job: the card becomes the ended card, and the frame keeps still.
    await limitSwitch(worker);
    await expect.poll(() => phase(worker), { timeout: 15_000 }).toMatch(/^(failed|stopped)$/);
    await expect(page.locator('[data-region="overrides"]')).toHaveCount(0);
    expectAllSame(await everyLayout(page, FRAME), idle, 'ended by a limit switch');
  });
}
