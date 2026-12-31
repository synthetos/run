import { showWorkspace } from './workspace-navigation.ts';
/**
 * The Job model's first slice in the built app (fake-serial TEST build;
 * FLOW_ANALYSIS §4 steps 1-4): a project's G-code opens as that project's
 * job with its machine and bed, the one scene shows bed, stock and toolpath
 * in Run (3D and Top) and in Setup, a drawing goes into the job through
 * "Use in Job" with its check first, the job reopens intact after a reload,
 * and Projects shows the job.
 *
 * With RUN_SCREENSHOTS_DIR set, screenshots are written there at 1440 px.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

const SHOTS = process.env['RUN_SCREENSHOTS_DIR'];

async function show(page: Page, view: string): Promise<void> {
  await showWorkspace(page, view);
}

// Stock shows the two parts of the fixture top (-65 + 15 = -50 mm).
async function fixtureStack(page: Page) {
  await expect(page.locator('[data-stock-fixture]')).toContainText('Sits on: fixture, 15 mm');
  await expect(page.locator('.stock-panel small').filter({ hasText: 'My X-Carve’s bed, Z -65.00' })).toBeVisible();
}

const GCODE = ['(plate)', 'G21 G90', 'G0 Z5', 'G0 X10 Y10', 'G1 Z-2 F200', 'G1 X150 F600', 'G1 Y90', 'G1 X10', 'G1 Y10', 'G0 Z5', 'M2', ''].join('\n');
const FIXTURE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect x="0" y="0" width="300" height="200"/><circle cx="25" cy="25" r="3"/><circle cx="275" cy="175" r="3"/><text x="1" y="1">plate</text></svg>';

async function importFixture(page: Page, shot: (name: string) => Promise<void>) {
  // Use in Job: the role menu, then the drawing is checked and shown before it is accepted.
  await page.locator('[data-project-tab=files]').click();
  await page.locator('[data-project-file="fixture.svg"] [data-action="project-use-in-job"]').click();
  await expect(page.locator('[data-project-file="fixture.svg"] [role="menu"]')).toBeVisible();
  const end = page.locator('[data-project-file="fixture.svg"] [role=menuitem]').last();
  expect(await end.evaluate(button => {
    const rect = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(rect.left + 10, rect.bottom - 5));
  })).toBe(true);
  await shot('projects-use-in-job');
  await page.locator('[data-project-file="fixture.svg"] [data-use-as="fixture"]').click();
  const card = page.locator('[data-project="import"]');
  await expect(card.locator('[data-import="size"]')).toHaveText('300 × 200 mm');
  await expect(card.locator('[data-import="skipped"]')).toContainText('1 text');
  await card.locator('[data-import="height"]').fill('15');
  await page.locator('[data-project-tab=overview]').click();
  await expect(card).toBeHidden();
  await page.locator('[data-project-tab=files]').click();
  await expect(card.locator('[data-import="height"]')).toHaveValue('15');
  await card.locator('[data-action="import-accept"]').click();
  await expect(page.locator('[data-project="import-result"]')).toContainText('fixture.svg is the fixture');
}

test('a project file opens as the project’s job on a machine bed; the scene, Use in Job and a reload keep it intact', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const shot = async (name: string): Promise<void> => {
    if (SHOTS === undefined) return;
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOTS}/1440-${name}.png` });
  };
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');

  // A machine to plan on (its bed is a placeholder from the travel).
  await show(page, 'machines');
  await page.locator('[data-tab="catalogue"]').click();
  await page.locator('[data-template="xcarve"] [data-action="copy-machine"]').click();
  await expect(page.locator('[data-machine="bed"]')).toHaveAttribute('data-bed', 'placeholder');

  // The project with its G-code and a fixture drawing.
  await show(page, 'projects');
  await page.locator('[data-action="project-new"]').click();
  await page.locator('[data-action="project-rename"]').click();
  await page.locator('[data-project="name-input"]').fill('Mounting plate');
  await page.locator('[data-action="project-save-name"]').click();
  await page.locator('[data-project-tab=files]').click();
  await page.locator('[data-project="file-input"]').setInputFiles([
    { name: 'plate.nc', mimeType: 'text/plain', buffer: Buffer.from(GCODE) },
    { name: 'fixture.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(FIXTURE_SVG) },
  ]);
  await expect(page.locator('[data-project-file="fixture.svg"]')).toBeVisible();
  await page.locator('[data-project-tab=overview]').click();
  await expect(page.locator('[data-project="jobs"]')).toHaveCount(0);

  await importFixture(page, shot);

  // The G-code opens as this project's job, on the selected machine's bed, with the file on it.
  await page.locator('[data-project-file="plate.nc"] [data-action="project-open-in-run"]').click();
  await expect(page.locator('[data-screen="job"]')).toBeVisible();
  await expect(page.locator('[data-preview="file-name"]')).toHaveText('plate.nc', { timeout: 30_000 });
  await page.locator('[data-job-step="check"]').click();
  await expect(page.locator('[data-preview="summary"]')).toBeVisible({ timeout: 30_000 });
  // The top bar is gone (spec §7): the file block names the project, the breadcrumb names the machine, the bed tag says placeholder.
  const machineStep = page.locator('.topbar button.crumb');
  await expect(page.locator('[data-job="project"]')).toHaveText('Mounting plate');
  await expect(machineStep).toContainText('My X-Carve');
  await page.locator('.topbar button.crumb').click();
  await page.locator('#mach-tab-mine').click();
  await page.locator('[data-job-bed] summary').first().click();
  await expect(page.locator('[data-setup="bed"] .tag')).toHaveAttribute('data-bed', 'placeholder');
  await expect(page.locator('[data-setup="bed"] [data-bed="owner"]')).not.toContainText('revision');
  await show(page, 'run');
  // Simple (the default level) says the bed's size, with no "(not measured yet)" (owner, 2026-11-09), and no revision numbers (C3).
  await expect(page.locator('[data-screen="job"] [data-preview="viewer-menu"] [data-scene="bed"]')).toContainText('750 × 750 mm');
  await expect(page.locator('[data-screen="job"] [data-preview="canvas"], [data-screen="job"] [data-preview="svg"]')).toHaveCount(1);
  await shot('run-scene-3d');
  await page.locator('[data-screen="job"] [data-preview="view-top"]').click();
  await shot('run-scene-top');

  // Setup edits the same job and shows the same scene with the path on it.
  await show(page, 'setup');
  // Simple names the job's machine in the breadcrumb, and the viewer's menu gives the bed's size.
  await expect(machineStep).toHaveText('My X-Carve');
  await expect(page.locator('[data-screen="job"] [data-preview="viewer-menu"] [data-scene="bed"]')).toContainText('750 × 750 mm');
  await expect(page.locator('[data-screen="job"] [data-preview="canvas"], [data-screen="job"] [data-preview="svg"]')).toHaveCount(1);
  await page.locator('[aria-controls="job-more-stock"]').click();
  await fixtureStack(page);
  await page.locator('[aria-controls="job-more-stock"]').click();
  await shot('setup-scene');

  // Projects lists the job; it is the open one.
  await show(page, 'projects');
  await page.locator('[data-project-tab=overview]').click();
  await expect(page.locator('[data-project-job="plate"]')).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('[data-project-job="plate"]')).toContainText('bed 750 × 750 mm');
  await expect(page.locator('[data-project-job="plate"]')).not.toContainText('revision');

  // After a reload the job comes back intact: same project, machine, bed and file, without any live fact.
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('[data-preview="file-name"]')).toHaveText('plate.nc', { timeout: 30_000 });
  await expect(page.locator('[data-job="project"]')).toHaveText('Mounting plate');
  await expect(machineStep).toContainText('My X-Carve');
  await show(page, 'setup');
  await page.locator('[data-action="ui-level-advanced"]').click();
  await fixtureStack(page);
  await show(page, 'run');
  await shot('run-reopened-job');
});
