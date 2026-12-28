import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect } from './boardSetup.ts';
import { checkDisclosures, expectFit } from './analyzeFit.ts';

function panelJob(): string {
  const lines = ['G21 G90 G17', 'G0 Z5'];
  for (let i = 1; i <= 12; i++) {
    lines.push(`(${i} Pocket ${i})`, `T${1 + (i - 1) % 3} M6`, 'S12000 M3',
      `G0 X0 Y${i * 5}`, i <= 4 ? 'G1 Z-1 F5' : 'G1 Z-1 F250', 'G1 X40 F1200', 'G0 Z5', 'M5');
  }
  return [...lines, 'G999', 'G998', 'M30', ''].join('\n');
}

async function loadPanel(page: Page, wood: string) {
  await connect(page, { eeprom: { __layout: 10002, xjm: 0, xsx: 2 } });
  await page.locator('[data-region=rail] [data-view=job]').click();
  await page.locator('[data-job-step=stock]').click();
  const stock = page.locator('[data-job-panel=stock] select').filter({ hasText: 'MDF' }).first();
  await stock.selectOption({ label: wood });
  await page.locator('[data-job-step=run]').click();
  await page.locator('[data-region=job] [data-preview=file]').setInputFiles({
    name: 'panel.nc', mimeType: 'text/plain', buffer: Buffer.from(panelJob()),
  });
  await page.locator('[data-region=rail] [data-view=analyze]').click();
  await expect(page.locator('[data-advisor-operation]')).toHaveCount(12);
  await page.evaluate(() => document.fonts.ready);
}

async function fits(page: Page, wood: string) {
  const panel = page.locator('.analyze-scroll');
  await expect(panel.getByRole('heading', { name: 'What to fix' })).toBeInViewport({ ratio: 1 });
  await expect(panel.locator('[data-analyze=blocked]')).toBeInViewport({ ratio: 1 });
  await expect(panel.getByText(wood.split(' ')[0] + ' dust is hazardous', { exact: false })).toBeInViewport({ ratio: 1 });
  await expectFit(panel);
}

for (const theme of ['light', 'dark'] as const) {
  for (const wood of ['MDF', 'Hardwood (oak, maple)']) {
    test(`Analyze a panel with three tools in ${wood}, ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await loadPanel(page, wood);
      for (const level of ['simple', 'advanced']) {
        await page.locator(`[data-action=ui-level-${level}]`).click();
        const count = level === 'simple' ? 3 : 8;
        await expect(page.locator('[data-fix]')).toHaveCount(count);
        const blocker = page.locator('[data-analyze=blocked]');
        await expect(blocker).toContainText('G999');
        const dir = process.env['ANALYZE_SHOTS'];
        if (dir) await page.screenshot({ path: `${dir}/${wood.split(' ')[0]}-${level}-${theme}.png` });
        await fits(page, wood);
        const nextBlock = blocker.getByRole('button', { name: '1 more must be fixed' });
        await nextBlock.click();
        await expect(blocker).toContainText('G998');
        await fits(page, wood);
        await nextBlock.click();
        for (const [selector, size] of [['.analyze-fixes', count], ['.analyze-ops', 12]] as const) {
          const list = page.locator(selector);
          if (size === 12) await expect(list.locator('.pager')).toBeVisible();
          for (let i = 0; i < size; i++) {
            const button = list.locator(`[data-index="${i}"]`);
            if (!await button.count()) await list.getByText('Next', { exact: true }).click();
            await button.click();
            await expect(list.locator('[data-result-current]').nth(i)).toBeVisible();
            await fits(page, wood);
            if (selector === '.analyze-fixes') await checkDisclosures(page.locator('.analyze-scroll'));
          }
          if (size === 12) await list.getByText('Back', { exact: true }).click();
        }
      }
    });
  }
}
