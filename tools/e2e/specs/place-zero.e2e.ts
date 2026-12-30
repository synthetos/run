/**
 * Place job and the file's own zero (owner, 2026-11-09, OD-28: CAM owns the toolpath and the file's zero; run
 * owns where that zero goes on the stock). A centre-zero file (like the docklight housing) is pre-selected at the
 * centre with a note; picking a corner instead hangs the toolpath off the stock and offers "Use centre", which
 * never happens by itself; the zero depth moves the planned zero down; a corner file on the same job is
 * pre-selected at its corner; an unclear file says so and keeps the pick. "Use the machine's work zero" is not
 * offered without a board.
 */
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';

const rect = ({ x0, x1, y0, y1 }: { x0: number; x1: number; y0: number; y1: number }, header: readonly string[] = []): string =>
  [...header, 'G21 G90', 'T1 M6', 'G0 Z5', `G0 X${x0} Y${y0}`, 'G1 Z-2 F300', `G1 X${x1}`, `G1 Y${y1}`, `G1 X${x0}`, `G1 Y${y0}`, 'G0 Z5', 'M30'].join('\n');
export const CENTRE_FILE = rect({ x0: -70, x1: 70, y0: -40, y1: 40 }, ['(housing_top)', '(T1 D=3.175 FLAT)']);
export const CORNER_FILE = rect({ x0: 0, x1: 100, y0: 0, y1: 60 });
const UNCLEAR_FILE = rect({ x0: 30, x1: 150, y0: 20, y1: 80 });

test('fixture rectangles close at the requested file zero offsets', () => {
  for (const [file, start, farX, farY] of [[CENTRE_FILE, 'G0 X-70 Y-40', 'G1 X70', 'G1 Y40'], [CORNER_FILE, 'G0 X0 Y0', 'G1 X100', 'G1 Y60'], [UNCLEAR_FILE, 'G0 X30 Y20', 'G1 X150', 'G1 Y80']] as const) {
    expect(file.split('\n').slice(-8, -4)).toEqual([start, 'G1 Z-2 F300', farX, farY]);
  }
});

async function openFile(page: Page, name: string, text: string): Promise<void> {
  await page.locator('[data-region="preview"] [data-preview="file"]').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  await expect(page.locator('[data-preview="file-name"]')).toHaveText(name);
}

const point = (place: Locator, name: string): Locator => place.getByRole('radio', { name, exact: true });
const zOf = (t: string): number => Number(/Z (-?[\d.]+)/.exec(t)?.[1]);

test('a centre-zero file is placed at the centre, a wrong corner offers "Use centre", and the depth moves zero down', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await openFile(page, 'housing_top.nc', CENTRE_FILE);
  await page.locator('[data-job-step="place"]').click();
  const place = page.locator('[data-job-panel="place"]');
  await expect(place).toContainText('Your CAM program chose where zero is. Pick the same point on your stock.');
  await expect(place.locator('[data-place="file-zero"]')).toHaveText('Zero in this file looks like the centre of the part, at the stock top (X −70…+70, Y −40…+40).');
  await expect(point(place, 'center')).toHaveAttribute('aria-checked', 'true');
  await expect(place.locator('[data-place="mismatch"]')).toHaveCount(0);
  // No board: the machine's work zero is not offered.
  await expect(place.locator('[data-place="zero-source"]')).toHaveCount(0);
  // The user picks the front-left corner: the toolpath hangs off, and run offers the file's zero without taking it.
  await point(place, 'front left').click();
  const mismatch = place.locator('[data-place="mismatch"]');
  await expect(mismatch).toContainText('The toolpath hangs off the stock. Zero in this file looks like the centre.');
  await expect(point(place, 'front left')).toHaveAttribute('aria-checked', 'true');
  await page.reload();
  await ready(page);
  await page.locator('[data-job-step="place"]').click();
  await expect(point(place, 'front left')).toHaveAttribute('aria-checked', 'true');
  await mismatch.getByRole('button', { name: 'Use centre' }).click();
  await expect(point(place, 'center')).toHaveAttribute('aria-checked', 'true');
  await expect(mismatch).toHaveCount(0);
  // The zero depth: CAM set to the model top inside a thicker blank.
  await page.locator('[data-action="ui-level-advanced"]').click();
  const planned = place.locator('[data-job="planned-zero"]');
  const before = zOf(await planned.innerText());
  const depth = place.locator('[data-place="z-offset"]');
  await expect(depth).toContainText('Zero is');
  await expect(depth).toContainText('below the stock top');
  await depth.getByRole('spinbutton').fill('2');
  await depth.getByRole('spinbutton').press('Tab');
  await expect.poll(async () => zOf(await planned.innerText())).toBeCloseTo(before - 2, 2);
  await page.reload();
  await ready(page);
  await page.locator('[data-job-step="place"]').click();
  await expect(place.locator('[data-place="z-offset"]').getByRole('spinbutton')).toHaveValue('2');
  await place.getByRole('button', { name: 'Stock bottom' }).click();
  await expect(place.locator('[data-place="z-offset"]')).toContainText('above the stock bottom');
});

test('a corner file on the same job is placed at its corner; an unclear file says so and keeps the pick', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await openFile(page, 'housing_top.nc', CENTRE_FILE);
  await page.locator('[data-job-step="place"]').click();
  const place = page.locator('[data-job-panel="place"]');
  await expect(point(place, 'center')).toHaveAttribute('aria-checked', 'true');
  await openFile(page, 'plate.nc', CORNER_FILE);
  await expect(place.locator('[data-place="file-zero"]')).toHaveText('Zero in this file looks like the front-left corner of the part, at the stock top (X 0…+100, Y 0…+60).');
  await expect(point(place, 'front left')).toHaveAttribute('aria-checked', 'true');
  // The user's own pick for this file is kept: an unclear file leaves it, and so does opening this file again.
  await point(place, 'back right').click();
  await expect(place.locator('[data-place="mismatch"]')).toContainText('Use front-left corner');
  await openFile(page, 'odd.nc', UNCLEAR_FILE);
  const note = place.locator('[data-place="file-zero"]');
  await expect(note).toHaveAttribute('data-confidence', 'unclear');
  await expect(note).toHaveText('Zero in this file is not clear (X +30…+150, Y +20…+80). It is not at a corner or the centre. Keep your pick.');
  await expect(point(place, 'back right')).toHaveAttribute('aria-checked', 'true');
  await openFile(page, 'plate.nc', CORNER_FILE);
  await expect(note).toHaveAttribute('data-confidence', 'clear');
  await expect(point(place, 'back right')).toHaveAttribute('aria-checked', 'true');
});

test('a corner change updates the same stock warning in Place, Stock and Check without a board', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await openFile(page, 'square.nc', rect({ x0: 0, x1: 40, y0: 0, y1: 40 }));
  const place = page.locator('[data-job-panel="place"]');
  const step = (id: string) => page.locator('[data-job-step="' + id + '"]').click();
  await step('place');
  await point(place, 'back right').click();
  await expect(place.locator('[data-place="margins"]')).toContainText('Right −41.6 mm');
  const warning = 'The cut goes 41.6 mm past the right edge. The cut goes 41.6 mm past the back edge.';
  await expect(place).toContainText(warning);
  await step('check');
  await expect(page.locator('[data-preview="summary"]')).toContainText(warning);
  await expect(page.locator('[data-preview="summary"]')).not.toContainText('No blocking findings');
  await step('stock');
  await expect(page.locator('[data-job-panel="stock"]')).toContainText(warning);
  await step('place');
  await point(place, 'center').click();
  await step('check');
  await expect(page.locator('[data-preview="summary"]')).not.toContainText(warning);
});
