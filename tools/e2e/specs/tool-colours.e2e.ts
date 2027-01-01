/**
 * Colour by tool in the 3D view (owner, 2026-11-09): the key's legend lists the tools the file uses, in the order
 * it uses them, each with its colour slot; a tool not in the tool table is listed with the neutral colour and says
 * so. Clicking an entry makes that tool's lines stand out, and clicking it again shows them all. The colours
 * themselves are drawn in WebGL, so this checks the legend and its slots, not pixels.
 */
import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';
import { ownTools } from './ownTools.ts';

test.beforeEach(({ page }) => ownTools(page));

const FILE = ['G21 G90', 'T4 M6', 'G0 Z5', 'G0 X20 Y20', 'G1 Z-1 F300', 'G1 X40', 'G0 Z5', 'T1 M6', 'G0 X20 Y40', 'G1 Z-1 F300', 'G1 X40', 'G0 Z5', 'T9 M6', 'G0 X20 Y60', 'G1 Z-1 F300', 'G1 X40', 'G0 Z5', 'T4 M6', 'G0 X20 Y80', 'G1 Z-1 F300', 'G1 X40', 'G0 Z5', 'M30'].join('\n');

test('the key lists the tools by colour in the order the file uses them; an unknown tool is neutral', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  const sheet = page.locator('[data-region="preview"]');
  await sheet.locator('[data-preview="file"]').setInputFiles({ name: 'three-tools.nc', mimeType: 'text/plain', buffer: Buffer.from(FILE) });
  const legend = sheet.locator('[data-scene="tool-legend"]');
  const entries = legend.locator('.tool-legend-entry');
  // The row has room for the T numbers; the names are on hover and for screen readers.
  await expect(entries).toHaveText(['T4', 'T1', 'T9']);
  expect(await entries.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).toEqual(['T4 · 90° V-bit', 'T1 · 3.175 mm 2-flute up-cut', 'T9 · not in your tool table']);
  // T4 comes back at the end with its own colour: it is listed once.
  expect(await entries.evaluateAll((els) => els.map((e) => e.getAttribute('data-tool-slot')))).toEqual(['1', '2', '0']);
  await expect(entries.nth(2)).toHaveClass(/unknown/);
  await entries.nth(1).click();
  await expect(entries.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await entries.nth(1).click();
  await expect(entries.nth(1)).toHaveAttribute('aria-pressed', 'false');
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the row under the picture holds its keys whole at 1280 (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto('/');
    await ready(page);
    const sheet = page.locator('[data-region="preview"]');
    const load = (name: string, text: string) => sheet.locator('[data-preview="file"]').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
    const row = sheet.locator('.timeline');
    const check = async (state: string, slider: number): Promise<void> => {
      for (const height of [800, 700]) {
        await page.setViewportSize({ width: 1280, height });
        const at = await row.evaluate((el) => {
          const box = el.getBoundingClientRect();
          const parts = [...el.querySelectorAll('button, .tool-legend-entry, output, .play-notice')].filter((e) => e.getClientRects().length > 0);
          const cut = parts.filter((e) => { const r = e.getBoundingClientRect(); return r.left < box.left || r.right > box.right || r.top < box.top - 0.5 || r.bottom > box.bottom + 0.5 || e.scrollWidth > e.clientWidth + 1; });
          const track = el.querySelector('.track-wrap')?.getBoundingClientRect();
          return { height: box.height, cut: cut.map((e) => e.textContent), track: track?.width ?? 0, right: Math.round(box.right - Math.max(...parts.map((e) => e.getBoundingClientRect().right))) };
        });
        expect(at, `${state} at ${String(height)} ${JSON.stringify(at)}`).toMatchObject({ height: 32, cut: [] });
        expect(at.track, `${state} at ${String(height)}: the slider`).toBeGreaterThanOrEqual(slider);
      }
      if (process.env['RUN_SCREENSHOTS_DIR']) await row.screenshot({ path: `${process.env['RUN_SCREENSHOTS_DIR']}/row-${colorScheme}-${state}.png`, animations: 'disabled' });
    };
    await load('three-tools.nc', FILE);
    await expect(sheet.locator('[data-scene="tool-legend"]')).toBeVisible();
    await expect(sheet.locator('[data-scene="carve"]')).toHaveAttribute('data-carve-done', 'true');
    await check('three-tools', 160);
    await sheet.locator('[data-action="play-toggle"]').click();
    await expect(sheet.locator('[data-preview="play-notice"]')).toBeVisible();
    await check('play', 130);
    await sheet.locator('[data-action="play-stop"]').click();
    const many = ['G21 G90', ...Array.from({ length: 8 }, (_, i) => `T${String(i + 11)} M6\nG0 X20 Y${String(i * 5 + 5)}\nG1 Z-1 F300\nG1 X40\nG0 Z5`), 'M30'].join('\n');
    await load('many-tools.nc', many);
    await expect(sheet.locator('[data-tool-more]')).toHaveText('+3');
    await check('many-tools', 160);
  });
}

test('a file with one tool has no legend: its lines are that tool colour', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  const sheet = page.locator('[data-region="preview"]');
  await sheet.locator('[data-preview="file"]').setInputFiles({ name: 'one-tool.nc', mimeType: 'text/plain', buffer: Buffer.from(['G21 G90', 'T1 M6', 'G0 X10 Y10', 'G1 Z-1 F300', 'G1 X20', 'M30'].join('\n')) });
  await expect(sheet.locator('[data-scene="tool"]')).toHaveAttribute('data-active-tool', 'T1');
  await expect(sheet.locator('[data-scene="tool-legend"]')).toHaveCount(0);
});
