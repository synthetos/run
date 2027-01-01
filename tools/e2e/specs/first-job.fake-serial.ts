import { expect, test } from './fixtures.ts';
import { connect, next, open, step } from './wizardPage.ts';
import type { Page } from '@playwright/test';

async function demo(page: Page, skipFirmware = false) {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { worker } = await open(page);
  await next(page).click();
  await page.locator('.wizard-select select').selectOption('shapeoko');
  await connect(worker);
  await next(page).click();
  await expect(step(page, 3)).toContainText('450.08');
  await expect(step(page, 3).locator('[data-action=wizard-update]')).toBeVisible();
  await expect(step(page, 3)).toContainText('450.08 is ready; this board has 450.07.');
  if (skipFirmware) await page.locator('[data-action=wizard-skip]').click();
  else await next(page).click();
  await page.locator('input[name="wizard-homing"][value="none"]').check();
  await next(page).click();
  await next(page).click();
  await next(page).click();
  await expect(step(page, 7)).toBeVisible();
  await next(page).click();
  await expect(page.locator('[data-job-step=check]')).toContainText('File checked');
  await expect(page.getByRole('button', { name: 'X+', exact: true, includeHidden: true }).first()).toBeEnabled();
  await expect(page.locator('[data-region=position]')).toContainText('X, Y and Z not homed');
  return worker;
}

for (const theme of ['light', 'dark'] as const) {
  test('Set work zero first absorbs repeated keys until deliberate Tab in ' + theme, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    const worker = await demo(page);
    const zeroWrites = () => worker.evaluate(() => {
      type Entry = { kind: string; data: Uint8Array };
      type Port = { endpoint: { transcript: { entries(): Entry[] } } };
      const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: Port[] } }).__RUN_FAKE_SERIAL__;
      return registry.ports[0]!.endpoint.transcript.entries()
        .filter(e => e.kind === 'host-write').map(e => String.fromCharCode(...e.data)).filter(line => /G10 *L20/i.test(line));
    });
    await expect(page.locator('[data-region=firmware-offer]')).toHaveCount(0);
    await page.locator('[data-job-step=run]').click();
    await page.locator('[data-job=confirm-start-box]').check();
    await page.locator('[data-action=start-job]').click();
    await page.locator('[data-action=travel-zero]').press('Enter');
    await expect(page.locator('[data-safety=C41]')).toHaveCount(0);
    const position = page.locator('[data-region=position]');
    const zero = page.getByRole('button', { name: 'Set X, Y and Z work zero here', exact: true });
    await expect(page.locator('[data-region=position]:focus-within')).toBeVisible();
    await page.keyboard.press('Enter');
    await page.keyboard.down('Enter');
    await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await page.keyboard.press('Space');
    await page.keyboard.press('Space');
    expect(await zeroWrites()).toEqual([]);
    await expect(position).toBeFocused();
    await expect(zero).toBeInViewport({ ratio: 1 });
    await expect(zero).toHaveCSS('outline-style', 'solid');
    await expect(zero).toHaveCSS('outline-width', '2px');
    await expect(page.getByRole('button', { name: 'Go to X, Y and Z zero', exact: true })).not.toHaveCSS('outline-style', 'solid');
    await page.keyboard.press('Tab');
    await expect(zero).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(zeroWrites).toHaveLength(1);
  });
}

test('a skipped optional firmware offer stays dismissed through Done', async ({ page }) => {
  await demo(page, true);
  await expect(page.locator('.wizard')).toHaveCount(0);
  await expect(page.locator('[data-region=firmware-offer]')).toHaveCount(0);
});

test('no limit switches keeps homing setup out of the matching Job controls', async ({ page }) => {
  await demo(page);
  await expect(page.locator('[data-region=home-quick]')).toBeAttached();
  await expect(page.locator('[data-action=homing-setup]')).toHaveCount(0);
});

test('no limit switches: Run offers Set machine zero and leaves out the comparison it cannot make', async ({ page }) => {
  await demo(page);
  await page.locator('[data-job-step=run]').click();
  const position = page.locator('[data-ready-item="position"]');
  await expect(position.locator('[data-ready-summary="position"]')).toHaveText('Machine zero not set.');
  await expect(position.locator('button')).toHaveText(['Set machine zero']);
  await expect(page.locator('[data-job=steps]')).not.toContainText('Not homed');
  await expect(page.locator('[data-job=steps]')).not.toContainText('Can’t compare');
  await expect(page.locator('[data-ready-item="zero"]')).toHaveCount(0);
  await position.locator('[data-action="ready-machine-zero"]').click();
  await page.locator('[data-job=steps] [data-safety="C26"]').getByRole('button', { name: 'Set machine position' }).click();
  await expect(page.locator('[data-ready-summary="position"]')).toHaveText('Set by hand.');
  await expect(page.locator('[data-ready-item="zero"]')).toHaveCount(1);
});

test('Done opens File and the demo keeps its declared zero through Check and Run', async ({ page }) => {
  await demo(page);
  await expect(page.locator('[data-job-step=file]')).toHaveAttribute('aria-current', 'step');
  await page.locator('[data-job-step=zero]').click();
  await expect(page.locator('[data-place=file-zero]')).toBeVisible();
  await expect(page.locator('[data-place=file-zero]')).toContainText('front-left corner, top');
  await page.locator('[data-job-step=check]').click();
  await expect(page.locator('[data-job-step=zero]')).toContainText('front left · top');
  await page.locator('[data-job-step=run]').click();
  await page.locator('[data-job=confirm-start-box]').check();
  await page.locator('[data-action=start-job]').click();
  await expect(page.locator('[data-action=travel-zero]')).toBeVisible();
  // Machine zero is not set, so the zero cannot be held against the plan: nothing is said about it.
  await expect(page.locator('[data-safety=C41]').first()).not.toContainText('where you planned it');
  // The main button stands on the right, Cancel on the left; Start anyway is there but does not lead.
  await expect(page.locator('[data-safety=C41] .motion-confirm-actions button')).toHaveText(['Cancel', 'Start anyway', 'Set work zero first']);
  await expect(page.locator('[data-safety=C41] button.primary')).toHaveText('Set work zero first');
  await page.locator('[data-safety=C41] summary').click();
  await expect(page.locator('[data-full=C31]')).toContainText('front-left corner of the top of the stock');
  await expect(page.locator('[data-full=C31]')).toBeVisible();
});
