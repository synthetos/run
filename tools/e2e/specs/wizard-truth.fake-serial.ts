import { test, expect } from './fixtures.ts';
import { connect, next, open, pickMachine, step, wizard } from './wizardPage.ts';

for (const occupied of [false, true]) {
  test('demo resolves its own tool on Job with T7 ' + (occupied ? 'occupied' : 'free'), async ({ page }) => {
    const { account } = await open(page);
    const skip = page.locator('[data-action=wizard-skip]');
    await next(page).click();
    await pickMachine(page);
    await next(page).click();
    await skip.click();
    await skip.click();
    if (occupied) {
      await page.locator('[data-action=wizard-catalog]').click();
      await page.locator('[data-catalog-part="52-240"] [data-action=catalog-add]').click();
      // The first own tool is T1.
      await expect(page.locator('.tool-modal [data-tool-field=number]')).toHaveValue('1');
      await page.locator('.tool-modal [data-tool-field=number]').fill('7');
      await page.locator('.tool-modal [data-action=save-tool]').click();
      await expect(page.locator('[data-wizard=tool]')).toContainText('T7');
    }
    await next(page).click();
    await next(page).click();
    await expect(step(page, 7)).toBeVisible();
    await next(page).click();
    // The demo brings its own tools, so a T7 in My tools does not move its end mill.
    await page.locator('[data-action=ui-level-advanced]').click();
    await expect(page.getByText('T7 · 1/4" 2-flute end mill', { exact: true }).first()).toBeVisible();
    await expect.poll(() => [...account.files.values()].some(file => file.toString().includes('T7 M6\n'))).toBe(true);
  });
}

test('a lost board cannot bind a machine or offer its firmware', async ({ page }) => {
  const { account, worker } = await open(page);
  await next(page).click();
  await connect(worker);
  await expect(wizard(page).locator('[data-wizard=board]')).toBeVisible();
  await worker.evaluate(() => {
    const fake = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: { endpoint: { disconnect(reason: string): void } }[] } }).__RUN_FAKE_SERIAL__;
    fake.ports.at(-1)!.endpoint.disconnect('USB pulled');
  });
  await expect(wizard(page)).toContainText('Connection lost');
  await page.locator('.wizard-select select').selectOption('lead');
  await next(page).click();
  await expect(step(page, 3)).toBeVisible();
  await expect(wizard(page)).toContainText('Connection lost');
  await expect(wizard(page).locator('[data-action=wizard-update]')).toHaveCount(0);
  await expect.poll(() => account.ofKind('machine').length).toBe(1);
  expect(account.ofKind('machine')[0]?.content).not.toHaveProperty('boardId');
});

for (const reload of [true, false]) {
  test('Done follows the actual open project after ' + (reload ? 'reload' : 'skipping a repeat setup'), async ({ page }) => {
    await open(page);
    const advance = async () => {
      await next(page).click();
      for (let n = 2; n <= 5; n++) await page.locator('[data-action=wizard-skip]').click();
    };
    await advance();
    await next(page).click();
    const headline = page.locator('[data-wizard=headline]');
    await expect(headline).toHaveText('Name plate is open on the Job page');
    if (reload) {
      await page.reload();
      await expect(step(page, 7)).toBeVisible();
      await expect(headline).toHaveText('No project is open yet');
    } else {
      await next(page).click();
      await page.locator('[data-region=rail] [data-view=settings]').click();
      await page.locator('[data-action=run-setup-again]').click();
      await advance();
      await page.locator('[data-action=wizard-skip]').click();
      await expect(headline).toHaveText('Name plate is open on the Job page');
    }
  });
}

test('keyboard returns to skipped Machine and completed Welcome without completing skipped steps', async ({ page }) => {
  const { account } = await open(page);
  await next(page).click();
  await page.locator('[data-action=wizard-skip]').click();
  await page.locator('[data-action=wizard-skip]').click();
  await expect(step(page, 4)).toBeVisible();
  const rail = wizard(page).getByRole('navigation');
  const machine = rail.getByRole('button', { name: 'Machine', exact: true });
  await expect(page.locator('#wizard-title')).toBeFocused();
  await page.keyboard.press('Shift+Tab'); // The heading wraps to Close.
  await page.keyboard.press('Tab');
  await expect(rail.getByRole('button', { name: 'Welcome' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(machine).toBeFocused();
  await machine.press('Enter');
  await expect(step(page, 2)).toBeVisible();
  await expect(page.locator('#wizard-title')).toBeFocused();
  await expect.poll(() => account.ofKind('setup')[0]?.content).toMatchObject({ step: 2, done: [1] });
  await rail.getByRole('button', { name: 'Welcome' }).press('Space');
  await expect(step(page, 1)).toBeVisible();
});

test('revisiting a completed Project step does not duplicate a named project', async ({ page }) => {
  const { account } = await open(page);
  await next(page).click();
  for (let n = 2; n <= 5; n++) await page.locator('[data-action=wizard-skip]').click();
  await page.check('input[name=wizard-project][value=new]');
  await page.fill('[data-wizard=project-name]', 'Bracket');
  await next(page).click();
  await expect(step(page, 7)).toBeVisible();
  await expect.poll(() => account.ofKind('project').length).toBe(1);
  const projectId = account.ofKind('project')[0]?.id;
  await wizard(page).getByRole('button', { name: 'Project', exact: true }).click();
  await expect(page.locator('[data-wizard=project-name]')).toHaveValue('Bracket');
  await next(page).click();
  await expect(step(page, 7)).toBeVisible();
  await expect.poll(() => account.ofKind('setup')[0]?.content).toMatchObject({ step: 7, projectId });
  expect(account.ofKind('project')).toHaveLength(1);
});

test('a cable pull offers Reconnect without losing the position question', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { worker } = await open(page);
  await next(page).click();
  await connect(worker);
  await worker.evaluate(() => {
    const fake = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: { endpoint: { disconnect(reason: string): void } }[] } }).__RUN_FAKE_SERIAL__;
    fake.ports.at(-1)!.endpoint.disconnect('USB pulled');
  });
  await wizard(page).getByRole('button', { name: 'Reconnect' }).click();
  // Loopback deliberately cannot pass the hosted advisory check.
  await expect(wizard(page)).toContainText('The safety advisory could not be verified');
  await wizard(page).locator('[data-action=dismiss]').click();
  await connect(worker);
  await pickMachine(page);
  await next(page).click();
  await next(page).click();
  await wizard(page).locator('input[name=wizard-homing][value=none]').check();
  for (let i = 4; i <= 7; i++) await next(page).click();
  // The mock port makes a new board for the second connection, as if it had restarted meanwhile: Set position, no "It hasn't moved".
  await expect(page.locator('[data-action=unknown-position]')).toBeVisible();
  await expect(page.locator('[data-action=unknown-verify]')).toHaveCount(0);
  await expect(page.locator('[data-region=unknown-exits]')).toContainText('This page lost its connection to the board');
  await expect(page.locator('[data-region=machine-strip]')).toContainText('Position not verified: this page lost its connection to the board.');
});

test('account controls, Stock link and the settings review fit below the strip', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { worker } = await open(page);
  await next(page).click();
  await connect(worker, { fb: 450.07, fv: 0.97, hv: 8, layout: 10004 });
  await pickMachine(page);
  await next(page).click();
  await next(page).click();
  await wizard(page).locator('input[name=wizard-homing][value=none]').check();
  for (let i = 4; i <= 7; i++) await next(page).click();
  const nav = (view: string) => page.locator('[data-region=rail] [data-view=' + view + ']').click();
  const fits = async (selector: string) => {
    const target = page.locator(selector);
    await expect(target).toBeVisible();
    await expect.poll(() => target.evaluate(e => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
  };
  await page.locator('[data-action=job-close]').click();
  await nav('settings');
  await fits('.settings-view > .scroll-region');
  await nav('projects');
  await page.locator('[data-project-tab=setup]').click();
  await page.locator('[data-action=project-go-stock]').click();
  await expect(page.locator('[data-job-step=stock]')).toHaveAttribute('aria-current', 'step');
  await page.goBack();
  await expect(page.locator('[data-action=project-go-stock]')).toBeVisible();
  await nav('board');
  await page.locator('[data-action=ui-level-advanced]').click();
  await page.locator('[data-board-tab=axes]').click();
  await page.locator('#board-pane-axes [data-subtab=x]').click();
  const feed = page.locator('#board-pane-axes [data-setting-control=xfr] input');
  await feed.fill('700');
  await feed.press('Tab');
  await page.locator('[data-action=review-apply]').click();
  await page.getByRole('button', { name: 'Apply 1 change' }).click();
  await fits('.dialog.apply-confirm');
  await page.locator('[data-action=confirm-apply]').click();
  await expect(page.getByText('Written and read back', { exact: true }).first()).toBeVisible();
  await fits('.axes-tab:visible');
});
