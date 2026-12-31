import type { Page } from '@playwright/test';
import { expect, guardContext, test } from './fixtures.ts';
import { fakeRecords, setupRecord, stubAccount } from './accountRecords.ts';
import { stubFirmwareCatalog } from './firmwareCatalogFixture.ts';
import { ownTools } from './ownTools.ts';
import { ready } from './helpers.ts';

type Shot = (state: string) => Promise<void>;
const action = (page: Page, name: string) => page.locator('[data-action=' + name + ']:visible').first().click();
const tab = (page: Page, name: string) => page.locator('[data-project-tab=' + name + ']').click();
const projects = (page: Page) => page.locator('[data-region=rail] [data-view=projects]').click();
const code = 'G21 G90\nG0 X12 Y8\nM2\n';

async function open(page: Page, theme: string): Promise<Shot> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(theme => localStorage.setItem('run.theme', theme), theme);
  await page.route('**/api/session', route => route.fulfill({ json: { account: null, signIn: false } }));
  await page.goto('/');
  await ready(page);
  await projects(page);
  await expect(page.locator('[data-action=project-new]')).toBeEnabled();
  return async state => {
    const path = test.info().outputPath(state + '-' + theme + '.png');
    await page.screenshot({ path, animations: 'disabled' });
  };
}

async function fit(page: Page, state: string) {
  const panel = page.locator('[data-project=detail] [role=tabpanel]:visible');
  await expect(panel).toBeVisible();
  const result = await panel.evaluate(el => {
    const root = document.documentElement;
    const view = el.closest('.projects-view')!;
    return {
      pageScroll: Math.max(root.scrollHeight - innerHeight, root.scrollWidth - innerWidth, view.scrollHeight - view.clientHeight),
      spare: innerHeight - el.lastElementChild!.getBoundingClientRect().bottom,
      panelOverflow: el.scrollHeight - el.clientHeight,
    };
  });
  await test.info().attach(state, { body: JSON.stringify(result), contentType: 'application/json' });
  expect(result.pageScroll, state).toBeLessThanOrEqual(0);
  expect(result.spare, state).toBeGreaterThanOrEqual(20);
  await expect(page.locator('[data-project=file-input]')).toHaveCount(1);
}

async function firstProject(page: Page, shot: Shot) {
  await shot('empty-simple');
  await action(page, 'project-new');
  await expect(page.locator('.first-drop')).toBeVisible();
  expect(await page.locator('.first-drop').evaluate(el => el.clientHeight)).toBeGreaterThan(340);
  await shot('fresh-simple');
  const dataTransfer = await page.evaluateHandle(code => {
    const data = new DataTransfer();
    data.items.add(new File([code], 'plate.nc', { type: 'text/plain' }));
    return data;
  }, code);
  await page.locator('.first-drop').dispatchEvent('drop', { dataTransfer });
  await dataTransfer.dispose();
  await expect(page.locator('.cut-name')).toHaveText('plate.nc');
  await shot('added-simple');
  await action(page, 'project-open');
  await expect(page.locator('[data-screen=job]')).toBeVisible();
  await projects(page);
  await tab(page, 'files');
  await expect(page.locator('[data-project-file="plate.nc"]')).toBeVisible();
  await shot('files-simple');
  await tab(page, 'notes');
  await expect(page.locator('#project-description')).toBeEditable();
  await shot('notes-simple');
}

async function notesAndSetup(page: Page, shot: Shot) {
  await page.fill('#project-description', 'Name plate for the workshop.\n\n- Face both sides\n- Check **zero** before cutting');
  await shot('notes-edit-simple');
  await action(page, 'project-save-description');
  await expect(page.locator('.description-view')).toBeVisible();
  for (const title of ['Drawing', 'Assembly']) {
    await page.fill('.link-form input[type=text]', title);
    await page.fill('.link-form input[type=url]', 'https://example.com/' + title);
    await action(page, 'project-add-link');
    await expect(page.locator('.link-form input[type=url]')).toHaveValue('');
  }
  await shot('notes-filled-simple');
  await tab(page, 'setup');
  await page.getByLabel('Material', { exact: true }).selectOption({ label: 'Aluminium 6061-T6' });
  await action(page, 'project-use-stock');
  await page.locator('.project-tools .tool-chip').first().click();
  await shot('setup-simple');
}

async function menus(page: Page, shot: Shot) {
  await page.locator('[data-project-more]').click();
  await shot('menu-simple');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Project menu' }).click();
  await shot('project-menu-simple');
  await action(page, 'project-delete');
  await shot('delete-simple');
  await action(page, 'project-cancel-delete');
  await action(page, 'project-rename');
  await shot('rename-simple');
  const rename = page.locator('[data-action=project-rename]');
  await action(page, 'project-cancel-rename');
  await expect(rename).toBeFocused();
  await rename.click();
  await page.keyboard.press('Escape');
  await expect(rename).toBeFocused();
  await rename.click();
  await action(page, 'project-save-name');
  await expect(rename).toBeFocused();
}

async function wholeRows(page: Page, overflow: boolean) {
  const list = page.locator('.project-files .file-list');
  const result = await list.evaluate(el => {
    const top = el.getBoundingClientRect().top + el.clientTop;
    const bottom = top + el.clientHeight;
    const rows = Array.from(el.children, row => row.getBoundingClientRect());
    const visible = rows.filter(r => r.top < bottom - 1 && r.bottom > top + 1);
    return {
      whole: visible.filter(r => r.top >= top - 1 && r.bottom <= bottom + 1).length,
      visible: visible.length, overflow: el.scrollHeight > el.clientHeight + 1,
      sizes: Array.from(el.closest('.project-files')!.children, child => [child.className, child.clientHeight]),
      rows: rows.slice(0,4).map(r=>[r.top-top,r.height]), room: el.parentElement!.clientHeight,
    };
  });
  expect(result.whole, JSON.stringify(result)).toBeGreaterThanOrEqual(3);
  expect(result.visible).toBe(result.whole);
  expect(result.overflow).toBe(overflow);
}

async function pinnedDetail(page: Page, name: string) {
  const sizes = await page.locator('#project-panel-' + name).evaluate(el => {
    const detail = el.closest('.project-detail')!;
    return {
      detail: detail.scrollHeight - detail.clientHeight, panel: el.scrollHeight - el.clientHeight,
      top: detail.scrollTop, height: innerHeight,
    };
  });
  expect(sizes.detail, name).toBe(0);
  expect(sizes.top, name).toBe(0);
  if (sizes.height === 800) expect(sizes.panel, name).toBe(0);
}

async function photoCard(page: Page, shot: Shot, level: string) {
  await action(page, 'ui-level-' + level);
  await wholeRows(page, false);
  await pinnedDetail(page, 'files');
  const image = page.locator('.image-strip img');
  expect.soft(await image.evaluate(el => el.clientHeight)).toBe(60);
  await shot('photos-' + level);
  await page.locator('[data-project-file="fixture.svg"] [data-action=project-use-in-job]').click();
  await page.locator('[data-use-as=fixture]').click();
  await expect(page.locator('[data-import=size]')).toBeVisible();
  expect.soft(await image.isVisible()).toBe(false);
  await pinnedDetail(page, 'files');
  await shot('photo-import-' + level);
  await action(page, 'import-cancel');
  await expect(image).toBeVisible();
}

async function drawing(page: Page, shot: Shot) {
  await tab(page, 'files');
  await page.locator('[data-project=file-input]').setInputFiles({
    name: 'fixture.svg', mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200"/></svg>'),
  });
  await page.locator('[data-project-file="fixture.svg"] [data-action=project-use-in-job]').click();
  await shot('use-menu-simple');
  await page.locator('[data-use-as=fixture]').click();
  await expect(page.locator('[data-import=size]')).toBeVisible();
  await shot('import-simple');
  await action(page, 'import-cancel');
  const cover = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    const pen = canvas.getContext('2d')!;
    pen.fillStyle = '#bb8156'; pen.fillRect(0, 0, 300, 150);
    pen.fillStyle = '#55321b'; pen.font = '28px sans-serif';
    pen.fillText('Workshop', 85, 86);
    return canvas.toDataURL().split(',')[1]!;
  });
  await page.locator('[data-project=file-input]').setInputFiles([
    { name: 'finish.nc', mimeType: 'text/plain', buffer: Buffer.from(code) },
    { name: 'plate.png', mimeType: 'image/png', buffer: Buffer.from(cover, 'base64') },
  ]);
  await expect(page.locator('.image-strip img')).toBeVisible();
  await expect(page.locator('.tile-actions')).toHaveCSS('opacity', '1');
  await photoCard(page, shot, 'advanced');
  await photoCard(page, shot, 'simple');
  await action(page, 'ui-level-simple');
  await tab(page, 'overview');
  await expect(page.locator('.project-cut img')).toBeVisible();
  await shot('rich-simple');
}

async function stockDrawing(page: Page, shot: Shot) {
  // A second project can take the open job's stock before it has jobs of its own.
  await action(page, 'project-new');
  await expect(page.locator('.first-drop')).toBeVisible();
  await page.locator('[data-project=file-input]').setInputFiles({
    name: 'name-plate.nc', mimeType: 'text/plain', buffer: Buffer.from(code),
  });
  await expect(page.locator('.cut-name')).toHaveText('name-plate.nc');
  await tab(page, 'setup');
  await action(page, 'project-use-stock');
  await tab(page, 'overview');
  await expect(page.locator('.stock-drawing svg')).toBeVisible();
  for (const level of ['simple', 'advanced']) {
    await action(page, 'ui-level-' + level);
    await fit(page, 'stock-' + level);
    await shot('ready-' + level);
  }
}

async function many(page: Page, shot: Shot) {
  await tab(page, 'files');
  await page.locator('[data-project=file-input]').setInputFiles(Array.from({ length: 14 }, (_, index) => ({
    name: 'part-' + index + '.nc', mimeType: 'text/plain', buffer: Buffer.from(code),
  })));
  await expect(page.locator('[data-project-file="part-13.nc"]')).toBeVisible();
  for (const level of ['simple', 'advanced']) {
    await action(page, 'ui-level-' + level);
    await fit(page, 'files-many-' + level);
    const list = page.locator('.project-files .file-list');
    await list.evaluate(el => { el.scrollTop = 0; });
    await wholeRows(page, true);
    await shot('files-many-' + level);
    await list.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await wholeRows(page, true);
  }
}

for (const theme of ['light', 'dark']) test('Projects fit at 1280 × 800 in ' + theme, async ({ page }) => {
  await ownTools(page);
  const shot = await open(page, theme);
  await firstProject(page, shot);
  await notesAndSetup(page, shot);
  await tab(page, 'overview');
  await menus(page, shot);
  for (const level of ['simple', 'advanced']) {
    await action(page, 'ui-level-' + level);
    for (const name of ['overview', 'files', 'setup', 'notes']) {
      await tab(page, name);
      const state = (name === 'overview' ? 'jobs' : name) + '-' + level;
      await fit(page, state);
      if (level === 'advanced' || name === 'overview') await shot(state);
    }
  }
  await action(page, 'ui-level-simple');
  await drawing(page, shot);
  await tab(page, 'files');
  await action(page, 'project-remove-image');
  await expect(page.locator('[data-project-image]')).toHaveCount(0);
  await many(page, shot);
  await stockDrawing(page, shot);
});

for (const theme of ['light', 'dark']) {
  test('Projects retain a visible warning when storage is refused in ' + theme, async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined }));
    const shot = await open(page, theme);
    await expect(page.locator('[data-project-saved]')).toContainText('refused storage');
    await action(page, 'project-new');
    await expect(page.locator('.first-drop')).toBeVisible();
    await shot('nostore-simple');
    await page.locator('[data-project=zip-input]').setInputFiles({
      name: 'broken.zip', mimeType: 'application/zip', buffer: Buffer.from('missing directory'),
    });
    await expect(page.locator('[data-project-zip=notice]')).toBeVisible();
    await shot('notices-simple');
  });

  test('Projects wait with actions disabled when storage stalls in ' + theme, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(theme => localStorage.setItem('run.theme', theme), theme);
    await page.route('**/api/session', route => route.fulfill({ json: { account: null, signIn: false } }));
    await page.addInitScript(() => {
      const keys = IDBObjectStore.prototype.getAllKeys;
      IDBObjectStore.prototype.getAllKeys = function (...args) {
        if (this.name === 'projects') return Object.create(null) as IDBRequest<IDBValidKey[]>;
        return keys.apply(this, args);
      };
    });
    await page.goto('/');
    await ready(page);
    await projects(page);
    await expect(page.locator('.project-list-head').getByText('Loading projects…')).toBeVisible();
    await expect(page.getByRole('button', { name: 'New project' })).toBeDisabled();
    await page.screenshot({ path: test.info().outputPath('loading-simple-' + theme + '.png') });
  });

  test('Projects keep an account copy available after a failed download in ' + theme, async ({ page, browser, baseURL }) => {
    await stubAccount(page);
    const data = await fakeRecords(page, [setupRecord({ dismissed: true })]);
    await page.goto('/');
    await ready(page);
    await projects(page);
    await action(page, 'project-new');
    await page.locator('[data-project=file-input]').setInputFiles({
      name: 'plate.nc', mimeType: 'text/plain', buffer: Buffer.from(code),
    });
    await expect.poll(() => JSON.stringify(data.ofKind('project'))).toContain('plate.nc');
    const context = await browser.newContext({ ...(baseURL ? { baseURL } : {}), viewport: { width: 1280, height: 800 } });
    const guard = await guardContext(context, baseURL);
    try {
      const other = await context.newPage();
      await other.emulateMedia({ colorScheme: theme === 'dark' ? 'dark' : 'light' });
      await stubFirmwareCatalog(other);
      await stubAccount(other);
      await fakeRecords(other, [...data.records.values()]);
      await other.addInitScript(theme => localStorage.setItem('run.theme', theme), theme);
      await other.goto('/');
      await ready(other);
      await projects(other);
      const card = other.locator('[data-project=account-only]');
      await expect(card).toBeVisible();
      expect(await other.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(theme === 'dark');
      expect(await card.evaluate(el => el.clientHeight)).toBeLessThan(400);
      await other.screenshot({ path: test.info().outputPath('account-simple-' + theme + '.png') });
      await card.getByRole('button', { name: 'Open project' }).click();
      await expect(card).toContainText('The download did not finish');
      const dismiss = other.locator('[data-library-notice]').getByRole('button', { name: 'Dismiss' });
      await expect(dismiss).toBeVisible();
      expect(await dismiss.evaluate(el => getComputedStyle(el).color === getComputedStyle(el).backgroundColor)).toBe(false);
      await other.screenshot({ path: test.info().outputPath('account-error-simple-' + theme + '.png') });
      await guard.assertClean();
    } finally { await context.close(); }
  });
}

for (const theme of ['light', 'dark']) test('Overview fits one, two and many files in ' + theme, async ({ page }) => {
  const shot = await open(page, theme);
  await action(page, 'project-new');
  let count = 0;
  for (const total of [1, 2, 12]) {
    await tab(page, 'files');
    const files = Array.from({ length: total - count }, (_, i) => ({
      name: 'part-' + (count + i) + '.nc', mimeType: 'text/plain', buffer: Buffer.from(code),
    }));
    await page.locator('[data-project=file-input]').setInputFiles(files);
    await expect(page.locator('.file-list .file-row')).toHaveCount(total);
    count = total;
    for (const height of [800, 700]) {
      await page.setViewportSize({ width: 1280, height });
      for (const name of ['files', 'overview']) {
        await tab(page, name);
        await pinnedDetail(page, name);
        if (name === 'overview') await shot('overview-' + height + '-' + count);
      }
    }
  }
});
