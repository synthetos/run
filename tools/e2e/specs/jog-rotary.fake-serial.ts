/**
 * The A row of the jog pad (owner, 2027-01-01): A− and A+ turn A by its own step, and the row is off while the board
 * counts A as a length. No button moves while A turns, and the machine panel does not scroll at 1280 x 800. With
 * RUN_SCREENSHOTS_DIR set, the pad at 1280 and 390 px.
 */
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect } from './jobFlow.ts';
import { selectRotaryProfile } from './rotaryProfile.ts';

const SHOTS = process.env.RUN_SCREENSHOTS_DIR;
const row = (page: Page) => page.getByRole('group', { name: 'A axis' });
const turn = (page: Page, name: 'A−' | 'A+') => row(page).getByRole('button', { name, exact: true });
const work = (page: Page) => page.locator('[data-position-axis="a"] [data-position="work"]');

async function shots(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  for (const [width, height] of [[1280, 800], [1280, 700], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await row(page).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/${name}-${width}x${height}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}

const box = async (button: Locator) => { const b = await button.boundingBox(); expect(b).not.toBeNull(); return b; };
const places = async (page: Page) => [
  await box(page.locator('.statebar').getByRole('button', { name: 'Pause' })),
  await box(page.locator('.statebar [data-action="stop-job"]')),
  await box(page.getByRole('button', { name: 'X+', exact: true })),
  await box(page.getByRole('button', { name: 'Z up', exact: true })),
  await box(turn(page, 'A+')),
];

/** Free height under the last control of the machine panel, px. Below 0 the panel scrolls. */
const spare = (page: Page) => page.locator('.run-inspector').evaluate((panel) =>
  panel.getBoundingClientRect().bottom - Math.max(...[...panel.querySelectorAll('.insp')].map((n) => n.getBoundingClientRect().bottom)) - panel.scrollTop);

for (const level of ['simple', 'advanced'] as const) {
  test(`${level}: A turns by its own step`, async ({ page }) => {
    await selectRotaryProfile(page);
    await connect(page, { eeprom: { __layout: 10003, aam: 1 } });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator(`[data-action="ui-level-${level}"]`).click();
    await expect(turn(page, 'A+')).toBeEnabled();
    // 760 and 759 are the two sides of the short-window style (position.css).
    for (const height of [700, 759, 760, 799, 800]) {
      await page.setViewportSize({ width: 1280, height });
      await expect.poll(() => spare(page), { message: `spare room at ${height} px` }).toBeGreaterThanOrEqual(12);
    }
    const before = await places(page);
    await turn(page, 'A+').click();
    await expect(work(page)).toHaveText('1.000');
    await row(page).getByRole('button', { name: '90°', exact: true }).click();
    // Hold is for X, Y and Z: A still takes one step.
    await page.getByRole('group', { name: 'Step size', exact: true }).getByRole('button', { name: 'Hold' }).click();
    await turn(page, 'A−').click();
    await expect(work(page)).toHaveText('−89.000', { timeout: 15_000 });
    await expect(turn(page, 'A+')).toBeEnabled();
    expect(await places(page)).toEqual(before);
    await shots(page, `a-${level}`);
  });
}

test('A is off while the board counts it as a length, and X still jogs', async ({ page }) => {
  await selectRotaryProfile(page);
  await connect(page, { eeprom: { __layout: 10003, aam: 3 } });
  await expect(page.getByRole('button', { name: 'X+', exact: true })).toBeEnabled();
  await expect(turn(page, 'A+')).toBeDisabled();
  await expect(turn(page, 'A+')).toHaveAttribute('title', 'The board counts A as a length. Set A to Standard on the Board page.');
  await shots(page, 'a-length');
});

test('a machine without an A axis has no A row', async ({ page }) => {
  await connect(page, { eeprom: { __layout: 10003, aam: 1 } });
  await expect(page.getByRole('button', { name: 'X+', exact: true })).toBeEnabled();
  await expect(row(page)).toHaveCount(0);
});
