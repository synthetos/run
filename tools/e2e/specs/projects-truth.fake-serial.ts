import type { Page } from '@playwright/test';
import { test, expect } from './fixtures.ts';
import { fakeRecords, setupRecord, stubAccount } from './accountRecords.ts';

const action = (p: Page, name: string) => p.locator(`[data-action="project-${name}"]`);
const note = (p: Page) => p.locator('[data-project=file-note]');
async function open(p: Page) {
  await p.goto('/');
  await p.locator('[data-action=ui-level-advanced]').click();
  await p.locator('[data-region=rail] [data-view=projects]').click();
  await expect(p.locator('[data-project-saved]')).toHaveText('Saved to your account');
}
async function upload(p: Page, code = 'G0 X12\nM2\n') {
  await p.locator('[data-project-tab=files]').click();
  await p.locator('[data-project=file-input]').setInputFiles({ name: 'part.nc', mimeType: 'text/plain', buffer: Buffer.from(code) });
  await expect(note(p)).toBeVisible();
}

test('another tab cannot clear a file note by focusing it, or overwrite a concurrent edit', async ({ page, context }) => {
  await stubAccount(context);
  const db = await fakeRecords(context, [setupRecord({ dismissed: true })]);
  await open(page);
  await action(page, 'new').click();
  await upload(page);
  await expect.poll(() => db.files.size).toBe(1);
  const b = await context.newPage();
  await open(b);
  await b.locator('[data-project-tab=files]').click();
  await expect(note(b)).toHaveValue('');
  await note(page).fill('Keep v2 only');
  await note(page).press('Tab');
  await expect(note(b)).toHaveValue('Keep v2 only');
  // Other tabs can see the browser queue before the account acknowledges it.
  const head = () => db.ofKind('project')[0]!;
  await expect.poll(() => head().content).toMatchObject({ files: [{ note: 'Keep v2 only' }] });
  const rev = head().rev;
  await note(b).focus();
  await note(b).press('Tab');
  await note(b).fill('Draft');
  await note(page).fill('Keep v3');
  await note(page).press('Tab');
  await expect.poll(() => db.ofKind('project')[0]!.rev).toBe(rev + 1);
  await note(b).press('Tab');
  await expect(b.locator('.file-row [role=alert]')).toContainText('changed');
  await expect(note(b)).toHaveValue('Draft');
  await expect(b.locator('[data-project-saved]')).toHaveText('Unsaved changes');
  await note(b).press('Escape');
  await expect(note(b)).toHaveValue('Keep v3');
  await open(page);
  await page.locator('[data-project-tab=files]').click();
  await expect(note(page)).toHaveValue('Keep v3');
});

test('open G-code loses its project claim on removal, same-name replacement and project deletion', async ({ page }) => {
  await stubAccount(page);
  await fakeRecords(page, [setupRecord({ dismissed: true })]);
  await open(page);
  await action(page, 'new').click();
  await upload(page);
  const view = (name: string) => page.locator(`[data-region=rail] [data-view=${name}]`).click();
  const job = page.locator('[data-screen=job]');
  await page.locator('[data-project-tab=overview]').click();
  await action(page, 'open').click();
  await expect(job).toContainText('In project');
  await view('projects');
  await page.locator('[data-project-tab=files]').click();
  await action(page, 'remove-file').click();
  await expect(note(page)).toHaveCount(0);
  await upload(page, 'G0 X55\nM2\n');
  await view('job');
  await expect(job).toContainText('That file is no longer in the project.');
  await expect(job).not.toContainText(/File checked|In project/);
  await view('projects');
  await page.locator('[data-project-tab=overview]').click();
  await action(page, 'open').click();
  await expect(job).toContainText('In project');
  await view('projects');
  await page.getByRole('button', { name: 'Project menu' }).click();
  await action(page, 'delete').click();
  await action(page, 'confirm-delete').click();
  await expect(action(page, 'open')).toHaveCount(0);
  await view('job');
  await expect(job).toContainText('That project no longer exists.');
  await expect(job).not.toContainText(/File checked|In project/);
});

test('description drafts stay with their projects until saved or cancelled', async ({ page }) => {
  await stubAccount(page);
  await fakeRecords(page, [setupRecord({ dismissed: true })]);
  await open(page);
  const saved = page.locator('[data-project-saved]');
  const editor = page.locator('#project-description');
  for (const text of ['Bracket draft', 'Plate draft']) {
    await action(page, 'new').click();
    await page.locator('[data-project-tab=notes]').click();
    await action(page, 'edit-description').click();
    await editor.fill(text);
    await expect(saved).toHaveText('Unsaved changes');
  }
  await page.locator('[data-project-row="Project 1"]').click();
  await expect(editor).toHaveValue('Bracket draft');
  await action(page, 'save-description').click();
  await expect(editor).toHaveCount(0);
  await expect(saved).toHaveText('Unsaved changes');
  await page.locator('[data-project-row="Project 2"]').click();
  await expect(editor).toHaveValue('Plate draft');
  await action(page, 'cancel-description').click();
  await expect(saved).toHaveText('Saved to your account');
});
