import type { Page } from '@playwright/test';
import { selectRotaryProfile } from './rotaryProfile.ts';
import { expect, test } from './fixtures.ts';
import { PORT, session } from './jobFlow.ts';
import { machineWorker, request } from './machineWorker.ts';

async function shot(page: Page, state: string): Promise<void> {
  const shots = process.env['RUN_AXIS_SHOTS'];
  await page.locator('.machine-axes').scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (shots && page.viewportSize()?.width === 1280) await page.screenshot({ path: `${shots}/${state}.png` });
}

for (const theme of ['dark', 'light'] as const) {
  for (const width of [1280, 390]) {
    test(`Add axis binds only a motor reported on the connected board, ${theme} ${width}`, async ({ page }) => {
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
      const add = page.getByRole('button', { name: 'Add axis', exact: true });
      await library.click();
      await edit.click();
      await expect(add).toBeDisabled();
      await expect(page.getByText('Connect your board to add an axis.')).toBeVisible();
      await shot(page, `offline-${theme}-${width}`);
      expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
      await expect.poll(() => session(worker), { timeout: 10_000 }).toMatchObject({ rotaryAvailable: false, reports: { phase: 'done' } });
      await add.click();
      const row = page.locator('[data-axis-choice=a]');
      await expect(row).toContainText('Motor 4');
      await expect(row).not.toContainText('Radius');
      await shot(page, `connected-${theme}-${width}`);
      await row.getByRole('button', { name: 'Add A' }).click();
      await expect(page.getByRole('button', { name: 'Remove A' })).toBeVisible();
      await expect(add).toHaveCount(0);
      await expect(page.locator('.axis-list')).toContainText('A');
      await shot(page, `added-${theme}-${width}`);
      await page.locator('.my-machine').getByRole('button', { name: 'Done', exact: true }).click();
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
        await page.getByRole('button', { name: 'Remove A' }).click();
      }
    });

    if (width === 1280) test(`motor 4 on Y cannot enable A, ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: 800 });
      await selectRotaryProfile(page, 'SIM-EN-0001');
      const worker = await machineWorker(page);
      await worker.evaluate(() => {
        const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: unknown[]; next?: unknown } };
        scope.__RUN_FAKE_SERIAL__ ??= { ports: [] };
        scope.__RUN_FAKE_SERIAL__.next = { eeprom: { __layout: 10002, '4ma': 1 } };
      });
      expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
      await expect.poll(() => session(worker), { timeout: 10_000 }).toMatchObject({ reports: { phase: 'done' } });
      await page.locator('[data-region=rail] [data-view=library]').first().click();
      await page.locator('.my-machine').getByRole('button', { name: 'Edit', exact: true }).click();
      await page.getByRole('button', { name: 'Remove A' }).click();
      await page.getByRole('button', { name: 'Add axis', exact: true }).click();
      const row = page.locator('[data-axis-choice=a]');
      await expect(row).toContainText('No motor mapped');
      await expect(row.getByRole('button')).toBeDisabled();
      await shot(page, `unmapped-${theme}-${width}`);
      await expect.poll(() => session(worker)).toMatchObject({ rotaryAvailable: false });
    });

    test(`replacement board requires explicit rebind and leaves A unhomed, ${theme} ${width}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      await selectRotaryProfile(page, 'FORMER');
      const worker = await machineWorker(page);
      expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
      await expect.poll(() => session(worker), { timeout: 10_000 }).toMatchObject({ rotaryAvailable: false, reports: { phase: 'done' } });
      await page.locator('[data-region=rail] [data-view=library]').first().click();
      await page.locator('.my-machine').getByRole('button', { name: 'Edit', exact: true }).click();
      await expect(page.getByText('A is set up for a different board.')).toBeVisible();
      await shot(page, `swapped-${theme}-${width}`);
      await page.getByRole('button', { name: 'Use this board' }).click();
      await expect.poll(() => session(worker)).toMatchObject({ rotaryAvailable: true, missingSwitchAxes: expect.arrayContaining(['a']) });
      await expect(page.locator('.machine-axes [role=status]')).toHaveCount(0);
    });
  }
}

test('detach, bind again and delete a profile without selecting a replacement', async ({ page }) => {
  await selectRotaryProfile(page, 'FORMER');
  const worker = await machineWorker(page);
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect.poll(() => session(worker), { timeout: 10_000 }).toMatchObject({ reports: { phase: 'done' } });
  await page.locator('[data-region=rail] [data-view=library]').first().click();
  const machine = page.locator('.my-machine');
  const action = (name: string) => machine.getByRole('button', { name, exact: true });
  await action('Edit').click();
  await action('Use this board').click();
  await expect.poll(() => session(worker)).toMatchObject({ rotaryAvailable: true });
  await action('Detach board').click();
  await expect.poll(() => session(worker)).toMatchObject({ rotaryAvailable: false });
  await action('Use this board').click();
  await expect.poll(() => session(worker)).toMatchObject({ rotaryAvailable: true });
  await action('Delete machine…').click();
  await expect(action('Cancel')).toBeFocused();
  await action('Cancel').click();
  await action('Delete machine…').click();
  await action('Delete').click();
  await expect(machine).toContainText('No machine yet');
  await expect.poll(() => session(worker)).toMatchObject({ rotaryAvailable: false });
});
