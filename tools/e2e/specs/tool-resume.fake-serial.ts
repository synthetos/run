/**
 * Resume at a manual tool change is one press, on a button that says when the spindle turns on (H74, C35). It takes no
 * press in its first second: a file can begin with its tool change, and then Resume comes up where Start was pressed.
 * The tool's name says the way back. With TOOL_RESUME_SHOTS set, pictures are saved.
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect, open, phase, press, resumeTool, session, tickAndStart, startQuestion } from './jobFlow.ts';

const resume = (page: Page) => page.locator('.job-work-panel > .job-step-actions [data-action="tool-resume"]');
const trigger = (page: Page) => page.locator('[data-job="tool-next"] button');
const copy = (page: Page) => page.locator('#tool-way-help');

const file = (...lines: string[]): string => `${['G21 G90', ...lines, 'M5', 'M30'].join('\n')}\n`;
const CUT = ['G1 X3 F800', 'G1 X0'];

/** What went to the board, without the reads. */
function sent(worker: Worker): Promise<string[]> {
  return worker.evaluate(() => {
    interface Entry { readonly kind: string; readonly data: Uint8Array }
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: { endpoint: { transcript: { entries(): readonly Entry[] } } }[] } }).__RUN_FAKE_SERIAL__;
    return registry.ports.at(-1)!.endpoint.transcript.entries().filter((e) => e.kind === 'host-write')
      .map((e) => String.fromCharCode(...e.data)).filter((x) => !x.startsWith('{') && x !== '\x05');
  });
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['TOOL_RESUME_SHOTS'];
  if (!dir) return;
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${dir}/${name}.png` });
}

/** Presses Resume as it is drawn and up to 900 ms later, by the page itself: the moment it is drawn cannot be timed. */
const pressAsDrawn = (page: Page): Promise<number> => page.evaluate(() => new Promise<number>((done) => {
  const find = () => document.querySelector('.job-step-actions [data-action="tool-resume"]');
  let presses = 0;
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
  watch.observe(document.body, { childList: true, subtree: true });
}));

async function atToolChange(page: Page, worker: Worker, text: string): Promise<void> {
  await open(page, text);
  await tickAndStart(page);
  const { dialog, go } = startQuestion(page);
  await expect(dialog.or(page.locator('[data-job="status"]')).first()).toBeVisible();
  if (await dialog.isVisible()) await press(go);
  await expect.poll(() => phase(worker), { timeout: 20_000 }).toBe('toolChange');
}

test('a file that begins with a tool change: a second press where Start was does not resume', async ({ page }) => {
  test.setTimeout(90_000);
  const worker = await connect(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  const early = pressAsDrawn(page);
  await atToolChange(page, worker, file('T1', 'M6', 'M3 S12000', ...CUT));
  expect(await early).toBe(5);
  expect(await phase(worker)).toBe('toolChange');
  const before = await sent(worker);
  expect(before.slice(before.lastIndexOf('M5\n'))).toEqual(['M5\n', 'M9\n']);
  expect(before.some((x) => x.includes('M6'))).toBe(false);
  // The file turns the spindle on after the change, and the button says so.
  await expect(resume(page)).toHaveText('Resume, spindle on');
  await shot(page, 'file-starts-spindle');
  // A double press, a second later, goes on once.
  const box = (await resume(page).boundingBox())!;
  await page.waitForTimeout(1100);
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('done');
  expect((await sent(worker)).filter((x) => x.includes('M6'))).toHaveLength(1);
});

test('a file that moves first and turns the spindle on then: the button says so', async ({ page }) => {
  test.setTimeout(60_000);
  const worker = await connect(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await atToolChange(page, worker, file('T1 M6', 'G0 X1', 'S12000 M3', ...CUT));
  await expect(resume(page)).toHaveText('Resume, spindle on');
  await shot(page, 'file-starts-spindle-after-move');
  const from = (await sent(worker)).length;
  await resumeTool(page);
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('done');
  expect((await sent(worker)).slice(from, from + 3).map((x) => x.replace(/^N\d+ /, ''))).toEqual(['T1 M6\n', 'G0 X1\n', 'S12000 M3\n']);
});

test('the keyboard: a held Enter does not resume, a fresh one does, and the spindle starts first', async ({ page }) => {
  test.setTimeout(90_000);
  const worker = await connect(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await atToolChange(page, worker, file('M3 S12000', ...CUT, 'T2 M6', ...CUT));
  await expect(resume(page)).toHaveText('Resume, spindle on');
  await page.locator('.job-panel-heading').click();
  await page.keyboard.down('Enter');
  await resume(page).focus();
  await page.waitForTimeout(1100);
  for (let i = 0; i < 5; i += 1) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await page.waitForTimeout(300);
  expect(await phase(worker)).toBe('toolChange');
  const from = (await sent(worker)).length;
  await page.keyboard.press('Enter');
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('done');
  expect((await sent(worker)).slice(from, from + 2)).toEqual(['M3 S12000\n', expect.stringContaining('T2 M6')]);
});

test('the tool\'s name says the way back, clear of the warning', async ({ page }) => {
  test.setTimeout(90_000);
  const worker = await connect(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await atToolChange(page, worker, file('M3 S16000', ...CUT, 'T2 M6', ...CUT));
  const heading = page.locator('[data-job="tool-change"] h2');
  // The words keep the heading's own look.
  const look = (el: Element) => { const { fontSize, fontWeight, fontFamily, color } = getComputedStyle(el); return [fontSize, fontWeight, fontFamily, color]; };
  expect(await trigger(page).evaluate(look)).toEqual(await heading.evaluate(look));
  await expect(copy(page)).toBeHidden();
  await shot(page, 'card');
  await trigger(page).hover();
  await expect(copy(page)).toHaveText('Tool change at line 5. Then Run starts the spindle at 16\u2009000 rpm.');
  await page.mouse.move(0, 0);
  await page.locator('[data-tab="jog"]').click();
  await page.locator('.sec-jog [aria-label="Step size"] button', { hasText: /^1$/ }).click();
  await page.getByRole('button', { name: 'Z up', exact: true }).click();
  await expect.poll(async () => (await session(worker)).base, { timeout: 10_000 }).toBe('PROGRAM_PAUSED');
  await expect(page.locator('[data-job="tool-moved"]')).toContainText('Yes');
  for (const height of [800, 700]) {
    await page.setViewportSize({ width: 1280, height });
    await trigger(page).hover();
    await expect(copy(page)).toBeVisible();
    await expect(copy(page)).toHaveText('Tool change at line 5. Resume goes back to where the job stopped, at a safe height. Then Run starts the spindle at 16\u2009000 rpm.');
    const help = (await copy(page).boundingBox())!;
    const warning = (await page.locator('[data-job="tool-change"] [data-safety="W37"]').boundingBox())!;
    expect(help.y + help.height <= warning.y || help.y >= warning.y + warning.height).toBe(true);
    await shot(page, `way-back-${height}`);
    await page.mouse.move(0, 0);
    await expect(copy(page)).toBeHidden();
  }
  const from = (await sent(worker)).length;
  await resumeTool(page);
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('done');
  expect((await sent(worker)).slice(from, from + 6)).toEqual(['G90 G21\n', expect.stringMatching(/^G53 G0 Z/), 'G53 G0 X0 Y0\n', 'G90\n', 'M3 S16000\n', expect.stringContaining('T2 M6')]);
});
