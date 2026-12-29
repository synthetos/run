import { expect, test } from './fixtures.ts';
import { memberPage } from './memberFixture.ts';

test('the disconnected terminal reads only the bound member history', async ({ page }) => {
  const { change } = await memberPage(page, 'light');
  await page.addInitScript(() => {
    localStorage.setItem('run.term.history.default', JSON.stringify(['guest']));
    localStorage.setItem('member/usr_alice/run.term.history.default', JSON.stringify(['alice']));
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (key === 'run.term.history.default') document.documentElement.dataset['guestRead'] = 'yes';
      return read.call(this, key);
    };
  });
  await change('alice', true);
  await page.locator('[data-action=ui-level-advanced]').click();
  await page.locator('[data-tab=terminal]').click();
  const input = page.locator('#terminal-input');
  await input.press('ArrowUp');
  await expect(input).toHaveValue('alice');
  await expect(page.locator('html')).not.toHaveAttribute('data-guest-read', 'yes');
});
