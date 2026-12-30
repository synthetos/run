import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect } from './boardSetup.ts';
import { checkDisclosures, expectFit } from './analyzeFit.ts';

function panelJob(count: number): string {
  const lines = ['G21 G90 G17', 'G0 Z5'];
  for (let i = 1; i <= count; i++) {
    lines.push(`(${i} Pocket ${i})`, `T${1 + (i - 1) % 3} M6`, 'S12000 M3',
      `G0 X0 Y${i * 5}`, i <= (count === 12 ? 4 : count) ? 'G1 Z-1 F5' : 'G1 Z-1 F250', 'G1 X40 F1200', 'G0 Z5', 'M5');
  }
  return [...lines, 'G999', 'G998', 'M30', ''].join('\n');
}

async function loadPanel(page: Page, wood: string, count = 12) {
  await connect(page, { eeprom: { __layout: 10002, xjm: 0, xsx: 2 } });
  await page.locator('[data-region=rail] [data-view=job]').click();
  await page.locator('[data-job-step=stock]').click();
  const stock = page.locator('[data-job-panel=stock] select').filter({ hasText: 'MDF' }).first();
  await stock.selectOption({ label: wood });
  await page.locator('[data-job-step=run]').click();
  await page.locator('[data-region=job] [data-preview=file]').setInputFiles({
    name: 'panel.nc', mimeType: 'text/plain', buffer: Buffer.from(panelJob(count)),
  });
  await page.locator('[data-region=rail] [data-view=analyze]').click();
  await expect(page.locator('[data-advisor-operation]')).toHaveCount(count);
  await page.evaluate(() => document.fonts.ready);
}

async function fits(page: Page, wood: string) {
  const panel = page.locator('.analyze-scroll');
  await expect(panel.getByRole('heading', { name: 'What to fix' })).toBeInViewport({ ratio: 1 });
  await expect(panel.locator('.analyze-fixes .warn-text:visible')).toBeInViewport({ ratio: 1 });
  await expect(panel.getByText('Material: ' + wood + '.', { exact: true })).toBeInViewport({ ratio: 1 });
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
        await expect(page.locator('[data-fix]')).toHaveCount(count);
        const blocker = page.locator('.analyze-fixes [data-analyze=blocked]:visible');
        await expect(blocker).toContainText('G999');
        const dir = process.env['ANALYZE_SHOTS'];
        if (dir) await page.screenshot({ path: `${dir}/${wood.split(' ')[0]}-${level}-${theme}.png` });
        await fits(page, wood);
        await expect(page.getByRole('button', { name: /^Must fix/ })).toHaveCount(2);
        for (const [selector, size] of [['.analyze-fixes', count + 2], ['.analyze-ops', 12]] as const) {
          const list = page.locator(selector);
          const buttons = list.locator('.result-choices button');
          await expect(buttons).toHaveCount(size);
          for (let i = 0; i < size; i++) {
            await buttons.nth(i).click();
            await expect(list.locator('[data-result-current]').nth(i)).toBeVisible();
            await fits(page, wood);
            if (selector === '.analyze-fixes') await checkDisclosures(page.locator('.analyze-scroll'));
          }
          await buttons.first().click();
        }
      }
    });
  }
}

test('a 30-operation job scrolls as one view and the last choices remain reachable', async ({ page }) => {
  await loadPanel(page, 'MDF', 30);
  await page.locator('[data-action=ui-level-advanced]').click();
  const view = page.locator('.analyze-view');
  await expect.poll(() => view.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  for (const list of ['.analyze-fixes', '.analyze-ops']) {
    const group = view.locator(list);
    const choices = group.locator('.result-choices');
    const last = choices.locator('button').last();
    await last.click();
    const card = group.locator('[data-result-current=true]');
    await expect(card).toBeVisible();
    await expect(group.locator('[data-result-current]').last()).toBeVisible();
    const box = (await choices.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual((await card.boundingBox())!.y);
    expect(await group.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
  }
  await view.evaluate(el => { el.scrollTop = el.scrollHeight; });
  expect(await view.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
});
