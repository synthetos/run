/**
 * The setup wizard (docs/superpowers/specs/2026-11-16-first-run-design.md §6) in the built app against the fake
 * serial board: it opens for a signed-in account with no machine once the records are read, walks the seven steps,
 * writes the setup record as it goes, makes the demo project and ends on the Job page with it open. The firmware
 * `needed` state is the simulated unapproved board (firmware-offer.fake-serial.ts). RUN_SCREENSHOTS=1 writes the
 * walkthrough pictures to docs/design/screenshots/setup-wizard/.
 */
import { withBounds } from './layoutEvidence.ts';
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { connect as connectJob, open as openJob, phase, session, start, zigzag } from './jobFlow.ts';
import { request } from './machineWorker.ts';
import { fakeRecords, setupRecord, stubAccount } from './accountRecords.ts';
import { base, connect as connectBoard, next, open, shot as shotIn, step, wizard } from './wizardPage.ts';

const SHOT_DIR = new URL('../../../docs/design/screenshots/setup-wizard/', import.meta.url).pathname;
const NEEDED = { fb: 450.00, fv: 0.97, hv: 8, layout: 10002 } as const;

const shot = (page: Page, name: string): Promise<void> => shotIn(page, SHOT_DIR, name);
const connect = (_page: Page, worker: Parameters<typeof connectBoard>[0], build?: Record<string, unknown>): Promise<void> => connectBoard(worker, build);

const MACHINE = { id: 'm-1', name: 'Bench', templateId: 'custom', drive: 'any', travel: { x: 300, y: 300, z: 80 }, spindle: '', createdAt: '2026-11-18T00:00:00.000Z' };
const machineRecord = () => ({ id: 'm-1', kind: 'machine' as const, rev: 1, archivedAt: null, content: MACHINE, sha256: 'a'.repeat(64) });

test('opens for a signed-in account with no machine once the records are read; not with a machine; not when dismissed', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  await expect(wizard(page).getByRole('heading', { name: 'Welcome to Run' })).toBeVisible();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await stubAccount(page);
  await fakeRecords(page, [machineRecord()]);
  await page.goto('/');
  await expect(page.locator('[data-shell="workspace"][data-level]')).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.locator('[data-wizard-step]')).toHaveCount(0);
  await expect(page.locator('[inert]')).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await stubAccount(page);
  await fakeRecords(page, [setupRecord({ dismissed: true, step: 4 })]);
  await page.goto('/');
  await page.waitForTimeout(1500);
  await expect(page.locator('[data-wizard-step]')).toHaveCount(0);
});

test('walks all seven steps with the fake board, saves the setup record as it goes and opens the demo on the Job page', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  const { account, worker } = await open(page);
  // 1 Welcome: focus starts on the heading; nothing to skip.
  await expect(page.locator('#wizard-title')).toBeFocused();
  await expect(page.locator('[data-action="wizard-skip"]')).toHaveCount(0);
  await shot(page, 'step-1-light-1280');
  await next(page).click();
  // 2 Your machine: a template, a name, the bed, then the board.
  await expect(step(page, 2)).toBeVisible();
  await page.locator('.wizard .wizard-select select').selectOption('shapeoko');
  await page.locator('.wizard .wizard-name input').fill('Shapeoko on the bench');
  await connect(page, worker);
  await expect(page.locator('[data-wizard="board"]')).toContainText('Connected · TinyG v8', { timeout: 15_000 });
  await shot(page, 'step-2-light-1280');
  await next(page).click();
  await expect(step(page, 3)).toBeVisible();
  await expect.poll(() => account.ofKind('machine').length, { timeout: 10_000 }).toBe(1);
  const machine = account.ofKind('machine')[0]?.content as { name: string; boardId?: string; bed?: { width: number } };
  expect(machine.name).toBe('Shapeoko on the bench');
  expect(machine.bed?.width).toBe(425);
  expect(typeof machine.boardId).toBe('string');
  // 3 Firmware: the simulated board runs 450.07, the list names 450.08: available, skippable.
  await expect(page.locator('[data-firmware-step="text"]')).toHaveText('450.08 is ready; this board has 450.07.', { timeout: 15_000 });
  await expect(page.locator('[data-action="wizard-skip"]')).toBeVisible();
  await shot(page, 'step-3-light-1280');
  await next(page).click();
  // 4 Homing: a choice, written as made; the existing Home controls.
  await expect(step(page, 4)).toBeVisible();
  await expect(next(page)).toBeDisabled();
  await page.locator('input[name="wizard-homing"][value="none"]').check();
  const homeQuick = wizard(page).locator('[data-region="home-quick"]');
  await expect(homeQuick).toBeVisible();
  await expect(homeQuick.getByRole('button', { name: /Set machine zero/ })).toBeVisible();
  await expect(homeQuick.locator('[data-action=homing-setup]')).toHaveCount(0);
  await expect(homeQuick.getByRole('button', { name: /^Home all/, includeHidden: true })).toHaveCount(0);
  // And what is wired to the coolant output (owner 152): saved on the machine from step 2.
  await page.locator('input[name="wizard-coolant"][value="flood"]').check();
  await expect.poll(() => (account.ofKind('machine')[0]?.content as { coolant?: string }).coolant, { timeout: 10_000 }).toBe('flood');
  await shot(page, 'step-4-light-1280');
  await next(page).click();
  // 5 Tools (OD-42: no stock): the catalog opens as a whole page, a tool added there brings the step back with it;
  // the tool editor opens on top and closes.
  await expect(step(page, 5)).toBeVisible();
  await expect(wizard(page).locator('[data-action="wizard-add-stock"]')).toHaveCount(0);
  await page.locator('[data-action="wizard-catalog"]').click();
  const catalog = page.locator('.wizard-catalog');
  await expect(catalog.locator('[data-catalog-part="52-280"]')).toBeVisible({ timeout: 15_000 });
  await catalog.locator('[data-catalog-part="52-280"] [data-action="catalog-add"]').click();
  await page.locator('.tool-modal [data-action="save-tool"]').click();
  await expect(catalog).toHaveCount(0);
  await expect(page.locator('[data-wizard="tool"]')).toContainText('6.35 mm end mill');
  await page.locator('[data-action="wizard-create-tool"]').click();
  await expect(page.locator('.tool-modal')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.tool-modal')).toHaveCount(0);
  await shot(page, 'step-5-light-1280');
  await next(page).click();
  // 6 First project: the demo.
  await expect(step(page, 6)).toBeVisible();
  await expect(page.locator('input[name="wizard-project"][value="demo"]')).toBeChecked();
  await shot(page, 'step-6-light-1280');
  await next(page).click();
  // 7 Done, then the Job page with the demo open and the wizard gone for good.
  await expect(step(page, 7)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-wizard="headline"]')).toHaveText('Name plate is open on the Job page');
  await expect(page.locator('.wizard details')).toHaveCount(6);
  await shot(page, 'step-7-light-1280');
  await next(page).click();
  await expect(page.locator('[data-wizard-step]')).toHaveCount(0);
  await expect(page.locator('[inert]')).toHaveCount(0);
  await expect(page.locator('[data-screen="job"] [data-preview="file-name"]')).toHaveText('name-plate.nc');
  await shot(page, 'job-demo-light-1280');
  await expect.poll(() => (account.records.get('setup:setup')?.content as { dismissed: boolean } | undefined)?.dismissed, { timeout: 10_000 }).toBe(true);
  const setup = account.records.get('setup:setup')?.content as { done: number[]; projectId: string | null; homing: string | null; stock: unknown; toolId: string | null };
  expect(setup.done).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(setup.homing).toBe('none');
  // OD-42: the wizard writes no stock; the demo keeps its own 180 × 120 × 6.35 mm block.
  expect(setup.stock).toBeNull();
  const added = account.ofKind('tool').find((r) => (r.content as { partNumber?: string }).partNumber === '52-280');
  expect(setup.toolId).toBe(added?.id);
  expect(setup.projectId).not.toBeNull();
  const projects = account.ofKind('project');
  expect(projects.map((r) => (r.content as { name: string }).name)).toEqual(['Name plate']);
  expect((projects[0]?.content as { setup?: { stockSnapshot?: { width: number } } }).setup?.stockSnapshot?.width).toBe(180);
  expect(projects[0]?.content).toMatchObject({ setup: { tools: [{ id: 'demo.quarter-2f', number: 7 }] } });
  expect(account.ofKind('tool').map((r) => r.id)).toEqual([added?.id]);
});

test('dark: the first and the last step', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  await shot(page, 'step-1-dark-1280');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await stubAccount(page);
  await fakeRecords(page, [setupRecord({ step: 7, done: [1, 2, 3, 4, 5, 6] })]);
  await page.goto('/');
  await expect(step(page, 7)).toBeVisible({ timeout: 15_000 });
  await shot(page, 'step-7-dark-1280');
});

test('step 2 starts with no machine chosen and holds Next until one is picked (first walk, finding 7)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, [setupRecord({ step: 2, done: [1] })], 2);
  const select = page.locator('.wizard .wizard-select select');
  await expect(select).toHaveValue('');
  await expect(page.locator('.wizard .wizard-name input')).toHaveValue('');
  await expect(next(page)).toBeDisabled();
  await select.selectOption('shapeoko');
  await expect(page.locator('.wizard .wizard-name input')).toHaveValue('My Shapeoko');
  await expect(next(page)).toBeEnabled();
});

test('an optional firmware update and the Tools step leave Next the one blue button (first walk, finding 8)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { worker } = await open(page, [setupRecord({ step: 3, done: [1, 2] })], 3);
  await connectBoard(worker);
  const frame = wizard(page);
  await expect(frame.locator('[data-firmware-step="text"]')).toHaveText('450.08 is ready; this board has 450.07.', { timeout: 15_000 });
  // Each fact once: the board line leaves the version to the line below it.
  await expect(frame.locator('[data-wizard="board"]')).toHaveText('Connected · TinyG v8 · SIM-EN-0001');
  await expect(frame.locator('table.wizard-facts')).toHaveCount(0);
  await expect(frame.locator('[data-action="wizard-update"]')).toBeVisible();
  await expect(frame.locator('button.primary')).toHaveCount(1);
  await expect(frame.locator('button.primary')).toHaveAttribute('data-action', 'wizard-next');
  await next(page).click();
  await page.locator('input[name="wizard-homing"][value="none"]').check();
  await next(page).click();
  await expect(step(page, 5)).toBeVisible();
  await expect(frame.locator('[data-action="wizard-catalog"]')).toBeVisible();
  await expect(frame.locator('button.primary')).toHaveCount(1);
  await expect(frame.locator('button.primary')).toHaveAttribute('data-action', 'wizard-next');
});

test('below 1024 px the frame fills the page under the strip, with the dots strip', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 700 });
  await open(page, [setupRecord({ step: 2, done: [1] })], 2);
  const box = await page.locator('.wizard-dialog').boundingBox();
  const top = Math.ceil(await page.locator('[data-region="machine-strip"]').evaluate((el) => el.getBoundingClientRect().bottom));
  await expect(page.locator('[data-region="safety-bar"]')).toHaveCount(0);
  expect(box, JSON.stringify({ box })).toEqual({ x: 0, y: top, width: 960, height: 700 - top });
  await expect(page.locator('.wizard-dot-name')).toHaveText('Machine');
  await shot(page, 'step-2-light-960');
});

test('firmware needed (simulated): no skip, Next held, Update firmware opens Board → Firmware → Update (owner 167)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { worker } = await open(page, [setupRecord({ step: 3, done: [1, 2] })], 3);
  await page.removeLocatorHandler(page.locator('[data-action="firmware-offer-later"]'));
  await connect(page, worker, NEEDED);
  await expect(page.locator('[data-firmware-step="text"]')).toHaveText("Run can't control firmware 450.00. Install 450.08, the newest release Run supports.", { timeout: 15_000 });
  await expect(page.locator('[data-action="wizard-skip"]')).toHaveCount(0);
  await expect(next(page)).toBeDisabled();
  await shot(page, 'step-3-needed-light-1280');
  await page.locator('[data-action="wizard-update"]').click();
  await expect(page.locator('[data-wizard-step]')).toHaveCount(0);
  const row = page.locator('[data-screen="board"] [data-release="tinyg-450.08.hex"]');
  await expect(row).toHaveAttribute('data-release-focus', '');
  // The flash closes the session: back in setup, the step offers no Connect and holds Next and Skip.
  expect(await request(worker, { v: 3, kind: 'close' })).toMatchObject({ ok: true });
  await expect.poll(() => base(worker), { timeout: 10_000 }).toBe('NOT_CONNECTED');
  await page.locator('[data-action="back-to-setup"]').click();
  await expect(step(page, 3)).toBeVisible();
  await expect(page.locator('[data-firmware-step="updating"]')).toBeVisible();
  await expect(page.locator('.wizard [data-region="connect"], .wizard [data-region="firmware-releases"]')).toHaveCount(0);
  await expect(page.locator('[data-action="wizard-skip"]')).toHaveCount(0);
  await expect(next(page)).toBeDisabled();
});

// The local page cannot verify the safety advisory (no environment), so the entry flow answers with its refusal:
// that answer, like the C1 checklist on a hosted page, renders inside the frame and is dismissed from there.
test('step 2 connects from inside the frame: the entry flow’s answer shows in the wizard and is dismissed there', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, [setupRecord({ step: 2, done: [1] })], 2);
  const connect = wizard(page).locator('[data-region="connect"]');
  await connect.locator('[data-action="connect"]').click();
  const refusal = connect.locator('[data-entry="refused"]');
  await expect(refusal.getByRole('alert')).toContainText('safety advisory');
  const frame = await page.locator('.wizard-dialog').boundingBox();
  const box = await refusal.boundingBox();
  expect(box !== null && frame !== null && box.y >= frame.y && box.y + box.height <= frame.y + frame.height).toBe(true);
  await refusal.locator('[data-action="dismiss"]').click();
  await expect(refusal).toHaveCount(0);
  await expect(connect.locator('[data-action="connect"]')).toBeVisible();
  await expect(step(page, 2)).toBeVisible();
});

test('"Run setup again" brings the wizard back for an account that already has a machine', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await stubAccount(page);
  await fakeRecords(page, [machineRecord(), setupRecord({ dismissed: true, step: 7, done: [1, 2, 3, 4, 5, 6, 7] })]);
  await page.goto('/');
  await page.locator('[data-region="rail"] [data-view="settings"]').click();
  await page.locator('[data-action="run-setup-again"]').click();
  await expect(step(page, 1)).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('.app')).toHaveAttribute('inert', '');
});

type Motion = 'job' | 'jog';

async function reopenWhileMoving(page: Page, motion: Motion, width: number): Promise<Worker> {
  await stubAccount(page);
  await fakeRecords(page, [machineRecord(), setupRecord({ dismissed: true, step: 7, done: [1, 2, 3, 4, 5, 6, 7] })]);
  const worker = await connectJob(page);
  if (motion === 'job') {
    await openJob(page, zigzag(60));
    await start(page);
    await expect.poll(async () => (await session(worker)).job?.acked ?? 0, { timeout: 20_000 }).toBeGreaterThan(5);
  } else {
    await page.locator('[data-tab="jog"]').click();
    await page.locator('.sec-jog [aria-label="Step size"] button', { hasText: /^100$/ }).click();
    await page.getByRole('button', { name: 'X+', exact: true }).click();
    await expect.poll(() => base(worker)).toBe('JOGGING');
  }
  await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
  await page.locator('[data-region="rail"] [data-view="settings"]').click();
  await page.locator('[data-action="run-setup-again"]').click();
  await expect(step(page, 1)).toBeVisible();
  await expect(page.locator('#wizard-title')).toBeFocused();
  if (motion === 'job') expect(await phase(worker)).toBe('running');
  else expect(await base(worker)).toBe('JOGGING');
  return worker;
}

async function checkWizardFocus(page: Page, width: number): Promise<void> {
  await page.keyboard.press('Tab');
  await expect(next(page)).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('.statebar [data-action="stop-job"]')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(next(page)).toBeFocused();
  if (width === 1280) {
    // The full-screen layout on a phone has no exposed backdrop.
    await wizard(page).click({ position: { x: 5, y: 5 } });
    await expect(step(page, 1)).toBeVisible();
    await next(page).focus();
  }
}

function stopWrites(worker: Worker): Promise<string[]> {
  return worker.evaluate(() => {
    type Entry = { readonly kind: string; readonly data: Uint8Array };
    type Port = { endpoint: { transcript: { entries(): readonly Entry[] } } };
    const port = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: Port[] } }).__RUN_FAKE_SERIAL__.ports.at(-1);
    if (port === undefined) throw new Error('Missing fake serial port');
    return port.endpoint.transcript.entries()
      .filter(e => e.kind === 'host-write')
      .map(e => String.fromCharCode(...e.data))
      .filter(write => ['!', '%', 'M5\n', 'M9\n', 'G90\n', '~'].includes(write));
  });
}

async function checkWorkspaceLock(page: Page): Promise<void> {
  for (const selector of ['.app > .topbar', '.app > .body', '.app > .footer', '[data-region="strip-connection"]']) {
    expect(await page.locator(selector).evaluate(el => el.closest('[inert]') !== null)).toBe(true);
  }
  const otherButtons = page.locator('.app button:visible:enabled:not([inert], [inert] *, [data-machine-control="stop"])');
  await expect(otherButtons).toHaveCount(0);
}

for (const motion of ['job', 'jog'] as const) {
  for (const width of [1280, 390]) {
    for (const action of ['Pause', 'Stop job', 'Escape'] as const) {
      test(`${action} reaches a running ${motion} while setup is open at ${width}px`, async ({ page }) => {
        test.setTimeout(120_000);
        const worker = await reopenWhileMoving(page, motion, width);
        const strip = page.locator('[data-region="machine-strip"]');
        if (action === 'Escape') await checkWizardFocus(page, width);
        const from = (await stopWrites(worker)).length;
        if (action === 'Escape') await page.keyboard.press('Escape');
        else await strip.locator(action === 'Pause' ? '.stop-button.pause' : '[data-action="stop-job"]').click({ timeout: 3000 });
        const stop = action === 'Stop job';
        if (motion === 'job') await expect.poll(() => phase(worker), { timeout: 15_000 }).toBe(stop ? 'stopped' : 'paused');
        else await expect.poll(() => base(worker), { timeout: 15_000 }).toMatch(stop ? /^IDLE_/ : /^HELD$/);
        // Direct and broadcast requests both feedhold. Job polls may repeat ! until the board holds (job/polls.ts).
        const expected = stop ? /^!{2,}%M5\nM9\nG90\n$/ : /^!{2,}$/;
        await expect.poll(async () => (await stopWrites(worker)).slice(from).join('')).toMatch(expected);
        await expect(step(page, 1)).toBeVisible();
        await checkWorkspaceLock(page);
        const resume = strip.locator('[data-machine-control="resume"]');
        if (!stop) {
          await expect(resume).toBeDisabled();
          await expect(resume).toHaveAttribute('title', 'Close setup to resume');
        }
        await page.locator('[data-action="wizard-close"]').click();
        await expect(wizard(page)).toHaveCount(0);
        await expect(page.locator('.app[inert], .app [inert]')).toHaveCount(0);
        await expect(page.locator('body')).toBeFocused();
        if (!stop) await expect(resume).toBeEnabled();
      });
    }
  }
}

test('resumes on the record step; Close setup dismisses it and Preferences brings it back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { account } = await open(page, [setupRecord({ step: 5, done: [1, 2, 3, 4] })], 5);
  await expect(page.locator('.wizard-steps li[data-mark="done"]')).toHaveCount(4);
  await page.locator('[data-action="wizard-close"]').click();
  await expect(page.locator('[data-wizard-step]')).toHaveCount(0);
  await expect(page.locator('[inert]')).toHaveCount(0);
  await expect.poll(() => (account.records.get('setup:setup')?.content as { dismissed: boolean; step: number } | undefined)?.dismissed, { timeout: 10_000 }).toBe(true);
  expect((account.records.get('setup:setup')?.content as { step: number }).step).toBe(5);
  await page.locator('[data-region="rail"] [data-view="settings"]').click();
  await page.locator('[data-action="run-setup-again"]').click();
  await expect(step(page, 1)).toBeVisible();
});

test('keyboard: focus starts on the heading, Tab reaches the primary and never the workspace', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  await expect(page.locator('#wizard-title')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(next(page)).toBeFocused();
  for (let i = 0; i < 8; i += 1) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.closest('.app') ?? null)).toBeNull();
  }
});

test('keyboard Stop job from setup writes to the port', async ({ page }) => {
  const worker = await reopenWhileMoving(page, 'job', 1280);
  const from = (await stopWrites(worker)).length;
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('.statebar [data-action="stop-job"]')).toBeFocused({ timeout: 1000 });
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('.statebar .stop-button.pause')).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await stopWrites(worker)).slice(from).join('')).toMatch(/^!{2,}%M5\nM9\nG90\n$/);
});

test('setup switches the workspace lock when the fake board connects and disconnects on step 2', async ({ page }) => {
  const { worker } = await open(page, [setupRecord({ step: 2, done: [1] })], 2);
  await connectBoard(worker);
  await expect(page.locator('.app')).not.toHaveAttribute('inert', '');
  await expect(page.locator('.app > .body')).toHaveAttribute('inert', '');
  await page.locator('.statebar .stop-button.pause').click({ trial: true });
  expect(await request(worker, { v: 3, kind: 'close' })).toMatchObject({ ok: true });
  await expect(page.locator('.app')).toHaveAttribute('inert', '');
  await expect(wizard(page)).toBeVisible();
});

for (const [width, height] of [[1280, 800], [1280, 720], [390, 844]] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`setup keeps the stop result exposed at ${width}x${height} in ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await reopenWhileMoving(page, 'job', width);
      await page.setViewportSize({ width, height });
      const dir = process.env['RUN_SCREENSHOTS_DIR'];
      const capture = async (when: string) => {
        if (dir) await page.screenshot({ path: `${dir}/${width}x${height}-${theme}-${when}.png` });
      };
      await capture('before');
      await page.locator('.statebar [data-action="stop-job"]').click();
      const result = page.locator('.stop-outcome');
      await expect(result).toBeVisible();
      await expect(result).not.toBeEmpty();
      await expect.poll(() => result.evaluate(el => {
        const { x, y, width: w, height: h } = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(x + w / 2, y + h / 2));
      }), { timeout: 1200 }).toBe(true);
      await expect(wizard(page)).toBeVisible();
      await expect.poll(async () => {
        const box = (await result.boundingBox())!;
        return (await page.locator('.wizard-dialog').boundingBox())!.y >= box.y + box.height;
      }, { timeout: 1000 }).toBe(true).catch(withBounds(result, page.locator('.wizard-dialog')));
      await page.locator('.wizard-close').click({ trial: true, timeout: 1500 });
      await capture('after');
      const scrim = page.locator('.wizard-root .gate-scrim');
      expect((await scrim.boundingBox())!.y, JSON.stringify({ viewport: page.viewportSize() })).toBeCloseTo(0, 0);
      await expect(page.locator('.strip-disconnect')).toHaveCSS('opacity', '0.5');
    });
  }
}
