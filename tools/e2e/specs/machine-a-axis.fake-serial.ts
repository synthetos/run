import { expect, test } from './fixtures.ts';
import { PORT, session } from './jobFlow.ts';
import { machineWorker, request } from './machineWorker.ts';

for (const theme of ['dark', 'light'] as const) {
  for (const width of [1280, 390]) {
    test(`offline A selection requires an explicit board, ${theme} ${width}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      await page.addInitScript(() => {
        const profile = {
          id: 'router', name: 'My router', templateId: 'custom', drive: 'any',
          travel: { x: 300, y: 300, z: 80 }, spindle: '', createdAt: '2026-12-30T00:00:00.000Z',
        };
        localStorage.setItem('run.ws.machines', JSON.stringify({ v: 1, value: [profile] }));
        localStorage.setItem('run.ws.machine-selected', JSON.stringify({ v: 1, value: profile.id }));
      });
      const worker = await machineWorker(page);
      const library = page.locator('[data-region=rail] [data-view=library]').first();
      const job = page.locator('[data-region=rail] [data-view=job]').first();
      const edit = page.locator('.my-machine').getByRole('button', { name: 'Edit', exact: true });
      const axis = page.getByRole('checkbox', { name: 'This machine has an A axis' });
      const bind = page.getByRole('button', { name: 'Use this board' });
      await library.click();
      await edit.click();
      await expect(axis).not.toBeChecked();
      await axis.check();
      await expect(bind).toHaveCount(0);
      expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
      await expect.poll(() => session(worker), { timeout: 10_000 }).toMatchObject({ rotaryAvailable: false, reports: { phase: 'done' } });
      await expect(bind).toBeEnabled();
      await bind.scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const shots = process.env['RUN_AXIS_SHOTS'];
      if (shots) await page.screenshot({ path: `${shots}/${theme}-${width}.png` });
      await bind.click();
      await page.locator('.my-machine').getByRole('button', { name: 'Done', exact: true }).click();
      await expect(bind).toHaveCount(0);
      for (const enabled of [true, false]) {
        await expect.poll(() => session(worker)).toMatchObject({ rotaryAvailable: enabled });
        await page.locator('#mach-tab-settings').click();
        await expect(page.locator('.guided-settings .segmented').filter({ hasText: 'Probe' })).toHaveCount(enabled ? 8 : 6);
        await job.click();
        await expect(page.locator('[data-position-axis=a]')).toHaveCount(enabled ? 1 : 0);
        if (!enabled) break;
        await library.click();
        await page.locator('#mach-tab-mine').click();
        await edit.click();
        await axis.uncheck();
      }
    });
  }
}
