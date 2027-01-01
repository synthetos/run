/**
 * The Job page keeps still while a job runs (owner 2026-12-31): the step bar, the picture, the row under it, the
 * lower pane and the card's footer have the same box while running, paused and resumed, at both
 * laptop heights, in Simple and Advanced, light and dark. The override rows keep theirs, with a note and without.
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, open, phase, start, zigzag } from './jobFlow.ts';

const BOARD = { build: { fb: 450.07, fv: 0.97, hv: 8, layout: 10003 }, eeprom: { __layout: 10003, p1csh: 12000 } };
const FRAME = { steps: '.job-view .job-step-bar', picture: '.job-view .viewer', row: '.job-view .timeline' };
const FOOT = { pane: '.job-view .dock', footer: '.job-work-panel :is(.job-step-actions, .ready-buttons):has(button)' };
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

/** What is on the picture below its toolbar, on a grid of points: the drawing alone, nothing written over it. */
function overPicture(page: Page): Promise<readonly string[]> {
  return page.evaluate(() => {
    const viewer = document.querySelector('.job-view .viewer') as HTMLElement;
    const box = viewer.getBoundingClientRect();
    const top = (viewer.querySelector('.viewer-top') as HTMLElement).getBoundingClientRect().bottom;
    const over = new Set<string>();
    for (let x = box.left + 8; x < box.right - 4; x += 16) {
      for (let y = top + 6; y < box.bottom - 4; y += 12) {
        for (const el of document.elementsFromPoint(x, y)) {
          if (el === viewer) break;
          if (el.closest('.preview-drawing') === null) over.add(el.className || el.tagName);
        }
      }
    }
    // Text that lets the pointer through is not found by a point: every text in the viewer is in its toolbar.
    for (const el of viewer.querySelectorAll<HTMLElement>(':scope > :not(.viewer-top, .preview-drawing)')) if (el.innerText.trim() !== '') over.add(el.innerText);
    return [...over];
  });
}

/** The job's colour key: five words whole, each on its own, inside a row of the usual height. */
async function expectKey(page: Page): Promise<void> {
  const key = await page.locator('.job-view .timeline').evaluate((row) => {
    const box = row.getBoundingClientRect();
    const words = [...row.querySelectorAll<HTMLElement>('[data-planner-legend]')].map((e) => ({ text: e.innerText, r: e.getBoundingClientRect() }));
    return { height: box.height, words: words.map((w) => w.text), lines: new Set(words.map((w) => Math.round(w.r.top))).size,
      spare: Math.round(box.right - Math.max(...words.map((w) => w.r.right))) };
  });
  expect(key).toMatchObject({ height: 32, words: ['Done', 'Executing', 'In the planner', 'Waiting for the board', 'Not sent'], lines: 1 });
  expect(key.spare, 'spare pixels right of the key').toBeGreaterThanOrEqual(8);
}

/** Every line a note can say is whole in the note's one line, and none makes the row taller. */
async function expectNotesFit(page: Page): Promise<void> {
  const cut = await page.locator('[data-override="feed"]').evaluate((row) => {
    const reason = row.querySelector<HTMLElement>('.ov-reason');
    if (reason === null) return null;
    const was = reason.textContent;
    const before = row.getBoundingClientRect().height;
    const line = (reason.parentElement as HTMLElement).getBoundingClientRect();
    const whole = (): boolean => {
      const r = reason.getBoundingClientRect();
      return r.height > 0 && r.top >= line.top - 0.5 && r.bottom <= line.bottom + 0.5 && r.right <= line.right + 0.5;
    };
    const bad = ['Planner starved', "Run didn't send lines fast enough", 'Held at an axis speed limit', 'Held at its highest speed', 'Waiting for board values', 'locked by the program', 'Check the machine']
      .filter((text) => { reason.textContent = text; return !whole() || Math.abs(row.getBoundingClientRect().height - before) > 0.5; });
    reason.textContent = was;
    return bad;
  });
  expect(cut, 'notes that are cut or make the row taller').toEqual([]);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`nothing moves from idle to running to paused and back (${colorScheme})`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.emulateMedia({ colorScheme });
    const worker = await connect(page, BOARD);
    await open(page, zigzag(200, [], ['M3 S11000']));
    // Idle and ended cards fit their contents. Only the running job locks the footer and dock.
    const idle = await everyLayout(page, FRAME);
    for (const [layout, all] of idle) expect(Object.values(all), `every part is shown: ${layout}`).not.toContain(null);
    expect.soft(await overPicture(page), 'over the picture at idle').toEqual([]);

    await start(page);
    await expect.poll(() => phase(worker), { timeout: 20_000 }).toBe('running');
    const running = await everyLayout(page, { ...FRAME, ...FOOT, ...ROWS });
    expectAllSame(running, idle, 'running');
    expect.soft(await overPicture(page), 'over the picture while running').toEqual([]);
    await expectKey(page);
    await expectNotesFit(page);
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
    // everyLayout ends at 1280 × 700.
    await expect(page.locator('.job-step-actions')).toBeInViewport({ratio:1});
    await expect(page.locator('.job-status-head [data-job="line"]')).toBeInViewport();
    expect.soft(await overPicture(page), 'over the picture while paused').toEqual([]);
    await expectKey(page);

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

for (const [word, expected] of [['M0','programStop'], ['T2 M6','toolChange']] as const) {
  test(`the running card and its stop buttons stay put at ${word}`, async ({ page }) => {
    const worker = await connect(page, BOARD);
    await open(page, zigzag(40, [word, 'G1 X1 F800']));
    await start(page);
    await expect.poll(() => phase(worker)).toBe('running');
    const parts = { ...FRAME, ...FOOT, card: '.job-work-panel', stop: '.job-step-actions [data-machine-control="job-stop"]' };
    const running = await boxes(page, parts);
    expect(running['card']?.[3]).toBe(474);
    await expect.poll(() => phase(worker), { timeout: 40_000 }).toBe(expected);
    expectSame(await boxes(page, parts), running, expected);
    await expect(page.locator('.job-step-actions [data-machine-control="resume"]')).toBeVisible();
    await expect(page.locator('.job-work-panel [data-machine-control="job-stop"]')).toHaveCount(1);
    const spare = await page.locator(".job-panel-scroll").evaluate(el=>{
      const bottom=Math.max(...Array.from(el.children).map(child=>child.getBoundingClientRect().bottom));
      return el.getBoundingClientRect().bottom-bottom;
    });
    expect(spare).toBeGreaterThanOrEqual(8);
  });
}

test('a tool change brings the full warning back from the jog pad',async({page})=>{
  await page.setViewportSize({width:760,height:1024});
  const worker = await connect(page,BOARD);
  await open(page,zigzag(32,['T2 M6','G1 X1 F800']));
  await start(page);
  await expect.poll(()=>phase(worker)).toBe('running');
  await page.locator('[data-job-step="check"]').click();
  await page.locator('.job-view').evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await expect.poll(()=>phase(worker),{timeout:30000}).toBe('toolChange');
  await expect(page.locator('.job-work-panel [data-safety="W37"]')).toBeInViewport({ratio:0.99});
});

test('a tall saved dock leaves the limit switch reason in view',async({page})=>{
  await page.setViewportSize({width:1280,height:700});
  const worker = await connect(page,BOARD);
  await open(page,zigzag(100));
  await page.locator('.dock-resizer').press('End');
  await start(page);
  await expect.poll(()=>phase(worker)).toBe('running');
  await limitSwitch(worker);
  await expect.poll(()=>phase(worker),{timeout:15000}).toMatch(/^(failed|stopped)$/);
  await expect(page.locator('.job-work-panel').getByText(/X max limit hit/).first()).toBeInViewport({ratio:0.99});
});
