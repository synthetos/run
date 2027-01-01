/**
 * The Job view's layout (first-time walk 2026-11-08: B3, B4, C18, P4), in the built app (fake-serial TEST build).
 *
 * - 1280 × 720 and 1440 × 900, Simple and Advanced: the page never scrolls, the job card is never under the strip, the 3D view
 *   keeps at least 270 px, and the row with the colour key sits under the drawing, inside its width;
 * - nothing is written over the drawing: no chip, pill, readout or key;
 * - Expand gives the drawing the Job area and Shrink puts it back;
 * - 390 × 844: the parts of the Job view stack in one scrolling column and none overlaps another; all five steps
 *   are wholly in view; the key sits under the drawing, not on it.
 */
import { withBounds } from './layoutEvidence.ts';
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { machineWorker, request } from './machineWorker.ts';
import { connect, open, PORT, session, zigzag } from './jobFlow.ts';

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

async function rect(page: Page, selector: string): Promise<Rect | null> {
  return (await rects(page, [selector]))[0] ?? null;
}

/** Every selector's box from one frame, so a reflow between two reads can never pair boxes from different layouts. */
async function rects(page: Page, selectors: readonly string[]): Promise<(Rect | null)[]> {
  return page.evaluate((list) => list.map((s) => {
    const el = document.querySelector(s);
    if (el === null) return null;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return null;
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  }), selectors);
}

/**
 * Waits until the picture and its row have settled: the stock carve is done (its colours join the key when it
 * finishes), and the pieces keep the same boxes over two frames.
 */
async function overlaySettled(page: Page): Promise<void> {
  if (await page.locator('.timeline [data-scene="carve"]').count() > 0) {
    await expect(page.locator('.timeline [data-scene="carve"]')).toHaveAttribute('data-carve-done', 'true', { timeout: 30_000 });
  }
  await page.waitForFunction(() => {
    const w = window as unknown as { __overlayBoxes?: string; __overlaySame?: number };
    const boxes = ['.timeline', '.scene-key-line', '.viewer-tools', '[data-preview="drawing"]']
      .map((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r === undefined ? '-' : [r.left, r.top, r.width, r.height].map((n) => n.toFixed(1)).join(','); })
      .join('|');
    w.__overlaySame = boxes === w.__overlayBoxes ? (w.__overlaySame ?? 0) + 1 : 0;
    w.__overlayBoxes = boxes;
    return w.__overlaySame >= 2;
  }, undefined, { polling: 'raf', timeout: 15_000 });
}

function overlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
}

test('overlay tolerance allows half a pixel but detects larger intersections', () => {
  const a = { x: 100, y: 100, w: 80, h: 60 };
  for (const [x, y, expected] of [[179.5, 110, false], [179, 110, true], [110, 159.5, false], [110, 159, true]] as const) {
    expect(overlap(a, { ...a, x, y })).toBe(expected);
  }
});

async function openSample(page: Page, width: number, height: number): Promise<Worker> {
  await page.setViewportSize({ width, height });
  const worker = await machineWorker(page);
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).base, { timeout: 10_000 }).toBe('IDLE_UNHOMED');
  await page.locator('[data-job-step="file"]').click();
  await page.locator('[data-sample="mounting-plate"], [data-sample]').first().click();
  await expect(page.locator('[data-preview="drawing"]')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.viewer-tools [data-preview="viewer-menu"]')).toBeVisible({ timeout: 10_000 });
  return worker;
}

for (const [level, width, height] of [['simple', 1280, 720], ['advanced', 1280, 720], ['simple', 1440, 900], ['advanced', 1440, 900]] as const) {
  test(`${String(width)} × ${String(height)} (${level}): no page scroll, the 3D view keeps its height, the key is in the row under it`, async ({ page }) => {
    await openSample(page, width, height);
    await page.locator(`[data-action="ui-level-${level}"]`).click();
    await overlaySettled(page);
    const doc = await page.evaluate(() => ({ scroll: document.scrollingElement?.scrollHeight ?? 0, inner: innerHeight, top: document.scrollingElement?.scrollTop ?? 0 }));
    expect(doc.scroll, 'the page does not scroll ' + JSON.stringify({ doc })).toBeLessThanOrEqual(doc.inner);
    const [strip, bar, canvas] = await rects(page, ['[data-region="machine-strip"]', '.job-view .job-step-bar', '[data-preview="drawing"]']);
    expect(bar?.y ?? 0, 'the step bar starts below the strip ' + JSON.stringify({ bar, strip })).toBeGreaterThanOrEqual((strip?.y ?? 0) + (strip?.h ?? 0) - 0.5);
    expect(canvas?.h ?? 0, 'the 3D view keeps a usable height').toBeGreaterThanOrEqual(270);
    await expectKeyInRow(page);
  });
}

/** The row is under the drawing and the colour key is whole in it. */
async function expectKeyInRow(page: Page): Promise<void> {
  const [canvas, key, row] = await rects(page, ['[data-preview="drawing"]', '.scene-key-line', '.job-view .timeline']) as [Rect, Rect, Rect];
  expect([canvas, key, row], 'the drawing, the key and the row are shown').not.toContain(null);
  expect(row.y, 'the row is under the drawing ' + JSON.stringify({ row, canvas })).toBeGreaterThanOrEqual(canvas.y + canvas.h - 1.5);
  const inside = key.x >= row.x && key.x + key.w <= row.x + row.w && key.y >= row.y && key.y + key.h <= row.y + row.h;
  expect(inside, 'the key is whole in its row ' + JSON.stringify({ key, row })).toBe(true);
}

test('the picture carries no chip or pill; its notes are counted on the Notes tab; the job comes back after a reload', async ({ page }) => {
  await openSample(page, 1280, 720);
  const count = page.locator('.job-view').getByRole('tab', { name: /^Notes \(\d+\)$/ });
  await expect(count).toBeVisible();
  await expect(page.locator('.viewer').locator('[data-action="open-notes"], [data-preview="position-chip"], [data-preview="marker-readout"]')).toHaveCount(0);
  await overlaySettled(page);
  // From the reload on, note whether a sample button is drawn once the page is ready: the job's file comes back
  // with the page, and until it has, the prompt says the file is opening rather than offering the samples for a
  // moment. (The prerendered page shows the samples until the stores load, before the page is ready.)
  await page.addInitScript(() => {
    const root = document.documentElement;
    const frame = (): void => {
      if (root.dataset['ready'] === 'true' && document.querySelector('[data-sample]') !== null) root.dataset['sampleSeen'] = 'true';
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('[data-preview="drawing"]')).toBeVisible({ timeout: 15_000 });
  await expect(count).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-preview="reopening"]')).toHaveCount(0);
  await expect(page.locator('[data-sample]')).toHaveCount(0);
  expect(await page.locator('html').getAttribute('data-sample-seen'), 'no sample button flashes while the job reopens').toBeNull();
  await overlaySettled(page);
  await expect(page.locator('.scene-key-line')).toHaveCount(1);
});

test('Expand gives the 3D view the Job area; Shrink puts the panels back', async ({ page }) => {
  await openSample(page, 1280, 720);
  await overlaySettled(page);
  const before = (await rect(page, '[data-preview="drawing"]')) as Rect;
  const [work, dock] = await rects(page, ['.job-work-panel', '.dock']) as [Rect, Rect];
  expect(dock.x).toBeCloseTo(work.x, 0);
  expect(dock.y).toBeGreaterThan(work.y + work.h);
  expect(before.x).toBeGreaterThan(work.x + work.w);
  await page.locator('[data-action="preview-expand"]').click();
  await expect(page.locator('.job-work-panel')).toBeHidden();
  await expect(page.locator('.job-view .job-step-bar')).toBeHidden();
  await expect.poll(async () => (await rect(page, '[data-preview="drawing"]'))?.h ?? 0).toBeGreaterThan(before.h);
  await expect(page.locator('[data-region="machine-strip"] [data-action="stop-job"]')).toBeVisible();
  // Expanded, the drawing stays below the strip and its stop controls.
  const [drawing, strip] = await rects(page, ['[data-preview="drawing"]', '[data-region="machine-strip"]']);
  expect((drawing as Rect).w).toBeGreaterThan(before.w + 300);
  expect(overlap(drawing as Rect, strip as Rect), JSON.stringify({ drawing, strip })).toBe(false);
  await page.locator('[data-action="preview-expand"]').click();
  await expect(page.locator('.job-work-panel')).toBeVisible();
  await expect.poll(async () => (await rect(page, '[data-preview="drawing"]'))?.h ?? 0).toBeLessThan(before.h + 5).catch(withBounds(page.locator('[data-preview="drawing"]')));
});

for (const level of ['simple', 'advanced'] as const) {
  test(`390 × 844 (${level}): the Job view stacks with no overlap, every step in view, the key under the drawing`, async ({ page }) => {
    await openSample(page, 390, 844);
    await page.locator(`[data-action="ui-level-${level}"]`).click();
    await overlaySettled(page);
    const parts = ['.job-view .job-step-bar', '.job-view .job-work-panel', '.job-view .canvas-column', '.job-view > .run-inspector'];
    const boxes = await rects(page, parts);
    expect(boxes[1]!.y).toBeLessThan(boxes[2]!.y);
    for (let i = 0; i < parts.length; i++) {
      expect(boxes[i], `${parts[i] as string} is shown`).not.toBeNull();
      for (let j = i + 1; j < parts.length; j++) expect(overlap(boxes[i] as Rect, boxes[j] as Rect), `${parts[i] as string} and ${parts[j] as string} do not overlap ${JSON.stringify({ first: boxes[i], second: boxes[j] })}`).toBe(false);
    }
    const bar = (await rect(page, '.job-view .job-step-bar')) as Rect;
    const steps = await page.locator('.job-view .job-step-bar button').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.left, w: r.width }; }));
    expect(steps).toHaveLength(5);
    for (const s of steps) {
      expect(s.x, JSON.stringify({ s, bar })).toBeGreaterThanOrEqual(bar.x - 0.5);
      expect(s.x + s.w, JSON.stringify({ s, bar })).toBeLessThanOrEqual(bar.x + bar.w + 0.5);
    }
    const under = ['.scene-key-line'];
    const [drawing, ...below] = await rects(page, ['[data-preview="drawing"]', ...under]);
    under.forEach((s, i) => {
      const r = below[i] ?? null;
      if (r !== null) expect(overlap(r, drawing as Rect), `${s} is under the drawing, not on it ${JSON.stringify({ r, drawing })}`).toBe(false);
    });
  });
}

for (const theme of ['light', 'dark'] as const) {
  test('guided steps fit the File panel at 1280 × 800 in both levels, ' + theme, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme: theme });
    const worker = await machineWorker(page);
    expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
    await expect.poll(async () => (await session(worker)).base).toBe('IDLE_UNHOMED');
    const bar = page.getByRole('navigation', { name: 'Job steps' });
    const progress = () => bar.evaluate(el => el.querySelector('.job-step-progress')!.getBoundingClientRect().width / el.clientWidth);
    for (const level of ['simple', 'advanced']) {
      await page.locator(`[data-action="ui-level-${level}"]`).click();
      await bar.locator('[data-job-step="file"]').click();
      await page.evaluate(() => document.fonts.ready);
      const fit = await page.locator('.job-panel-scroll').evaluate(panel => {
        const bottom = Math.max(...Array.from(panel.children, child => child.getBoundingClientRect().bottom));
        return { spare: panel.getBoundingClientRect().bottom - bottom, height: document.documentElement.scrollHeight,
          width: document.documentElement.scrollWidth };
      });
      const shell = page.locator('.job-work-panel');
      await expect(shell).toHaveCSS('width', '352px');
      await expect(shell.locator('.job-panel-heading h2')).toHaveText('File');
      await expect(shell.locator('.job-panel-heading .help-trigger')).toBeVisible();
      await expect(shell.locator('.job-panel-heading .job-advanced')).toHaveCount(level === 'advanced' ? 1 : 0);
      await expect(shell.locator('.job-step-actions')).toHaveCSS('height', '62px');
      expect(fit.height).toBeLessThanOrEqual(800);
      expect(fit.width).toBeLessThanOrEqual(1280);
      expect(fit.spare, level).toBeGreaterThanOrEqual(20);
      await expect(bar).toHaveCSS('height', '56px');
      await expect(bar.locator('button')).toHaveCount(5);
      await expect(bar.locator('[aria-current="step"] small')).toBeVisible();
      await expect(bar.locator('[aria-current="step"] .step-number')).toHaveCSS('width', '28px');
      const selected = bar.locator('[aria-current="step"]');
      await page.mouse.move(0, 0);
      const background = () => selected.evaluate(async el => {
        await Promise.all(el.getAnimations().map(animation => animation.finished));
        return getComputedStyle(el).backgroundColor;
      });
      const wash = await background();
      await selected.hover();
      expect.soft(await background()).toBe(wash);
      expect(await progress()).toBeCloseTo(0.1);
      await expect(bar.locator('[aria-current="step"]')).toHaveAttribute('data-job-step', 'file');
      await expect(shell.locator('[data-action="job-step-next"]')).toBeDisabled();
      await shell.locator('.job-panel-scroll').press('Enter');
      await expect(bar.locator('[aria-current="step"]')).toHaveAttribute('data-job-step', 'file');
      await bar.locator('[data-job-step="stock"]').click();
      await shell.locator('input:visible').first().press('Enter');
      await expect(bar.locator('[aria-current="step"]')).toHaveAttribute('data-job-step', 'stock');
      await expect(bar.locator('[aria-current="step"] small')).toBeVisible();
      expect(await progress()).toBeCloseTo(0.1);
    }
    await bar.locator('[data-job-step="file"]').click();
    await page.locator('[data-sample]').first().click();
    await expect(page.locator('[data-preview="drawing"]')).toBeVisible();
    await checkFilePanel(page);
    await bar.locator('[data-job-step="check"]').click();
    await expect(bar.locator('[data-job-step="stock"]')).toHaveAccessibleName(/Stock.*done/);
    await expect(bar.locator('[data-job-step="stock"] svg')).toBeVisible();
    await expect(bar.locator('[aria-current="step"]')).toHaveAttribute('data-job-step', 'check');
    await expect(page.locator('[data-preview="summary"]')).toBeVisible();
    await page.locator('[data-action="ui-level-simple"]').click();
    const more = page.locator('[data-job-panel="check"] .job-more > button');
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    expect.soft(await more.innerText()).toBe('More · operations, details');
    const row = await page.locator('[data-job-panel="check"] .job-more').boundingBox();
    const panel = await page.locator('.job-work-panel').boundingBox();
    if (!row || !panel) throw new Error('Missing More row or Job panel');
    expect.soft(row.x).toBeGreaterThanOrEqual(panel.x);
    expect.soft(row.y).toBeGreaterThanOrEqual(panel.y);
    expect.soft(row.x + row.width).toBeLessThanOrEqual(panel.x + panel.width);
    expect.soft(row.y + row.height).toBeLessThanOrEqual(panel.y + panel.height);
    await more.click();
    await bar.locator('[data-job-step="stock"]').click();
    await bar.locator('[data-job-step="check"]').click();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    expect(await progress()).toBeCloseTo(0.7);
    await bar.locator('[data-job-step="run"]').click();
    await expect(page.locator('.ready-buttons .start-job')).toBeVisible();
    expect(await page.locator('.ready-buttons .start-job').boundingBox()).toMatchObject({ width: 164, height: 40 });
  });
}

async function checkFilePanel(page: Page) {
  const bar = page.getByRole('navigation', { name: 'Job steps' });
  const card = page.locator('[data-job-panel="file"]');
  await expect(card).toContainText('Run sample · 3 operations · 2 tools');
  await expect(card).toContainText('200 × 140 × 6.35 mm');
  await expect(card).toContainText('Front-left, top');
  for (const level of ['simple', 'advanced']) {
    await page.locator(`[data-action="ui-level-${level}"]`).click();
    const fit = await card.evaluate(el => {
      const panel = el.closest('.job-panel-scroll')!;
      return { spare: panel.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom,
        overflow: panel.scrollHeight - panel.clientHeight, height: document.documentElement.scrollHeight,
        width: document.documentElement.scrollWidth };
    });
    expect(fit, level).toMatchObject({ overflow: 0, height: 800, width: 1280 });
    expect(fit.spare, level).toBeGreaterThanOrEqual(20);
  }
  await expect(page.locator('[data-action="job-step-next"]')).toBeEnabled();
  await page.locator('.job-panel-scroll').press('Enter');
  await expect(bar.locator('[aria-current="step"]')).toHaveAttribute('data-job-step', 'stock');
}

test('at 1280 × 700 the heading gives space to the Job card and its footer',async ({page})=>{
  await openSample(page,1280,700);
  const heading = page.locator('.job-work-panel .job-panel-heading');
  await expect(heading).toBeVisible();
  expect((await heading.boundingBox())!.height).toBeLessThanOrEqual(36);
  await expect(page.locator('.job-work-panel .job-step-actions')).toBeInViewport({ratio:1});
});

test('Stock fits a short desktop without scrolling in either level', async ({ page }) => {
  await connect(page);
  await open(page, zigzag(100));
  await page.setViewportSize({ width: 1280, height: 700 });
  await page.locator('[data-job-step="stock"]').click();
  for (const level of ['simple', 'advanced']) {
    await page.locator(`[data-action="ui-level-${level}"]`).click();
    await expect(page.locator('.stock-panel')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const fit = await page.locator('.job-panel-scroll').evaluate(panel => ({
      overflow: panel.scrollHeight - panel.clientHeight,
      spare: panel.getBoundingClientRect().bottom - panel.querySelector('.stock-panel')!.getBoundingClientRect().bottom,
    }));
    expect(fit.overflow, level).toBeLessThanOrEqual(1);
    expect(fit.spare, level).toBeGreaterThanOrEqual(20);
  }
});
