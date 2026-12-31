import { expectPaneFit } from './layoutEvidence.ts';
import type { Page } from '@playwright/test';
import { LEGACY_SEED_TOOLS } from '../../../apps/web/test/legacySeedTools.ts';
import { expect, test } from './fixtures.ts';
import { ready } from './helpers.ts';
import { ownTools } from './ownTools.ts';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

test('tool drafts save atomically, cancel, fill gaps, convert units and delete inline', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  page.on('dialog', () => { throw new Error('a browser dialog was opened'); });
  await ownTools(page);
  await page.goto('/'); await ready(page);
  await page.locator('[data-region="rail"] [data-view="library"]').click();
  await page.locator('#library-tab-tools').click();
  const view = page.locator('.tools-view'); const modal = view.getByRole('dialog');
  const add = view.locator('[data-action="add-tool"]');
  await add.click(); await expect(modal.locator('h2')).toHaveText('Add a tool');
  await expect(view.locator('tr[data-tool-row="7"]')).toHaveCount(0);
  await page.keyboard.press('Escape'); await expect(add).toBeFocused();
  await add.click();
  await modal.getByRole('button', { name: 'in', exact: true }).click();
  const diameter = modal.locator('[data-tool-field="diameter"]');
  await diameter.fill('1/4junk'); await modal.locator('[data-action="save-tool"]').click();
  await expect(modal).toBeVisible(); await expect(view.locator('tr[data-tool-row="7"]')).toHaveCount(0);
  await diameter.fill('1/4'); await modal.locator('[data-action="save-tool"]').click();
  const row = view.locator('tr[data-tool-row="7"]');
  await expect(row).toContainText('T7 · 6.35 mm end mill'); await expect(row).toContainText('0.25 in');
  await row.focus(); await page.keyboard.press('Enter');
  await modal.locator('#tool-tab-details').click();
  await modal.locator('[data-tool-field="name"]').fill('Discard this');
  await modal.locator('[data-action="cancel-tool"]').click();
  await expect(row).toBeFocused(); await expect(row).not.toContainText('Discard this');
  await row.locator('.row-link').click(); await modal.locator('#tool-tab-details').click();
  await modal.locator('[data-tool-field="name"]').fill('My cutter');
  await modal.locator('[data-action="save-tool"]').click(); await expect(row).toContainText('My cutter');
  await view.locator('tr[data-tool-row="3"] .row-link').click();
  await modal.locator('[data-tool-field="number"]').fill('9'); await modal.locator('[data-action="save-tool"]').click();
  await add.click(); await expect(modal.locator('[data-tool-field="number"]')).toHaveValue('3');
  await modal.locator('[data-action="cancel-tool"]').click();
  await row.locator('.row-link').click(); await modal.locator('[data-action="tool-delete"]').click();
  await modal.locator('[data-action="tool-delete-cancel"]').click(); await expect(row).toHaveCount(1);
  await modal.locator('[data-action="tool-delete"]').click(); await modal.locator('[data-action="tool-delete-confirm"]').click();
  await expect(row).toHaveCount(0); await expect(add).toBeFocused();
  await page.reload(); await ready(page);
  await page.locator('[data-region="rail"] [data-view="library"]').click(); await page.locator('#library-tab-tools').click();
  await expect(view.locator('tr[data-tool-row="1"]')).toContainText('0.125 in');
});

for (const theme of ['light', 'dark'] as const) {
  test(`each tool tab fits 1280x720 in ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme }); await page.setViewportSize({ width: 1280, height: 720 });
    await ownTools(page); await page.goto('/'); await ready(page);
    await page.locator('[data-region="rail"] [data-view="library"]').click(); await page.locator('#library-tab-tools').click();
    await page.locator('tr[data-tool-row="4"] .row-link').click();
    const modal = page.locator('.tool-modal');
    const dir = resolve('../../screens'); await mkdir(dir, { recursive: true });
    const initialBox = await modal.boundingBox();
    for (const tab of ['shape', 'details', 'buy', 'cutting']) {
      await modal.locator(`#tool-tab-${tab}`).click();
      await expect(modal.locator(`#tool-pane-${tab}`)).toBeVisible();
      await expectPaneFit(modal);
      await expectPaneFit(modal.locator(`#tool-pane-${tab}`));
      const box = await modal.boundingBox();
      const geometry = JSON.stringify({ box, initialBox, tab });
      expect(box, geometry).toEqual(initialBox);
      expect(box!.y, geometry).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height, geometry).toBeLessThanOrEqual(720);
      await page.screenshot({ path: `${dir}/tool-${tab}-${theme}.png` });
    }
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`tool review states at 1280x720 in ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme }); await page.setViewportSize({ width: 1280, height: 720 });
    await ownTools(page); await page.goto('/'); await ready(page);
    await page.locator('[data-region="rail"] [data-view="library"]').click(); await page.locator('#library-tab-tools').click();
    await page.locator('[data-action="add-tool"]').click();
    const modal = page.locator('.tool-modal');
    const dir = resolve('../../screens'); await mkdir(dir, { recursive: true });
    const box = await modal.boundingBox();
    await expect(modal.locator('[data-tool-field="number"]')).toHaveValue('7');
    await modal.locator('#tool-tab-details').click();
    await expect(modal.locator('[data-tool-field="name"]')).toHaveValue('');
    await expect(modal.locator('[data-tool-field="name"]')).toHaveAttribute('placeholder', 'e.g. 1/4 in down-cut');
    await expect(modal.locator('.tool-life')).toHaveCount(0);
    await page.screenshot({ path: `${dir}/tool-add-empty-${theme}.png` });
    const material = modal.getByLabel('Material', { exact: true });
    await expect(material.locator('option')).toHaveText(['Carbide', 'HSS', 'Cobalt']);
    await expect(modal.getByLabel('Coating', { exact: true }).locator('option').first()).toHaveText('Uncoated');
    for (const select of [material, modal.getByLabel('Coating', { exact: true })]) {
      expect(await select.evaluate(el => getComputedStyle(el).appearance)).toBe('none');
    }
    await modal.locator('#tool-tab-shape').click();
    await modal.getByRole('button', { name: 'in', exact: true }).click();
    await expect(modal.getByRole('button', { name: 'in', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(modal.getByRole('button', { name: 'in', exact: true })).toHaveClass('selected');
    await expect(modal.getByRole('button', { name: 'mm', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expect(modal.locator('[data-tool-field="diameter"]')).toHaveValue('0.125');
    await expect(modal.locator('[data-dim="diameter"] text')).toHaveText('Ø0.125');
    await expect(modal.locator('[data-dim="overallLength"] text')).toHaveText('Overall 1.4961');
    await expect(modal.locator('.tf-scale text')).toHaveText('0.5 in');
    await page.screenshot({ path: `${dir}/tool-shape-inches-${theme}.png` });
    await modal.locator('[data-tool-field="number"]').fill('1');
    await expect(modal.locator('[data-tool-field="number-error"]')).toBeVisible();
    await page.screenshot({ path: `${dir}/tool-number-clash-${theme}.png` });
    await modal.locator('[data-action="cancel-tool"]').click();
    await expect(page.locator('tr[data-tool-row="4"]')).toContainText('Carbide');
    await page.locator('tr[data-tool-row="4"] .row-link').click();
    await modal.locator('#tool-tab-details').click();
    await expect(modal.locator('.tool-life')).toHaveText('Not used in a job yet.');
    await expect(modal.getByRole('button', { name: 'Reset', exact: true })).toHaveCount(0);
    expect(await modal.boundingBox(), JSON.stringify({ box })).toEqual(box);
    await page.screenshot({ path: `${dir}/tool-unused-${theme}.png` });
    await modal.locator('[data-action="cancel-tool"]').click();
    await page.locator('tr[data-tool-row="4"] .row-link').click();
    await modal.locator('#tool-tab-cutting').click();
    await expect(modal.locator('#tool-pane-cutting')).toContainText('No cutting data for this tool yet.');
    await page.screenshot({ path: `${dir}/tool-cutting-inches-${theme}.png` });
  });
}


test('saved starter copies lose invented data while custom notes, rows and usage survive', async ({ page }) => {
  // Renamed, so it is the person's: an untouched copy leaves My tools.
  const old = { ...LEGACY_SEED_TOOLS[0]!, tool: { ...LEGACY_SEED_TOOLS[0]!.tool, name: 'My first mill' } };
  const used = { ...LEGACY_SEED_TOOLS[3]!, tool: { ...LEGACY_SEED_TOOLS[3]!.tool, notes: 'My workshop note', life: { minutes: 25, byMaterial: [] }, cuttingData: [{ materialRef: { id: 'builtin.mdf', version: 1 }, fz: 0.04, source: 'user', note: 'My measurement' }] } };
  await page.addInitScript(entries => {
    if (localStorage.getItem('run.ws.tools.v2') === null) localStorage.setItem('run.ws.tools.v2', JSON.stringify({ v: 1, value: entries }));
  }, [old, used]);
  await page.goto('/'); await ready(page);
  await page.locator('[data-region="rail"] [data-view="library"]').click(); await page.locator('#library-tab-tools').click();
  const modal = page.locator('.tool-modal');
  await page.locator('tr[data-tool-row="1"] .row-link').click();
  await modal.locator('#tool-tab-details').click();
  await expect(modal.locator('textarea').last()).toHaveValue('');
  await expect(modal.locator('.tool-life')).toHaveText('Not used in a job yet.');
  await modal.locator('#tool-tab-cutting').click(); await expect(modal.locator('#tool-pane-cutting')).toContainText('No cutting data for this tool yet.');
  await modal.locator('[data-action="cancel-tool"]').click();
  await page.locator('tr[data-tool-row="4"] .row-link').click(); await modal.locator('#tool-tab-details').click();
  await expect(modal.locator('textarea').last()).toHaveValue('My workshop note');
  await expect(modal.locator('.tool-life')).toContainText('Cut so far: 25 min');
  await modal.getByRole('button', { name: 'Reset', exact: true }).click(); await expect(modal.locator('.inline-confirm')).toContainText('Reset to 0?');
  await modal.getByRole('button', { name: 'Keep', exact: true }).click();
  await modal.locator('#tool-tab-cutting').click(); await expect(modal.locator('#tool-pane-cutting')).toContainText('My measurement');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('run.ws.tools.v2')!).value);
  expect(saved[0].tool.cuttingData).toEqual([]); expect(saved[0].tool.notes).toBe(''); expect(saved[0].tool.life).toEqual({ minutes: 0, byMaterial: [] });
  expect(saved[1]).toEqual(used);
});

for (const theme of ['light', 'dark'] as const) {
  test(`own cutting rows are drafts, validated, editable and survive reload in ${theme}`, async ({ page }) => {
    const { row, modal } = await copyCatalogCuttingRow(page, theme);
    // Add, cancel, and validation do not change storage until the tool is saved.
    const before = await page.evaluate(() => localStorage.getItem('run.ws.tools.v2'));
    await modal.locator('[data-action="cutting-row-add"]').click();
    await modal.locator('[data-cutting-field="material"]').selectOption('builtin.mdf');
    for (const invalid of ['0', '1e309']) {
      await modal.locator('[data-cutting-field="fz"]').fill(invalid);
      await expect(modal.locator('[data-action="cutting-row-apply"]')).toBeDisabled();
      expect(await page.evaluate(() => localStorage.getItem('run.ws.tools.v2'))).toBe(before);
    }
    await modal.locator('[data-cutting-field="fz"]').fill('-1');
    await expect(modal.locator('[role="alert"]')).toContainText('positive');
    await expect(modal.locator('[data-action="cutting-row-apply"]')).toBeDisabled();
    await expect(modal.locator('[data-action="save-tool"]')).toBeDisabled();
    const applyBox = (await modal.locator('[data-action="cutting-row-apply"]').boundingBox())!;
    const paneBox = (await modal.locator('#tool-pane-cutting').boundingBox())!;
    expect(applyBox.y + applyBox.height, JSON.stringify({ applyBox, paneBox })).toBeLessThanOrEqual(paneBox.y + paneBox.height);
    await page.screenshot({ animations: 'disabled', path: resolve(`../../logs/own-cutting-invalid-${theme}.png`) });
    await modal.locator('[data-action="tool-units-in"]').click();
    await modal.locator('[data-cutting-field="fz"]').fill('0.002');
    await modal.locator('[data-cutting-field="vc"]').fill('100');
    await modal.locator('[data-cutting-field="note"]').fill('New own row');
    await modal.locator('[data-action="tool-units-mm"]').click();
    await expect(modal.locator('[data-cutting-field="fz"]')).toHaveValue('0.0508');
    await expect(modal.locator('[data-cutting-field="vc"]')).toHaveValue('30.48');
    await page.keyboard.press('Escape');
    await expect(modal).toContainText('Discard your changes?');
    await modal.locator('[data-action="dialog-keep-editing"]').click();
    await modal.locator('[data-action="cutting-row-apply"]').click();
    expect(await page.evaluate(() => localStorage.getItem('run.ws.tools.v2'))).toBe(before);
    await modal.locator('[data-action="save-tool"]').click();
    await page.reload(); await ready(page);
    await page.locator('[data-region="rail"] [data-view="library"]').click(); await page.locator('#library-tab-tools').click();
    await row.locator('.row-link').click(); await modal.locator('#tool-tab-cutting').click();
    await modal.getByRole('button', { name: 'Next', exact: true }).click();
    const ownRow = modal.locator('tr').filter({ hasText: 'New own row' });
    await ownRow.locator('[data-action="cutting-row-edit"]').click();
    await expect(modal.locator('[data-cutting-field="fz"]')).toHaveValue('0.0508');
    await modal.locator('[data-cutting-field="fz"]').fill('0.06');
    await modal.locator('[data-action="cutting-row-apply"]').click();
    await expect(ownRow).toContainText('0.06');
    await modal.locator('[data-action="save-tool"]').click();
    const edited = await page.evaluate(() => JSON.parse(localStorage.getItem('run.ws.tools.v2')!).value.find((e: { number: number }) => e.number === 7).tool.cuttingData);
    expect(edited.find((c: { note: string }) => c.note === 'New own row').fz).toBe(0.06);
    await row.locator('.row-link').click(); await modal.locator('#tool-tab-cutting').click();
    await modal.getByRole('button', { name: 'Next', exact: true }).click();
    await ownRow.locator('[data-action="cutting-row-edit"]').click();
    await modal.locator('[data-action="cutting-row-rpm"]').click();
    await modal.locator('[data-cutting-field="rpm"]').fill('12000.5');
    await modal.locator('[data-cutting-field="feed"]').fill('1524');
    await expect(modal).toContainText('Enter a positive whole number for RPM.');
    await expect(modal.locator('[data-action="cutting-row-apply"]')).toBeDisabled();
    await page.screenshot({ animations: 'disabled', path: resolve(`../../logs/own-cutting-rpm-invalid-${theme}.png`) });
    await modal.locator('[data-cutting-field="rpm"]').fill('12000');
    await modal.locator('[data-cutting-field="feed"]').fill('1/4');
    await modal.locator('[data-action="tool-units-in"]').click();
    await expect(modal.locator('[data-action="cutting-row-apply"]')).toBeDisabled();
    await modal.locator('[data-cutting-field="feed"]').fill('60');
    await expect(modal.locator('[data-cutting-field="feed"]')).toHaveValue('60');
    await modal.locator('[data-action="tool-units-mm"]').click();
    await expect(modal.locator('[data-cutting-field="feed"]')).toHaveValue('1524');
    await modal.locator('[data-action="cutting-row-apply"]').click();
    await expect(ownRow).toContainText('Derived: 12000 RPM · 1524 mm/min');
    await modal.locator('[data-action="save-tool"]').click();
    const speedSaved = await page.evaluate(() => JSON.parse(localStorage.getItem('run.ws.tools.v2')!).value.find((e: { number: number }) => e.number === 7).tool);
    const speedRow = speedSaved.cuttingData.find((c: { note: string }) => c.note === 'New own row');
    expect(speedRow.vc).toBeCloseTo(Math.PI * speedSaved.geometry.diameter * 12, 10);
    expect(speedRow.fz).toBeCloseTo(1524 / (12000 * speedSaved.geometry.flutes), 10);
    expect(speedRow.rpm).toBeUndefined(); expect(speedRow.feed).toBeUndefined();
    await row.locator('.row-link').click(); await modal.locator('#tool-tab-cutting').click();
    await modal.getByRole('button', { name: 'Next', exact: true }).click();
    await ownRow.locator('[data-action="cutting-row-remove"]').click();
    await expect(ownRow).toHaveCount(0);
    await modal.locator('[data-action="save-tool"]').click();
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('run.ws.tools.v2')!).value.find((e: { number: number }) => e.number === 7).tool.cuttingData);
    expect(saved).toHaveLength(7); expect(saved.filter((c: { source: string }) => c.source === 'manufacturer')).toHaveLength(6);
    expect(saved.find((c: { source: string }) => c.source === 'user').note).toBe('My tested finish');
    await checkStoredBedGrid(page, theme);
  });
}

async function copyCatalogCuttingRow(page: Page, theme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: theme }); await page.setViewportSize({ width: 1280, height: 720 });
  await ownTools(page); await page.goto('/'); await ready(page);
  await page.locator('[data-region="rail"] [data-view="library"]').click();
  await page.locator('#library-tab-catalog').click();
  const catalog = page.locator('.catalog-view');
  await catalog.getByLabel('Search catalog').fill('52-280');
  await catalog.locator('[data-catalog-part="52-280"] td').first().click();
  const modal = page.locator('.tool-modal');
  await modal.locator('#tool-tab-cutting').click();
  await expect(modal.locator('[data-action^="cutting-row-"]')).toHaveCount(0);
  await modal.locator('[data-action="catalog-add"]').click();
  await modal.locator('#tool-tab-cutting').click();
  await expect(modal.locator('[data-action="cutting-row-edit"]')).toHaveCount(0);
  await modal.locator('[data-action="cutting-row-copy"]').first().click();
  await modal.locator('[data-cutting-field="note"]').fill('My tested finish');
  await modal.locator('[data-action="cutting-row-apply"]').click();
  await expect(modal.locator('#tool-pane-cutting')).toContainText('Your own numbers');
  await expect(modal.locator('#tool-pane-cutting')).toContainText('Onsrud 2025 catalog');
  await modal.locator('[data-action="save-tool"]').click();
  await page.locator('#library-tab-tools').click();
  const row = page.locator('tr[data-tool-row="7"]');
  await row.locator('.row-link').click(); await modal.locator('#tool-tab-cutting').click();
  await modal.getByRole('button', { name: 'Next', exact: true }).click();
  const addBox = (await modal.locator('[data-action="cutting-row-add"]').boundingBox())!;
  const pagerBox = (await modal.locator('.cutting-table-footer .tool-pages').boundingBox())!;
  expect(Math.abs(addBox.y + addBox.height / 2 - pagerBox.y - pagerBox.height / 2), JSON.stringify({ addBox, pagerBox })).toBeLessThan(1);
  expect(pagerBox.x).toBeGreaterThan(addBox.x + addBox.width);
  await expect(modal.locator('.cutting-table tbody tr').last().locator('td').last()).toHaveCSS('display', 'table-cell');
  await expect(modal.locator('.cutting-table tbody tr').last().locator('td').last()).toHaveCSS('border-bottom-style', 'solid');
  const uiFont = await modal.locator('[data-action="cutting-row-add"]').evaluate(el => getComputedStyle(el).fontFamily);
  await expect(modal.locator('[data-action="cutting-row-copy"]').first()).toHaveCSS('font-family', uiFont);
  await page.screenshot({ animations: 'disabled', path: resolve(`../../logs/own-cutting-${theme}.png`) });
  await modal.locator('[data-action="cutting-row-add"]').click();
  await modal.locator('[data-action="cutting-row-cancel"]').click();
  return { row, modal };
}

async function checkStoredBedGrid(page: Page, theme: string): Promise<void> {
  // Bed grid: stored measurements are unchanged, out-of-bed centres are noted and not drawn.
  await page.locator('#library-tab-machines').click(); await page.locator('[data-tab="catalogue"]').click();
  await page.locator('[data-template="xcarve"] [data-action="copy-machine"]').click();
  await page.locator('[data-bed="hole-grid"] summary').click();
  await expect(page.locator('[data-bed="hole-grid"] [data-bed="outside-holes"]')).toHaveCount(0);
  // Enter the full measured pattern explicitly. Preserve the warning for real out-of-bed measurements.
  await page.getByLabel('Holes per row (X), hole grid').fill('12');
  await page.getByLabel('Rows (Y), hole grid').fill('13');
  await expect(page.locator('[data-bed="hole-grid"] [data-bed="outside-holes"]')).toHaveText("35 holes fall outside the bed size. Check the bed's width and depth.");
  await page.locator('[data-action="bed-grid-save"]').click();
  await page.locator('[data-action="job-use-machine"]').click();
  await page.locator('[data-action="ui-level-advanced"]').click();
  await page.locator('.topbar button.crumb').click();
  await page.locator('#mach-tab-mine').click();
  await page.locator('[data-job-bed] summary').first().click();
  const bed = page.locator('[data-setup="bed"]');
  await expect(bed.locator('.fixture-thumb')).toHaveCount(0);
  await expect(bed.locator('[data-bed="outside-holes"]')).toContainText('35 holes');
  await bed.locator('[data-action="bed-save-machine"]').scrollIntoViewIfNeeded();
  await expect(bed.locator('[data-action="bed-save-machine"]')).toHaveText('Save as bed revision 2');
  await page.screenshot({ animations: 'disabled', path: resolve(`../../logs/own-cutting-bed-${theme}.png`) });
}

test('the saved bed receipt belongs to the selected machine', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.locator('[data-region="rail"] [data-view="library"]').click();
  await page.locator('#library-tab-machines').click();
  await page.locator('[data-tab="catalogue"]').click();
  await page.locator('[data-template="xcarve"] [data-action="copy-machine"]').click();
  await page.locator('[data-action="job-use-machine"]').click();
  await page.locator('[data-action="ui-level-advanced"]').click();
  await page.locator('.topbar button.crumb').click();
  await page.locator('#mach-tab-mine').click();
  await page.locator('[data-job-bed] summary').first().click();
  await page.locator('[data-action="bed-save-machine"]').click();
  const note = page.locator('[data-bed="note"]');
  await expect(note).toContainText('Saved bed revision');
  const picker = page.locator('[data-setup="machine"]');
  const machine = await picker.inputValue();
  await picker.selectOption('');
  await expect(note).toHaveCount(0);
  await picker.selectOption(machine);
  await expect(note).toHaveCount(0);
});
