import { expect, test } from './fixtures.ts';
import { memberPage } from './memberFixture.ts';

for (const theme of ['light', 'dark'] as const) {
  test('member boundary closes an unsaved tool before switching stores in ' + theme, async ({ page }) => {
    const { change, view, act, seed, picture } = await memberPage(page, theme);
    await change('alice', true);
    await view('library');
    await page.locator('#library-tab-tools').click();
    await act('add-tool');
    await page.locator('[data-tool-field=diameter]').fill('8.765');
    const bob = await seed();
    await change('bob');
    await expect(page.locator('[data-tool-field=diameter]')).toHaveCount(0);
    await view('library');
    await page.locator('#library-tab-tools').click();
    await expect(page.locator('[data-action="add-tool"]')).toBeVisible();
    await expect(page.locator('[data-tool-row]')).toHaveCount(0);
    expect(bob.ofKind('tool')).toEqual([]);
    await picture('tools');
  });
}
