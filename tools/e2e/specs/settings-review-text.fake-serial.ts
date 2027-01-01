/**
 * Review changes on the Board page, with four changes and one high-risk (walkthrough of PR 223, pictures 23 and 24):
 * the high-risk row's explanation is the size of the row's own text, and all four rows still fit the review panel
 * with no scroll, at 1280 x 800 and 1280 x 700, in the built app (fake-serial TEST build). With RUN_SCREENSHOTS_DIR
 * set, the page is captured at both sizes.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { machineWorker, request } from './machineWorker.ts';

const SHOTS = process.env['RUN_SCREENSHOTS_DIR'];
const PORT = { usbVendorId: 0x0403, usbProductId: 0x6015, grantIndex: 0 } as const;

interface Status {
  readonly status: { readonly session: { readonly base: string } };
}

async function fourChanges(page: Page): Promise<void> {
  const worker = await machineWorker(page);
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect.poll(async () => ((await request(worker, { v: 3, kind: 'status' })) as Status).status.session.base, { timeout: 10_000 }).toBe('IDLE_UNHOMED');
  const eeprom = await worker.evaluate(() => {
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: { endpoint: { device: { settings: { eeprom: Record<string, unknown> } } } }[] } }).__RUN_FAKE_SERIAL__;
    return { ...registry?.ports.at(-1)?.endpoint.device.settings.eeprom };
  });
  await page.locator('[data-region="rail"] [data-view="board"]').click();
  await page.locator('[data-action=ui-level-advanced]').click();
  await page.locator('[data-board-tab="axes"]').click();
  for (const [axis, key] of [['x', 'xfr'], ['x', 'xvm'], ['y', 'yfr']] as const) {
    await page.locator(`#board-pane-axes [data-subtab="${axis}"]`).click();
    const field = page.locator(`#board-pane-axes [data-setting-control="${key}"] input`);
    await expect(field).toBeEnabled({ timeout: 20_000 });
    await field.fill(String((eeprom[key] as number) - 100));
    await field.press('Tab');
  }
  await page.locator('[data-board-tab="inputs"]').click();
  await page.locator(`#board-pane-inputs [data-setting-control="st"] [data-value="${eeprom['st'] === 1 ? '0' : '1'}"]`).first().click();
  const bar = page.locator('[data-region="pending-bar"]');
  await expect(bar.locator('[data-pending-count]')).toHaveText('4 changes pending');
  await bar.locator('[data-action="review-apply"]').click();
  await expect(page.locator('[data-region="pending-changes"] tr.high-risk')).toBeVisible();
}

/** The explanation's size against the row's own text, and the review panel's spare room under its height limit (negative: it scrolls). */
async function measure(page: Page): Promise<{ explanation: string; row: string; spare: number; pageScrolls: boolean }> {
  return page.locator('[data-region="pending-changes"]').evaluate((panel) => {
    const row = panel.querySelector('tr.high-risk')!;
    return {
      explanation: getComputedStyle(row.querySelector('.change-words small')!).fontSize,
      row: getComputedStyle(row.querySelector('td')!).fontSize,
      spare: Math.round(parseFloat(getComputedStyle(panel).maxHeight) - panel.scrollHeight),
      pageScrolls: document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth,
    };
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`Review changes: the high-risk explanation is the row's size and four rows fit (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 1280, height: 800 });
    await fourChanges(page);
    const sizes = [];
    for (const height of [800, 700]) {
      await page.setViewportSize({ width: 1280, height });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
      if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/${colorScheme}-review-${String(height)}.png` });
      sizes.push({ height, found: await measure(page) });
    }
    test.info().annotations.push({ type: 'measured', description: JSON.stringify(sizes) });
    for (const { height, found } of sizes) {
      const detail = `at 1280 x ${String(height)} ${JSON.stringify(found)}`;
      expect(found.explanation, detail).toBe(found.row);
      // A margin, not just a fit: text can set a few pixels taller on another system.
      expect(found.spare, `the four rows fit with no scroll ${detail}`).toBeGreaterThanOrEqual(8);
      expect(found.pageScrolls, detail).toBe(false);
    }
  });
}
