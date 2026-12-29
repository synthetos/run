import { connect } from './boardSetup.ts';
import { expect, test } from './fixtures.ts';

test('motion confirmation owns Tab in both directions and restores the opener', async ({ page }) => {
  await connect(page, { build: { fb: 450.06, fv: 0.97, hv: 8, layout: 10003 }, eeprom: { __layout: 10003 } });
  await page.locator('[data-region=rail] [data-view=job]').click();
  await page.locator('[data-action=ui-level-advanced]').click();
  const opener = page.getByRole('button', { name: 'Go to X zero', exact: true });
  await opener.click();
  const cancel = page.locator('[data-action=motion-cancel]');
  const confirm = page.locator('[data-action=motion-confirm]');
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(cancel).toBeFocused();
  await page.locator('#insp-tab-jog').focus();
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
  await opener.click();
  await cancel.click();
  await expect(opener).toBeFocused();
});
