import { expect, test } from './fixtures.ts';

test('phone project files give the name and date room above the actions at both levels', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await page.locator('[data-region=rail] [data-view=projects]').click();
  const projects = page.locator('[data-screen=projects]');
  await projects.locator('[data-action=project-new]').click();
  await page.locator('[data-project-tab=files]').click();
  await projects.locator('[data-project=file-input]').setInputFiles({
    name: 'plate.nc', mimeType: 'text/plain', buffer: Buffer.from('G21 G90\nG0 X12 Y8\nM2\n'),
  });
  const row = projects.locator('[data-project-file="plate.nc"]');
  await expect(row).toBeVisible();
  for (const level of ['simple', 'advanced']) {
    await page.locator(`[data-action=ui-level-${level}]`).click();
    const name = row.locator('.file-name strong');
    const meta = row.locator('.file-name small').first();
    await expect(name).toHaveText('plate.nc');
    expect(await name.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(meta).toContainText('21 B · added');
    expect(await meta.evaluate(el => el.getClientRects().length)).toBe(1);
    const info = (await row.locator('.file-name').boundingBox())!;
    const actions = (await row.locator('.row-actions').boundingBox())!;
    expect(actions.y).toBeGreaterThanOrEqual(info.y + info.height);
    expect(await row.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
});

test('create project, load demo, close it, open project G-code from Projects, then reverse the order', async ({ page }, testInfo) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  const job = page.locator('[data-screen="job"]');
  const projects = page.locator('[data-screen="projects"]');
  const rail = page.locator('[data-region="rail"]');
  await rail.locator('[data-view="projects"]').click();
  await projects.locator('[data-action="project-new"]').click();
  await page.locator('[data-project-tab=files]').click();
  await projects.locator('[data-project="file-input"]').setInputFiles({ name: 'plate.nc', mimeType: 'text/plain', buffer: Buffer.from('G21 G90\nG0 X12 Y8\nM2\n') });
  await expect(projects.locator('[data-project-file="plate.nc"]')).toBeVisible();
  await rail.locator('[data-view="job"]').click();
  await job.locator('[data-job-step="file"]').click();
  await job.locator('[data-sample="test-square"]').click();
  await expect(job.locator('[data-preview="file-name"]')).toHaveText('test-square.nc');
  await job.locator('[data-action="job-close"]').click();
  await expect(job.locator('[data-preview="file-name"]')).toHaveText('none');
  // Project files open as the job from the Projects view (spec §7: the Job page carries no Files drawer).
  const openInRun = projects.locator('[data-project-file="plate.nc"] [data-action="project-open-in-run"]');
  await rail.locator('[data-view="projects"]').click();
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('project-files.png') });
  await openInRun.click();
  await expect(job).toBeVisible();
  await expect(job.locator('[data-preview="file-name"]')).toHaveText('plate.nc');
  await job.locator('[data-job-step="file"]').click();
  await job.locator('[data-action="job-close"]').click();
  await job.locator('[data-job-step="file"]').click(); // Close job goes back to step 1; the samples are offered at step 1.
  await job.locator('[data-sample="test-square"]').click();
  await expect(job.locator('[data-preview="file-name"]')).toHaveText('test-square.nc');
  // Switching directly also works; closing first is optional.
  await rail.locator('[data-view="projects"]').click();
  await openInRun.click();
  await expect(job.locator('[data-preview="file-name"]')).toHaveText('plate.nc');
  await rail.locator('[data-view="projects"]').click();
  await expect(projects.locator('[data-project-file="plate.nc"]')).toBeVisible();
  await expect(projects.locator('[data-project-job]')).toHaveCount(1);
});

test('a project opens over the demo, closes without deleting files, and reopens its saved job', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  const job = page.locator('[data-screen="job"]');
  const projects = page.locator('[data-screen="projects"]');
  // Projects live in the left-hand Projects section (spec §7); the Job page has no Open project button.
  const openProject = page.locator('[data-region="rail"] [data-view="projects"]');
  await job.locator('[data-job-step="file"]').click();
  await job.locator('[data-sample="test-square"]').click();
  await expect(job.locator('[data-preview="file-name"]')).toHaveText('test-square.nc');
  await openProject.click();
  await projects.locator('[data-action="project-new"]').click();
  await page.locator('[data-project-tab=files]').click();
  await projects.locator('[data-project="file-input"]').setInputFiles({ name: 'bracket.cnc', mimeType: 'text/plain', buffer: Buffer.from('G21 G90\nG0 X12 Y8\nM2\n') });
  await expect(projects.locator('[data-project-file="bracket.cnc"] [data-action=project-open-in-run]')).toBeVisible();
  await page.locator('[data-action=ui-level-advanced]').click();
  await expect(projects.locator('[data-project-file="bracket.cnc"] [data-project="file-role"]')).toHaveValue('gcode');
  await page.locator('[data-project-tab=overview]').click();
  const open = projects.locator('[data-action="project-open"]');
  await expect(open).toBeEnabled();
  await expect(open).toBeInViewport();
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('project-open-1280.png') });
  await open.click();
  await expect(job.locator('[data-preview="file-name"]')).toHaveText('bracket.cnc');
  await expect(job.locator('[data-job="project"]')).toContainText('Project 1');
  await job.locator('[data-job-step="file"]').click();
  await job.locator('[data-action="job-close"]').click();
  await expect(job.locator('[data-preview="file-name"]')).toHaveText('none');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect(job.locator('[data-preview="file-name"]')).toHaveText('none');
  await job.locator('[data-job-step="run"]').click();
  await expect(job.locator('[data-action="start-job"]')).toBeDisabled();
  await openProject.click();
  await page.locator('[data-project-tab=files]').click();
  await expect(projects.locator('[data-project-file="bracket.cnc"]')).toBeVisible();
  await expect(projects.locator('[data-project-job]')).toHaveCount(1);
  await page.locator('[data-project-tab=overview]').click();
  await open.click();
  await expect(job.locator('[data-preview="file-name"]')).toHaveText('bracket.cnc');
  await openProject.click();
  await expect(projects.locator('[data-project-job]')).toHaveCount(1);
  // Previously saved .cnc uploads were classified as Other. They remain openable.
  await page.locator('[data-project-tab=files]').click();
  await projects.locator('[data-project-file="bracket.cnc"] [data-project="file-role"]').selectOption('other');
  await expect(projects.locator('[data-project-file="bracket.cnc"] [data-action="project-open-in-run"]')).toBeVisible();
  await projects.locator('[data-project="file-input"]').setInputFiles({ name: 'second.nc', mimeType: 'text/plain', buffer: Buffer.from('G21 G90\nG0 X24 Y16\nM2\n') });
  await page.locator('[data-project-tab=overview]').click();
  const picker = projects.locator('[data-project="open-file"]');
  await expect(picker.locator('option')).toHaveCount(2);
  await picker.selectOption({ label: 'second.nc' });
  await open.click();
  await expect(job.locator('[data-preview="file-name"]')).toHaveText('second.nc');
  await openProject.click();
  await picker.selectOption({ label: 'bracket.cnc' });
  await page.setViewportSize({ width: 390, height: 844 });
  await open.scrollIntoViewIfNeeded();
  await expect(open).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth), JSON.stringify({ viewport: page.viewportSize() })).toBeLessThanOrEqual(390);
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('project-open-390.png') });
  await open.click();
  await expect(job.locator('[data-preview="file-name"]')).toHaveText('bracket.cnc');
});

test('opening project G-code applies recorded Hardwood and asks before replacing an existing plan', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  const rail = page.locator('[data-region="rail"]');
  const projects = page.locator('[data-screen="projects"]');
  const job = page.locator('[data-screen="job"]');
  await job.locator('[data-job-step="file"]').click();
  await job.locator('[data-sample="test-square"]').click();
  await expect(job.locator('[data-preview="file-name"]')).toHaveText('test-square.nc');
  await rail.locator('[data-view="projects"]').click();
  await projects.locator('[data-action="project-new"]').click();
  await projects.locator('[data-project="file-input"]').setInputFiles({ name: 'hardwood.nc', mimeType: 'text/plain', buffer: Buffer.from('G21 G90\nG0 X12 Y8\nM2\n') });
  await page.locator('[data-project-tab=setup]').click();
  await projects.getByLabel('Material', { exact: true }).selectOption('builtin.hardwood');
  await projects.locator('[data-action="project-use-stock"]').click();
  await page.locator('[data-project-tab=overview]').click();
  await projects.locator('[data-action="project-open"]').click();
  const choice = page.getByRole('alertdialog', { name: 'Choose the setup' });
  await expect(choice).toContainText('Hardwood');
  await expect(choice.getByRole('button', { name: "Use the project's setup" })).toBeFocused();
  await choice.getByRole('button', { name: "Use the project's setup" }).click();
  await expect(job.locator('[data-preview="file-name"]')).toHaveText('hardwood.nc');
  await job.locator('[data-job-step="stock"]').click();
  await expect(job.locator('[data-setup-section="stock"]').getByRole('combobox')).toHaveValue('builtin.hardwood');
  await job.locator('[data-setup-section="stock"]').getByRole('combobox').scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('project-hardwood.png') });
  await job.getByRole('tab', { name: /^Notes/ }).click();
  await expect(job.locator('[data-notes="list"]')).toContainText('From project Project 1: Hardwood (oak, maple), Block 200 × 140 × 6.35 mm.');
  await page.screenshot({ path: testInfo.outputPath('project-setup-note.png') });
});

for (const theme of ['light', 'dark'] as const) {
  test('project tabs keep notes, links and file rows mounted in ' + theme, async ({ page }, info) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
    await page.locator('[data-region=rail] [data-view=projects]').click();
    await page.locator('[data-action=project-new]').click();
    const tab = (name: string) => page.locator('[data-project-tab=' + name + ']');
    await expect(tab('overview')).toHaveAttribute('aria-selected', 'true');
    await page.screenshot({ animations: 'disabled', path: info.outputPath('fresh-' + theme + '.png') });
    const picker = page.waitForEvent('filechooser');
    await page.locator('[data-project=first-files]').click();
    await (await picker).setFiles({
      name: 'plate.nc', mimeType: 'text/plain', buffer: Buffer.from('G21 G90\nG0 X12 Y8\nM2\n'),
    });
    await expect(tab('files')).toHaveText('Files1');
    await expect(page.locator('.cut-name')).toHaveText('plate.nc');
    await expect(tab('overview')).toHaveAttribute('aria-selected', 'true');
    await tab('notes').click();
    await page.locator('[data-action=project-edit-description]').click();
    const notes = page.locator('#project-description');
    const title = page.locator('.link-form input[type=text]');
    await notes.fill('Fixture plate');
    await title.fill('Drawing');
    for (const name of ['overview', 'files', 'setup', 'notes']) {
      await tab(name).click();
      await expect(page.locator('[data-project=detail] [role=tabpanel]')).toHaveCount(4);
      const panel = page.locator('[data-project=detail] [role=tabpanel]:visible');
      await expect(panel).toHaveAttribute('id', 'project-panel-' + name);
      const fit = await panel.evaluate(el => ({
        spare: window.innerHeight - el.firstElementChild!.getBoundingClientRect().bottom,
        scroll: document.documentElement.scrollHeight - window.innerHeight,
      }));
      expect(fit.scroll).toBeLessThanOrEqual(0);
      expect(fit.spare).toBeGreaterThanOrEqual(20);
      await info.attach(name, { body: JSON.stringify(fit), contentType: 'application/json' });
      await page.screenshot({ animations: 'disabled', path: info.outputPath('tabs-' + theme + '-' + name + '.png') });
    }
    await expect(notes).toHaveValue('Fixture plate');
    await expect(title).toHaveValue('Drawing');
  });
}
