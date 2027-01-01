/**
 * The jog pad of a board that reports Z disabled (owner, 2027-01-01): X and Y fill it, "Probe Z" and the Z row go, and
 * the machine panel keeps 20 px free. With RUN_SCREENSHOTS_DIR set, pictures at 1280 and 390 px.
 */
import { expect, test } from './fixtures.ts';
import { connect } from './jobFlow.ts';
import { panelSpare } from './machinePanel.ts';
import { selectRotaryProfile } from './rotaryProfile.ts';

const SHOTS = process.env.RUN_SCREENSHOTS_DIR;
/** Width and height of an X or Y button, as drawn. */
const SIZES = { simple: { 1280: [74, 38], 390: [103, 44] }, advanced: { 1280: [73, 58], 390: [101, 58] } } as const;

for (const rotary of [false, true]) for (const level of ['simple', 'advanced'] as const) {
  test(`${level}, ${rotary ? 'X, Y and A' : 'X and Y'}: the pad without Z`, async ({ page }) => {
    if (rotary) await selectRotaryProfile(page);
    await connect(page, { eeprom: { __layout: 10003, zam: 0, aam: 1, p1csl: 1000, p1csh: 2000, p1wsl: 1000, p1wsh: 2000 } });
    await page.locator(`[data-action="ui-level-${level}"]`).click();
    const plus = page.getByRole('button', { name: 'X+', exact: true });
    await expect(plus).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Z up', exact: true })).toHaveCount(0);
    await expect(page.locator('[data-action="probe-open"]')).toHaveCount(0);
    await expect(page.locator('[data-position-axis="z"]')).toHaveCount(0);
    for (const [width, height] of [[1280, 700], [1280, 759], [1280, 760], [1280, 800], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      const size = await plus.boundingBox();
      const [wide, high] = SIZES[level][width];
      // A short window has narrower margins beside the pad, which gives each button up to 3 px.
      expect(Math.abs((size?.width ?? 0) - wide), `width at ${width}x${height}: ${size?.width}`).toBeLessThanOrEqual(3);
      expect(Math.round(size?.height ?? 0), `height at ${width}x${height}`).toBe(high);
      if (width === 1280) {
        await expect.poll(() => panelSpare(page), { message: `spare room at ${height} px` }).toBeGreaterThanOrEqual(20);
      }
      if (SHOTS) {
        await plus.scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${SHOTS}/no-z-${level}-${rotary ? 'xya' : 'xy'}-${width}x${height}.png` });
      }
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await plus.click();
    await expect(page.locator('[data-position-axis="x"] [data-position="work"]')).not.toHaveText('0.000');
  });
}
