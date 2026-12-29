import { createHash } from 'node:crypto';
import { connect } from './boardSetup.ts';
import { expect, test } from './fixtures.ts';

test('replacing custom firmware starts a fresh checklist without flashing', async ({ page }) => {
  await connect(page, { build: { fb: 450.06, fv: 0.97, hv: 8, layout: 10003 }, eeprom: { __layout: 10003 } });
  await page.locator('#board-tab-firmware').click();
  await page.locator('#board-firmware-tab-custom').click();
  const card = page.locator('[data-region=flash-confirm]');
  const boxes = card.getByRole('checkbox');
  for (const [name, data] of [['a.hex', 'one'], ['b.hex', 'one'], ['b.hex', 'two']] as const) {
    await page.locator('[data-action=custom-file]').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(data) });
    const hash = createHash('sha256').update(data).digest('hex');
    await expect(card.locator('[data-safety=C37]')).toContainText(name + ' (sha256 ' + hash.slice(0, 4) + '…' + hash.slice(-4));
    await expect(boxes).toHaveCount(8);
    await expect(card.locator('input:checked')).toHaveCount(0);
    await expect(card.locator('input:enabled')).toHaveCount(1);
    await expect(card.locator('[data-action=confirm-flash]')).toBeDisabled();
    await boxes.first().check();
    await boxes.nth(1).check();
  }
  await card.locator('[data-action=cancel-flash]').click();
});
