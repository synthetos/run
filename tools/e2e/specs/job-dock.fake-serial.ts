import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { ownTools } from './ownTools.ts';
import { connect, open, phase, press, start, zigzag } from './jobFlow.ts';

const sizes = [
  [1280, 700],
  [1280, 720],
  [1280, 760],
  [1280, 800],
  [760, 1024],
  [900, 700],
] as const;

async function measure(page: Page, state: string) {
  const heights = [];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    const m = await page.evaluate(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const el = (s: string) => document.querySelector<HTMLElement>(s)!;
      const scroll = el('.job-panel-scroll');
      const h = (s: string) => el(s).getBoundingClientRect().height;
      return {
        card: h('.job-work-panel'),
        panel: h('.dock-panel'),
        overflow: scroll.scrollHeight - scroll.clientHeight,
        spare: Math.round(
          scroll.getBoundingClientRect().bottom -
            scroll.querySelector('[data-job-panel=run]')!.getBoundingClientRect().bottom,
        ),
        lines: el('.dock .preview-list')?.clientHeight,
        parts: Array.from(el('.job-work-panel').children, (n) => Math.round(n.getBoundingClientRect().height)),
        handle: !!document.querySelector('.dock-resizer'),
      };
    });
    const label = state + ' ' + width + 'x' + height;
    if (process.env['MEASURE_JOB']) console.log(label, JSON.stringify(m));
    if (process.env['M_PROOF'] && width === 1280 && height === 700) {
      await page.screenshot({ path: process.env['M_PROOF'] + '/dock-' + state + '.png' });
    }
    heights.push(m.card);
    expect.soft(m.handle, label).toBe(true);
    expect.soft(m.lines, label).toBeGreaterThanOrEqual(44);
    if (state !== 'done') {
      expect.soft(m.overflow, label).toBe(0);
      if (height === 800) expect.soft(m.card, label).toBe(474);
      expect
        .soft(m.panel, label)
        .toBeGreaterThanOrEqual(height === 700 && width === 1280 && state !== 'toolChange' ? 90 : 44);
    }
  }
  return heights;
}
test('during a job the dock can grow without losing stop controls', async ({ page }) => {
  test.setTimeout(85000);
  await ownTools(page);
  const worker = await connect(page);
  await page.locator('[data-tab=terminal]').click();
  await page.locator('#terminal-input').fill('?');
  await page.locator('#terminal-input').press('Enter');
  await expect(page.locator('.term-entry').first()).toBeVisible();
  await page.locator('[data-tab=gcode]').click();
  await open(page, zigzag(48, ['M0', 'G1 X1 F800', 'T2 M6', 'G1 X2 F800'], ['T1 M6', '(Operation: Pocket)']));
  await start(page);
  const wait = (p: string) => expect.poll(() => phase(worker), { timeout: 30000 }).toBe(p);
  await wait('running');
  await page.locator('[data-tab=gcode]').click();
  await expect(page.locator('.run-operation')).toContainText('Pocket');
  await expect(page.locator('.run-data .job-facts dt')).toHaveText(['Tool', 'Next']);
  const running = await measure(page, 'running');
  await page.locator('[data-region="machine-strip"] [data-safety="W2"]').click();
  await wait('paused');
  expect.soft(await measure(page, 'paused')).toEqual(running);
  const resume = page.locator('.job-work-panel [data-machine-control=resume]:visible');
  await resizePaused(page);
  await resume.first().click();
  await wait('programStop');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('.dock-resizer').press('End');
  if (process.env['M_PROOF']) await page.screenshot({ path: process.env['M_PROOF'] + '/max-stop.png' });
  await expect.soft(page.locator('.job-panel-scroll')).toHaveCSS('background-attachment', 'local, scroll');
  await expect.soft(page.locator('.job-work-panel [data-safety=W17]')).toBeInViewport({ ratio: 1 });
  await expect.poll(() => page.locator('.dock-panel').evaluate(el => el.clientHeight)).toBeGreaterThan(140);
  expect.soft(await page.locator('.job-panel-scroll').evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('.dock-resizer').press('End');
  await expect.soft(page.locator('.job-work-panel [data-safety=W17]')).toBeInViewport({ ratio: 1 });
  await page.locator('.dock-resizer').press('Home');
  expect.soft(await measure(page, 'programStop')).toEqual(running);
  await press(resume.first());
  await wait('toolChange');
  expect.soft(await measure(page, 'toolChange')).toEqual(running);
  const handle = page.locator('.dock-resizer');
  await expect(handle).toBeVisible();
  await handle.press('End');
  await expect.poll(() => page.locator('.dock-panel').evaluate((el) => el.clientHeight)).toBeGreaterThan(140);
  const footer = page.locator('.job-step-actions');
  await expect(footer).toBeInViewport({ ratio: 1 });
  const before = await footer.boundingBox();
  await page.locator('.job-panel-scroll').evaluate((el) => (el.scrollTop = el.scrollHeight));
  expect(await footer.boundingBox()).toEqual(before);
});
test('finished card leaves the dock available', async ({ page }) => {
  const worker = await connect(page);
  await open(page, zigzag(3));
  await start(page);
  await expect.poll(() => phase(worker), { timeout: 20000 }).toBe('done');
  await page.locator('[data-tab=gcode]').click();
  await measure(page, 'done');
});
test('Stop job leaves Check and the expanded picture open', async ({ page }) => {
  const worker = await connect(page);
  await open(page, zigzag(100));
  await start(page);
  await expect.poll(() => phase(worker)).toBe('running');
  await page.locator('[data-job-step=check]').click();
  await page.locator('.expand-preview').click();
  await page.locator('[data-region=machine-strip] [data-action=stop-job]').click();
  await expect.poll(() => phase(worker)).toBe('stopped');
  await expect(page.locator('.job-view')).toHaveAttribute('data-job-stage', 'check');
  await expect(page.locator('.job-view')).toHaveAttribute('data-preview-expanded', 'true');
});

async function resizePaused(page: Page) {
  await page.setViewportSize({ width: 1280, height: 700 });
  const handle = page.locator('.dock-resizer');
  const dock = page.locator('.dock-panel');
  for (const tab of ['notes', 'terminal']) {
    await page.locator('[data-tab=' + tab + ']').click();
    expect((await dock.boundingBox())!.height).toBeGreaterThanOrEqual(90);
  }
  if (process.env['M_PROOF']) await page.screenshot({ path: process.env['M_PROOF'] + '/terminal-paused.png' });
  expect.soft(await dock.locator('.term .cl-head').evaluate(el => el.clientHeight)).toBeLessThanOrEqual(26);
  expect.soft(await dock.locator('.term-log').evaluate(el => el.clientHeight)).toBeGreaterThanOrEqual(32);
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width / 2;
  await page.mouse.move(x, box.y + 4);
  await page.mouse.down();
  await page.mouse.move(x, box.y - 70, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => dock.evaluate((el) => el.clientHeight)).toBeGreaterThan(140);
  const scroll = page.locator('.job-panel-scroll');
  const controls = page.locator(
    '.job-step-actions button:visible,.job-resume-row button[data-machine-control=resume]',
  );
  await expect(controls).toHaveCount(3);
  const boxes = () => controls.evaluateAll((nodes) => nodes.map((el) => el.getBoundingClientRect().y));
  const before = await boxes();
  await scroll.evaluate((el) => (el.scrollTop = el.scrollHeight));
  for (const button of await controls.all()) await expect(button).toBeInViewport({ ratio: 1 });
  expect(await boxes()).toEqual(before);
  await handle.press('Home');
  await expect(page.locator('.dock')).not.toHaveAttribute('data-dock-sized', '');
  await page.locator('[data-tab=gcode]').click();
}

test('two tools keep Next clear of the phone bar and two G-code lines on a short laptop', async ({ page }) => {
  await ownTools(page);
  await connect(page);
  await page.setViewportSize({ width: 1280, height: 700 });
  await page.locator('[data-job-step="file"]').click();
  await page.locator('[data-sample="mounting-plate"]').click();
  await expect(page.locator('[data-preview="file-name"]')).toHaveText('mounting-plate.nc');
  await page.locator('[data-job-step="check"]').click();
  await expect(page.locator('.check-tool')).toHaveCount(2);
  await expect(page.locator('.check-card')).not.toContainText('Checking with this board');
  await page.locator('[data-tab=gcode]').click();
  const list = page.locator('.dock .preview-list');
  await expect(list.locator('.preview-row').first()).toBeVisible();
  if (process.env['M_PROOF']) await page.screenshot({ path: process.env['M_PROOF'] + '/check-desktop.png' });
  const visible = await list.evaluate(el => {
    const frame = el.getBoundingClientRect();
    return Array.from(el.querySelectorAll('.preview-row')).filter(row => {
      const box = row.getBoundingClientRect();
      return box.height > 0 && box.top >= frame.top && box.bottom <= frame.bottom;
    }).length;
  });
  expect.soft(visible).toBeGreaterThanOrEqual(2);
  await page.setViewportSize({ width: 390, height: 844 });
  const next = page.locator('[data-action=job-step-next]');
  await expect(next).toHaveText('Next: Run');
  if (process.env['M_PROOF']) await page.screenshot({ path: process.env['M_PROOF'] + '/check-phone.png' });
  const box = (await next.boundingBox())!;
  expect.soft(box.y + box.height).toBeLessThanOrEqual((await page.locator('[data-region=rail]').boundingBox())!.y);
});

test('ending a job while dragging leaves the everyday dock height alone', async ({ page }) => {
  const worker = await connect(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, zigzag(100));
  const handle = page.locator('.dock-resizer');
  await handle.press('Home');
  await handle.press('ArrowUp');
  const height = () => handle.evaluate(el => Number(el.getAttribute('aria-valuenow')));
  await expect.poll(height).toBe(120);
  await start(page);
  await expect.poll(() => phase(worker)).toBe('running');
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width / 2;
  await page.mouse.move(x, box.y + 4);
  await page.mouse.down();
  await page.mouse.move(x, box.y - 50);
  await expect(page.locator('.dock')).toHaveAttribute('data-dock-sized', '');
  await page.locator('[data-region=machine-strip] [data-action=stop-job]').evaluate((el: HTMLElement) => el.click());
  await expect.poll(() => phase(worker)).toBe('stopped');
  await expect.poll(height).toBe(120);
  await page.mouse.move(x, box.y - 100);
  await page.mouse.up();
  await expect.poll(height).toBe(120);
});

test('two lines of operation name leave Next visible while cutting and paused', async ({ page }) => {
  await ownTools(page);
  const worker = await connect(page);
  await page.setViewportSize({ width: 1280, height: 700 });
  await open(page, zigzag(100, ['T2 M6', 'G1 X2 F800'], ['T1 M6', '(Operation: Pocket around the outside of the mounting plate)']));
  await start(page);
  await expect(page.locator('.run-operation')).toContainText('Pocket');
  for (const state of ['running', 'paused']) {
    if (state === 'paused') await page.locator('[data-region=machine-strip] [data-safety=W2]').click();
    await expect.poll(() => phase(worker)).toBe(state);
    for (const height of [700, 800, 801, 900]) {
      await page.setViewportSize({ width: 1280, height });
      const panel = page.locator('.job-panel-scroll');
      await expect(panel.locator('.job-facts dt')).toHaveText(['Tool', 'Next']);
      const size = await panel.evaluate(async el => {
        await document.fonts.ready;
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        const op = el.querySelector('.run-operation')!;
        return {
          lines: Math.round(op.getBoundingClientRect().height / parseFloat(getComputedStyle(op).lineHeight)),
          overflow: el.scrollHeight - el.clientHeight,
          spare: el.getBoundingClientRect().bottom - el.querySelector('.run-data .job-facts')!.getBoundingClientRect().bottom,
        };
      });
      const label = state + '-' + height;
      if (process.env['WRAP_SHOTS'] && state === 'paused' && [700, 801].includes(height)) {
        await panel.screenshot({ path: process.env['WRAP_SHOTS'] + '/' + label + '.png' });
      }
      if (process.env['MEASURE_JOB']) console.log(label, size);
      expect.soft(size.lines, label).toBe(2);
      expect.soft(size.overflow, label).toBe(0);
      expect.soft(size.spare, label).toBeGreaterThanOrEqual(0);
    }
  }
});
