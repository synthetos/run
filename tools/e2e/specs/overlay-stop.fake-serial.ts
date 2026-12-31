import { withBounds } from './layoutEvidence.ts';
import { delayedLogout } from './logoutFixture.ts';
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { fakeRecords, setupRecord, stubAccount } from './accountRecords.ts';
import { machineWorker, request } from './machineWorker.ts';
import { PORT, open as openJob, start, session, zigzag } from './jobFlow.ts';
import { connect } from './wizardPage.ts';
import { NEWEST_BUILD } from './firmwareCatalogFixture.ts';

async function pending(page: Page) {
  await page.route('**/api/records/project/**', route => route.fulfill({ status: 503, json: { error: 'unavailable' } }));
  await page.locator('[data-region="rail"] [data-view="projects"]').click();
  await page.locator('[data-action="project-new"]').click();
  await expect(page.locator('[data-library-notice]')).toBeVisible();
  await page.locator('[data-region="rail"] [data-view="settings"]').click();
  await page.locator('[data-screen="settings"] [data-action="sign-out"]').click();
  return '#pending-title';
}

async function review(page: Page) {
  await page.locator('[data-region="rail"] [data-view="settings"]').click();
  const file = { format: 'run-library', formatVersion: 1, exportedAt: new Date().toISOString(),
    machines: [], tools: [], materials: [], forks: [] };
  await page.locator('[data-screen="settings"] input[accept*="application/json"]').setInputFiles({
    name: 'library.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)),
  });
  return '#library-review';
}

async function material(page: Page, worker: Worker) {
  await connect(worker, NEWEST_BUILD);
  await page.locator('[data-region="rail"] [data-view="library"]').click();
  await page.locator('#library-tab-materials').click();
  await page.locator('[data-action="new-material"]').click();
  return '[data-action="close-material"]';
}

async function browserWork(page: Page, worker: Worker) {
  await connect(worker, NEWEST_BUILD);
  await page.locator('.account-button').click();
  await page.getByRole('button', { name: 'Work in this browser', exact: true }).last().click();
  return '#work-title';
}

async function banner(_page: Page, worker: Worker) {
  expect(await request(worker, { v: 3, kind: 'open', port: PORT, previousSessionEnded: true })).toMatchObject({ ok: true });
  return '.banner-modal [data-region="unknown-exits"]';
}

async function firmware(page: Page, worker: Worker) {
  await page.removeLocatorHandler(page.locator('[data-action="firmware-offer-later"]'));
  await connect(worker, { fb: 450.01, fv: 0.97, hv: 8, layout: 10002 });
  return '[data-region="firmware-offer"]';
}

async function beforeConnect(page: Page) {
  await page.locator('[data-region="strip-connection"] [data-action="connect"]').click();
  return '[data-entry="refused"]';
}

// C1 is the only synthetic dialog. The local advisory refuses Connect before C1. Exercise the checklist's CSS
// at its real host using the strip bottom computed by connect.ts:stripDialog.
async function checklistLayout(page: Page) {
  await page.locator('[data-region="strip-connection"]').evaluate(host => {
    const wrap = document.createElement('div');
    wrap.className = 'dialog-wrap strip-dialog';
    const bottom = host.closest('.statebar')!.getBoundingClientRect().bottom;
    wrap.style.setProperty('--strip-bottom', Math.round(bottom) + 'px');
    const dialog = document.createElement('div');
    dialog.className = 'dialog';
    dialog.textContent = 'Before you connect';
    wrap.append(dialog);
    host.append(wrap);
  });
  return '.strip-dialog';
}

async function coolantHelp(page: Page, worker: Worker) {
  await connect(worker, NEWEST_BUILD);
  await page.getByRole('button', { name: 'What the coolant button sends' }).hover();
  return '#coolant-help';
}

async function report(page: Page, worker: Worker) {
  await connect(worker, NEWEST_BUILD);
  await page.locator('.account-button').click();
  await page.locator('#account-menu [data-action="report-problem"]').click();
  return '[data-region="report"]';
}

async function accountMenu(page: Page, worker: Worker) {
  await connect(worker, NEWEST_BUILD);
  await page.locator('.account-button').click();
  return '#account-menu';
}

// Setup and the tool editor have dedicated fake-serial specs.
for (const width of [1280, 390]) {
  test.describe('overlay at ' + width, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 800 } });
    test('the sign-in gate locks the disconnected shell', async ({ page }) => {
      await page.route('**/api/session', route => route.fulfill({ json: { account: null, signIn: true } }));
      await page.goto('/');
      await expect(page.locator('[data-gate="sign-in"]')).toBeVisible();
      await expect(page.locator('.app')).toHaveAttribute('inert', '');
      await expect(page.locator('.stop-button.pause')).toBeDisabled();
      await expect(page.locator('[data-action="stop-job"]')).toBeDisabled();
    });
    for (const show of [material, browserWork, banner, firmware, beforeConnect, checklistLayout, pending, review, coolantHelp, report, delayedLogout, accountMenu]) {
      test(show.name + ' leaves the stop controls clear', async ({ page }) => {
        await stubAccount(page);
        await fakeRecords(page, [setupRecord({ dismissed: true })]);
        const worker = await machineWorker(page);
        const overlay = page.locator(await show(page, worker));
        await expect(overlay).toBeVisible();
        for (const selector of ['.stop-button.pause', '[data-action="stop-job"]']) {
          const button = page.locator('[data-region="machine-strip"] ' + selector);
          await expect(button).toBeVisible();
          await expect.poll(() => button.evaluate(blocker)).toBeNull();
        }
      });
    }
  });
}

function writes(worker: Worker): Promise<string[]> {
  return worker.evaluate(() => {
    type Entry = { kind: string; data: Uint8Array };
    type Port = { endpoint: { transcript: { entries(): Entry[] } } };
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: Port[] } }).__RUN_FAKE_SERIAL__;
    return (registry.ports[0]?.endpoint.transcript.entries() ?? [])
      .filter(e => e.kind === 'host-write').map(e => String.fromCharCode(...e.data));
  });
}

async function openOverlay(page: Page, worker: Worker, which: string) {
  if (which === 'banner') {
    await expect(page.locator(await banner(page, worker))).toBeVisible();
    return page.locator('.banner-modal');
  }
  await connect(worker, NEWEST_BUILD);
  await page.locator('[data-action="ui-level-advanced"]').click();
  if (which === 'ConfirmCard') {
    await page.locator('[data-tab="zero"]').click();
    await page.getByRole('button', { name: 'Go to X, Y and Z zero' }).click();
    return page.locator('.confirm-modal:has([data-safety="C25"])');
  }
  await expect.poll(async () => (await session(worker)).reports.phase).toBe('done');
  await openJob(page, zigzag(60));
  await start(page);
  await expect.poll(async () => (await session(worker)).job?.acked ?? 0, { timeout: 20_000 }).toBeGreaterThan(5);
  await page.locator('[data-region="rail"] [data-view="library"]').click();
  await page.locator('#library-tab-tools').click();
  await page.locator('[data-action="add-tool"]').click();
  return page.locator('.tool-modal-wrap');
}

for (const which of ['banner', 'ConfirmCard', 'tool editor']) {
  test(which + ' follows a growing strip and passes both presses to the fake board', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const worker = await machineWorker(page);
    const overlay = await openOverlay(page, worker, which);
    await expect(overlay).toBeVisible();
    const strip = page.locator('.statebar');
    const edge = () => strip.evaluate(el => el.getBoundingClientRect().bottom);
    const original = await edge();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(edge).toBeGreaterThan(original);
    for (const action of ['Pause', 'Stop job']) {
      await expect(overlay).toBeVisible();
      // The initial offset replies can replace the keyed C25 card during the measurement.
      await expect.poll(async () => {
        const box = await overlay.boundingBox();
        return box === null ? Infinity : Math.abs(box.y - await edge());
      }).toBeLessThanOrEqual(0.5).catch(withBounds(overlay, strip));
      const button = strip.locator(action === 'Pause' ? '.stop-button.pause' : '[data-action="stop-job"]');
      const from = (await writes(worker)).length;
      await button.click({ timeout: 3000 });
      await expect.poll(async () => (await writes(worker)).slice(from)).toContain('!');
      if (action === 'Pause' && which === 'tool editor') await expect(strip.locator('[data-state="held"]')).toBeVisible();
      if (action === 'Stop job') await expect.poll(async () => (await writes(worker)).slice(from)).toContain('M5\n');
    }
  });
}

function blocker(el: HTMLElement | SVGElement) {
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return el.contains(hit) ? null : {
    button: el.textContent, hit: hit?.tagName, overlay: hit?.closest('.dialog-wrap, .account-menu')?.className,
    stripBottom: el.closest('.statebar')?.getBoundingClientRect().bottom,
    overlayTop: hit?.closest('.dialog-wrap, .account-menu')?.getBoundingClientRect().top,
  };
}
