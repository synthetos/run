/**
 * First walk 2, findings 5, 7, 11 and 16: the tool is picked in the Check card (T0 is a file that names none), the
 * Zero card shows the button as it looks and says when zero is set on a board that was never homed, and small stock
 * keeps its numbers outside the drawing. With RUN_VIEW_SHOTS set, each state is captured at 1280 x 800.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { machineWorker, motion, request } from './machineWorker.ts';
import { ownTools } from './ownTools.ts';
import { PORT, phase, session } from './jobFlow.ts';

const square = (tool: string, size: number) => ['G21 G90 G17', ...(tool ? [tool] : []), 'S10000 M3', 'G0 Z5', 'G0 X4 Y4', 'G1 Z-1 F200', `G1 X${size} F900`, `G1 Y${size}`, 'G1 X4', 'G1 Y4', 'G0 Z5', 'M5', 'M30'].join('\n');
const step = (page: Page, id: string) => page.locator(`[data-job-step="${id}"]`);

async function shots(page: Page, name: string): Promise<void> {
  const dir = process.env['RUN_VIEW_SHOTS'];
  if (!dir) return;
  await page.mouse.move(1000, 600);
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.evaluate(t => { document.documentElement.dataset['theme'] = t; }, theme);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(450);
    await page.screenshot({ path: `${dir}/${name}-${theme}.png`, animations: 'disabled' });
  }
}

async function openFile(page: Page, name: string, text: string): Promise<void> {
  await step(page, 'file').click();
  await page.locator('[data-region="job"] [data-preview="file"]').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  await expect(page.locator('[data-preview="file-name"]')).toHaveText(name);
}

async function board(page: Page, withTools = true) {
  await page.setViewportSize({ width: 1280, height: 800 });
  if (withTools) await ownTools(page);
  const worker = await machineWorker(page);
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).reports.phase, { timeout: 10_000 }).toBe('done');
  return worker;
}

async function fits(page: Page, card: string): Promise<void> {
  const spare = await page.locator(card).evaluate(el => el.closest('.job-panel-scroll')!.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom);
  expect(spare).toBeGreaterThanOrEqual(20);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(800);
}

for (const [name, tool, question] of [['unnamed', '', 'Which tool is in the spindle?'], ['t0', 'T0 M6', 'The file does not name a tool.']] as const) {
  test(`Check asks for the tool and keeps the answer (${name})`, async ({ page }) => {
    await board(page);
    await openFile(page, name + '.nc', square(tool, 12));
    await step(page, 'check').click();
    const summary = page.locator('[data-preview="summary"]');
    const verdict = summary.locator('[data-check="verdict"]');
    await expect(verdict).toHaveText(question);
    await expect(step(page, 'check')).toContainText('Tool size not known');
    await expect(summary).not.toContainText('To spare');
    await expect(summary).not.toContainText('T0');
    await fits(page, '.check-card');
    await shots(page, `check-${name}`);
    const pick = summary.getByRole('combobox', { name: 'Tool in the spindle' });
    const desktop = page.viewportSize()!;
    await page.setViewportSize({ width: 390, height: 844 });
    if (process.env['WRAP_SHOTS'] && name === 't0') {
      await summary.screenshot({ path: process.env['WRAP_SHOTS'] + '/pick.png' });
    }
    expect.soft((await pick.boundingBox())!.height).toBeGreaterThanOrEqual(32);
    await page.setViewportSize(desktop);
    await pick.selectOption('1');
    await expect(verdict).toHaveText('Tool in the spindle');
    await expect(pick).toHaveValue('1');
    await expect(summary).toContainText('To spare');
    await fits(page, '.check-card');
    await shots(page, `check-${name}-picked`);
    await step(page, 'run').click();
    await expect(page.locator('.job-work-panel')).not.toContainText('Tool size not known');
    await expect(step(page, 'check')).toHaveAttribute('data-state', 'done');
    // The answer is still there on the way back.
    await step(page, 'check').click();
    await expect(pick).toHaveValue('1');
  });
}

test('Zero says it is set on a board that was never homed, and stays done', async ({ page }) => {
  const worker = await board(page);
  await openFile(page, 'square.nc', square('T1 M6', 12));
  await step(page, 'zero').click();
  const card = page.locator('[data-job-panel="zero"]');
  const key = card.getByRole('img', { name: 'Zero', exact: true });
  await expect(key).toBeVisible();
  const press = page.getByRole('button', { name: 'Set X, Y and Z work zero here', exact: true });
  await expect(key.locator('path')).toHaveAttribute('d', (await press.locator('path').getAttribute('d'))!);
  await shots(page, 'zero');
  await press.click();
  const line = card.locator('[data-place="machine-zero"]');
  await expect(line).toHaveText('Work zero set here. X 0.000 · Y 0.000 · Z 0.000');
  expect((await session(worker)).base).toBe('IDLE_UNHOMED');
  await fits(page, '.zero-panel');
  await shots(page, 'zero-set');
  await step(page, 'check').click();
  await expect(step(page, 'zero')).toHaveAttribute('data-state', 'done');
  expect(await motion(worker, { op: 'jog', axes: { x: 1 }, distanceMm: 5, feed: 1000 })).toMatchObject({ ok: true });
  await step(page, 'zero').click();
  await expect(line).toHaveText('Zero set on the board.');
  await step(page, 'check').click();
  await expect(step(page, 'zero')).toHaveAttribute('data-state', 'done');
});

test('Zero set in G55 does not tick the step of a file that cuts in G54', async ({ page }) => {
  const worker = await board(page);
  expect(await motion(worker, { op: 'selectCoord', system: 2 })).toMatchObject({ ok: true });
  await openFile(page, 'g54.nc', square('G54 T1 M6', 12));
  // The name is shown before the check, and the zero buttons go off for the check.
  await expect.poll(() => phase(worker)).toBe('ready');
  const card = page.locator('[data-job-panel="zero"]');
  const press = page.getByRole('button', { name: 'Set X, Y and Z work zero here', exact: true });
  await expect(press).toBeEnabled();
  await press.click();
  await expect.poll(async () => (await session(worker) as unknown as { notices: { workZeros?: object } }).notices.workZeros).toMatchObject({ 2: { x: 0, y: 0, z: 0 } });
  // In the Zero step itself the button waits until G54 is selected (select-system.fake-serial.ts).
  await step(page, 'zero').click();
  await expect(press).toBeDisabled();
  await expect(card.locator('.zero-act')).toContainText('Jog the tool to the blue point');
  await step(page, 'check').click();
  await expect(step(page, 'zero')).not.toHaveAttribute('data-state', 'done');
});

for (const [name, width, depth] of [['20x20', 20, 20], ['150x15', 150, 15]] as const) {
  test(`small stock ${name} keeps every label outside the drawing and apart`, async ({ page }) => {
    await board(page);
    await openFile(page, 'small.nc', square('T1 M6', 12));
    await step(page, 'stock').click();
    const stock = page.locator('[data-job-panel="stock"]');
    for (const [label, value] of [['Width', width], ['Depth', depth]] as const) {
      const input = stock.getByLabel(label);
      await input.fill(String(value));
      await input.press('Tab');
    }
    await step(page, 'zero').click();
    const map = page.locator('.zero-map');
    await expect(map).toBeVisible();
    for (const level of ['simple', 'advanced']) {
      await page.locator(`[data-action="ui-level-${level}"]`).click();
      const clash = await map.evaluate(svg => {
        const box = (el: Element) => el.getBoundingClientRect();
        const meet = (a: DOMRect, b: DOMRect) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
        const texts = [...svg.querySelectorAll('text')];
        const blank = box(svg.querySelector('.blank')!);
        const out: string[] = [];
        texts.forEach((t, i) => {
          // The box of a line of text has room above its letters.
          if (meet(new DOMRect(box(t).x, box(t).y + 4, box(t).width, box(t).height - 6), blank)) out.push(t.textContent + ' on the stock');
          if (box(t).left < box(svg).left - 1 || box(t).right > box(svg).right + 1 || box(t).bottom > box(svg).bottom + 1) out.push(t.textContent + ' cut off');
          for (const other of texts.slice(i + 1)) if (meet(box(t), box(other))) out.push(t.textContent + ' on ' + other.textContent);
        });
        return out;
      });
      expect(clash).toEqual([]);
      await fits(page, '.zero-panel');
      if (level === 'simple') await shots(page, `small-${name}`);
    }
  });
}

test('Check keeps the tool question and all four file notes outside the scrolling tool list', async ({page})=>{
  await board(page);
  const file = ['G21 G90 G54','G0 Z5','G1 X1 F200','G92 X3','G10 L2 P2 Z3','G53 G0 Z-5',
    'T1 M6','G1 X4 F200','T2','G1 X5','T3 M6','G1 X6','T1 M6','G1 X7','M30'];
  await openFile(page,'several-tools.nc',file.join('\n'));
  await step(page,'check').click();
  const card = page.locator('.check-card');
  await expect(card.locator('[data-file-note]')).toHaveCount(4);
  const pick = card.getByRole('combobox',{name:'Tool in the spindle'});
  await expect(pick).toBeVisible();
  for (const height of [700,800]) {
    await page.setViewportSize({width:1280,height});
    for (const level of ['simple','advanced']) {
      await page.locator('[data-action="ui-level-'+level+'"]').click();
      const toggle = card.locator('.check-note-toggle');
      await expect(card.locator('[data-check=warn]')).toHaveCount(2);
      await expect(card.locator('[data-check=warn]').first()).toBeInViewport({ratio:1});
      await expect(card.locator('[data-check=warn]').last()).toBeInViewport({ratio:1});
      await shots(page,'closed-'+height+'-'+level);
      const next = page.locator('[data-action="job-step-next"]');
      const before = await next.boundingBox();
      if (height === 700) {
        await expect(toggle).toHaveText(/machine Z-5 .*3 more/);
        await toggle.click();
        expect(await next.boundingBox()).toEqual(before);
        await shots(page,'open-'+height+'-'+level);
        const list = await card.locator('.check-note-list').boundingBox();
        expect(list!.width).toBeLessThanOrEqual(352);
      } else await expect(toggle).toBeHidden();
      await expect(card.locator('.check-tool').first()).toBeVisible();
      await expect(pick).toBeInViewport({ratio:1});
      for (const note of await card.locator('[data-file-note]').all()) await expect(note).toBeInViewport({ratio:1});
      await fits(page,'.check-card');
      if (height === 700) {
        await card.locator('.check-note-close').click();
        await toggle.click();
        await page.keyboard.press('Escape');
        await expect(toggle).toBeFocused();
        await toggle.click();
        await page.locator('.job-panel-heading h2').click();
        await expect(toggle).toHaveAttribute('aria-expanded','false');
      }
      await expect(page.locator('.preview-list')).toBeVisible();
      expect(await page.evaluate(()=>document.documentElement.scrollHeight)).toBeLessThanOrEqual(height);
      const toolbar = page.locator('.viewer-tools');
      expect(await toolbar.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
      const overflow = await card.evaluate(el=>{
        const panel = el.closest('.job-panel-scroll')!;
        return Math.max(el.scrollHeight-el.clientHeight,panel.scrollHeight-panel.clientHeight);
      });
      expect(overflow).toBeLessThanOrEqual(1);
    }
  }
  await page.setViewportSize({width:1280,height:700});
  for (const level of ['advanced','simple']) {
    await page.locator('[data-action="ui-level-'+level+'"]').click();
    await expect(card.locator('.check-measures')).toBeHidden();
    await card.getByRole('button',{name:level === 'advanced' ? /^Details$/ : /^More/}).click();
    await expect(card.locator('.check-stat').filter({hasText:'Cut area'})).toBeVisible();
    await expect(card.locator('.job-facts').getByText('Time',{exact:true})).toBeVisible();
    await card.getByRole('button',{name:'Summary',exact:true}).click();
    if (level === 'simple') await card.getByRole('button',{name:'Fewer'}).click();
  }
  await card.locator('.check-note-toggle').click();
  await card.locator('[data-file-note="zero"]').click();
  await expect(card.locator('.check-note-list')).toBeHidden();
  await expect(page.locator('.preview-list')).toBeVisible();
});

test('two tools leave one file note in view',async({page})=>{
  await board(page);
  await openFile(page,'two-tools.nc',['G21 G90 G54','T1 M6','S12000 M3','G0 Z5','G92 X2','G1 X4 F200','T2 M6','S10000 M3','G1 X6 F200','M5','M30'].join('\n'));
  await step(page,'check').click();
  await expect(page.locator('.check-tool')).toHaveCount(2);
  await expect(page.locator('[data-file-note]')).toHaveCount(1);
  await expect(page.locator('[data-file-note]')).toBeInViewport({ratio:1});
  await shots(page,'two-tools');
  await fits(page,'.check-card');
});

test('Check keeps Next above the phone navigation with two tools',async({page})=>{
  await board(page);
  await page.setViewportSize({width:390,height:844});
  await openFile(page,'two-tools.nc',['G21 G90 G54','T1 M6','S12000 M3','G0 Z5','G1 X4 F200','T2 M6','S10000 M3','G1 X6 F200','M5','M30'].join('\n'));
  await step(page,'check').click();
  await page.locator('[data-action="ui-level-advanced"]').click();
  await expect(page.locator('.check-tool')).toHaveCount(2);
  await shots(page,'next-390');
  await expect(page.locator('[data-action="job-step-next"]')).toBeInViewport({ratio:1});
});

test('Check opens My tools directly for a missing T8', async ({ page }) => {
  await board(page, false);
  await openFile(page, 'eight.nc', square('T8 M6', 12));
  await step(page, 'check').click();
  const verdict = page.locator('[data-check="verdict"]');
  await expect(verdict).toContainText('T8 is not in the Library');
  await verdict.getByRole('button', { name: 'Library' }).click();
  await expect(page.locator('[data-tool-field="number"]')).toHaveValue('8');
  await page.locator('[data-action="cancel-tool"]').click();
  await expect(page.getByRole('tab', { name: 'My tools' })).toHaveAttribute('aria-selected', 'true');
  const empty = page.getByText('No tools yet. Choose Add a tool.', { exact: true });
  await expect(empty).toBeVisible();
  const inset = await empty.evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect().left - el.closest('.list-panel')!.getBoundingClientRect().left;
  });
  expect(inset).toBeGreaterThanOrEqual(12);
  await shots(page, 'check-my-tools');

  // A direct link also overrides a previous visit to Machines.
  await page.getByRole('tab', { name: 'Machines', exact: true }).click();
  await page.locator('[data-region="rail"] [data-view="job"]').click();
  await verdict.getByRole('button', { name: 'Library' }).click();
  await expect(page.locator('[data-tool-field="number"]')).toHaveValue('8');
  await page.locator('[data-action="cancel-tool"]').click();
  await expect(page.getByRole('tab', { name: 'My tools' })).toHaveAttribute('aria-selected', 'true');
  await expect(empty).toBeVisible();
});
