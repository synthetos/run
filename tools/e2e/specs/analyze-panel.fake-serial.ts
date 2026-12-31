import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect } from './boardSetup.ts';
import { checkDisclosures, expectFit, openCard } from './analyzeFit.ts';

function panelJob(count: number): string {
  const lines = ['G21 G90 G17', 'G0 Z5'];
  for (let i = 1; i <= count; i++) {
    lines.push(`(${i} Pocket ${i})`, `T${1 + (i - 1) % 3} M6`, 'S12000 M3',
      `G0 X0 Y${i * 5}`, i <= (count === 12 ? 4 : count) ? 'G1 Z-1 F5' : 'G1 Z-1 F250', 'G1 X40 F1200', 'G0 Z5', 'M5');
  }
  return [...lines, 'G999', 'G998', 'M30', ''].join('\n');
}

async function loadPanel(page: Page, wood: string, count = 12) {
  await connect(page, { eeprom: { __layout: 10003, xjm: 0, xsx: 2 } });
  await page.locator('[data-region=rail] [data-view=job]').click();
  await page.locator('[data-job-step=stock]').click();
  const stock = page.locator('[data-job-panel=stock] select').filter({ hasText: 'MDF' }).first();
  await stock.selectOption({ label: wood });
  await page.locator('[data-job-step=run]').click();
  await page.locator('[data-region=job] [data-preview=file]').setInputFiles({
    name: 'panel.nc', mimeType: 'text/plain', buffer: Buffer.from(panelJob(count)),
  });
  await page.locator('[data-region=rail] [data-view=analyze]').click();
  await expect(page.locator('.analyze-numbers button')).toHaveCount(count);
  await page.evaluate(() => document.fonts.ready);
}

async function fits(page: Page, wood: string) {
  const panel = page.locator('.analyze-scroll');
  await expect(panel.getByText('Fix the blocked lines first (2).')).toBeInViewport({ ratio: 1 });
  await expect(panel.locator('[data-fact=material]')).toHaveText('Material ' + wood);
  await expect(panel.locator('[data-fact=material]')).toBeInViewport({ ratio: 1 });
  await expect(panel.getByText('dust is hazardous', { exact: false })).toHaveCount(0);
  await expectFit(panel);
}

// At 1280 × 800 the supported grid fits 12 operations, eight findings and two blockers.
for (const theme of ['light', 'dark'] as const) {
  for (const wood of ['MDF', 'Hardwood (oak, maple)']) {
    test(`Analyze a panel with three tools in ${wood}, ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await loadPanel(page, wood);
      for (const level of ['simple', 'advanced']) {
        await page.locator(`[data-action=ui-level-${level}]`).click();
        const count = level === 'simple' ? 3 : 8;
        const view = page.locator('.analyze-view');
        await openCard(view, /^What to fix/);
        await expect(page.locator('[data-fix]')).toHaveCount(count);
        const blocker = view.locator('[data-analyze=blocked]:visible');
        await expect(blocker).toContainText('G999');
        const dir = process.env['ANALYZE_SHOTS'];
        if (dir) await page.screenshot({ path: `${dir}/${wood.split(' ')[0]}-${level}-${theme}.png` });
        await fits(page, wood);
        await expect(page.getByRole('button', { name: /^Must fix/ })).toHaveCount(2);
        const results = view.locator('.result-choices button');
        await expect(results).toHaveCount(count + 2);
        for (let i = 0; i < count + 2; i++) {
          await results.nth(i).click();
          await expect(view.locator('[data-result-current]').nth(i)).toBeVisible();
          await fits(page, wood);
          await checkDisclosures(page.locator('.analyze-scroll'));
        }
        const operations = view.locator('.analyze-numbers button');
        for (let i = 0; i < 12; i++) {
          await operations.nth(i).click();
          await expect(view.locator('[data-advisor-operation] h2')).toHaveText(`${i + 1} · Pocket ${i + 1}`);
          await fits(page, wood);
        }
      }
    });
  }
}

test('a 30-operation job fits, and its last choices remain reachable', async ({ page }) => {
  await loadPanel(page, 'MDF', 30);
  await page.locator('[data-action=ui-level-advanced]').click();
  const view = page.locator('.analyze-view');
  const panel = page.locator('.analyze-scroll');
  await openCard(view, /^What to fix/);
  await view.locator('.result-choices button').last().click();
  await expect(view.locator('[data-result-current]').last()).toBeVisible();
  await expectFit(panel);
  await view.locator('.analyze-numbers button').last().click();
  await expect(view.locator('[data-advisor-operation] h2')).toHaveText('30 · Pocket 30');
  await expectFit(panel);
});
