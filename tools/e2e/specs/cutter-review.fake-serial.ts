import { expect, test } from './fixtures.ts';
import { machineWorker, request } from './machineWorker.ts';
import { PORT, session } from './jobFlow.ts';

test('Library changes recalculate T8 clearance without reopening the file', async ({ page }) => {
  const worker = await machineWorker(page);
  await request(worker, { v: 3, kind: 'open', port: PORT });
  await expect.poll(() => session(worker)).toMatchObject({ reports: { phase: 'done' } });
  const step = (id: string) => page.locator('[data-job-step=' + id + ']').click();
  const nav = (id: string) => page.locator('[data-region=rail] [data-view=' + id + ']').click();
  const summary = page.locator('[data-preview=summary]');
  await step('file');
  await page.locator('[data-region=job] [data-preview=file]').setInputFiles({
    name: 'eight.nc', mimeType: 'text/plain', buffer: Buffer.from('G21 G90\nT8 M6\nS12000 M3\nG0 Z5\nG1 X7 F150\nM5\nM30\n'),
  });
  await step('check');
  await summary.getByRole('button', { name: 'Library', exact: true }).click();
  await page.locator('[data-tool-field=diameter]').fill('6.35');
  await page.locator('[data-action=save-tool]').click();
  await nav('job');
  await step('check');
  await expect(summary).not.toContainText('3.2 mm past');
  await expect(page.locator('[data-job-step=zero]')).toContainText('Cut past the edge');
  await step('zero');
  await expect(page.locator('[data-job-panel=zero]')).toContainText('3.2 mm past');
  await nav('library');
  await page.locator('#library-tab-tools').click();
  await page.locator('[data-tool-row="8"] .row-link').click();
  await page.locator('[data-action=tool-delete]').click();
  await expect(page.locator(".tool-modal").getByRole("button", { name: "Cancel", exact: true })).toHaveCount(1);
  await page.locator('[data-action=tool-delete-confirm]').click();
  await nav('job');
  await step('check');
  await expect(summary).toContainText('T8 is not in the Library');
  await expect(summary).not.toContainText('To spare');
  await expect(summary).not.toContainText(/File check passed|mm past|0.0 mm at/);
  await expect(page.locator('[data-job-step=check]')).toContainText('T8 is not in the Library');
  await step('zero');
  await expect(page.locator('.job-work-panel')).toContainText('to the tool’s centre');
  await step('run');
  await expect(page.locator('.job-work-panel')).toContainText('T8 is not in the Library');
});

test('a missing cutter cannot hide a centre path outside the stock', async ({ page }) => {
  const worker = await machineWorker(page);
  await request(worker, { v: 3, kind: 'open', port: PORT });
  await expect.poll(() => session(worker)).toMatchObject({ reports: { phase: 'done' } });
  await page.locator('[data-job-step=file]').click();
  await page.locator('[data-region=job] [data-preview=file]').setInputFiles({
    name: 'long.nc', mimeType: 'text/plain', buffer: Buffer.from('G21 G90\nT8 M6\nS12000 M3\nG0 Z5\nG1 X350 F150\nM5\nM30\n'),
  });
  await page.locator('[data-job-step=check]').click();
  const summary = page.locator('[data-preview=summary]');
  await expect(summary).toContainText('T8 is not in the Library');
  await expect(summary).not.toContainText('mm past');
  await expect(summary).not.toContainText('To spare');
  const zero = page.locator('[data-job-step=zero]');
  await expect(zero).toContainText('Cut past the edge');
  await zero.click();
  await expect(page.locator('[data-job-panel=zero]')).toContainText('The cut is 350 mm wide. The stock is 200.');
  await page.locator('[data-job-step=run]').click();
  await page.locator('.job-work-panel').getByRole('button', { name: 'Library', exact: true }).click();
  await expect(page.locator('#library-tab-tools')).toHaveAttribute('aria-selected', 'true');
});
