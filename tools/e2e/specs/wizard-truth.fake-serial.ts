import { test, expect } from './fixtures.ts';
import { next, open, step } from './wizardPage.ts';

for (const occupied of [false, true]) {
  test('demo resolves its own tool on Job with T7 ' + (occupied ? 'occupied' : 'free'), async ({ page }) => {
    const { account } = await open(page);
    const skip = page.locator('[data-action=wizard-skip]');
    await next(page).click();
    await next(page).click();
    await skip.click();
    await skip.click();
    if (occupied) {
      await page.locator('[data-action=wizard-catalog]').click();
      await page.locator('[data-catalog-part="52-240"] [data-action=catalog-add]').click();
      await page.locator('.tool-modal [data-action=save-tool]').click();
      await expect(page.locator('[data-wizard=tool]')).toContainText('T7');
    }
    await next(page).click();
    await next(page).click();
    await expect(step(page, 7)).toBeVisible();
    await next(page).click();
    const number = occupied ? 8 : 7;
    await page.locator('[data-action=ui-level-advanced]').click();
    await expect(page.getByText(`T${number} · 1/4" 2-flute end mill`, { exact: true }).first()).toBeVisible();
    await expect.poll(() => [...account.files.values()].some(file => file.toString().includes(`T${number} M6\n`))).toBe(true);
  });
}
