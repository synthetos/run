/**
 * The Position panel when the machine controls are blocked (owner, 2026-11-09), in the built app (fake-serial TEST
 * build):
 *
 * - a board whose build is not on the approved list (READ_ONLY): one card says why, with the build, and "Update
 *   firmware" opens Board → Firmware; jog, home, zero and go-to-zero are not drawn at all;
 * - after a reconnect (UNKNOWN): a sentence and a real "I've checked the machine" button, which clears it, and then
 *   the controls are there;
 * - a normal board: no card, one plain status line, and the X, Y and Z actions on its row.
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { machineWorker, request } from './machineWorker.ts';
import { PORT, session } from './jobFlow.ts';
import { openPoweredBoard } from './poweredBoard.ts';

async function connect(page: Page, options: { readonly board?: Record<string, unknown>; readonly unknown?: boolean; readonly level?: 'simple' | 'advanced' } = {}): Promise<Worker> {
  await page.setViewportSize({ width: 1280, height: 720 });
  const worker = await machineWorker(page);
  if (options.board !== undefined) {
    await worker.evaluate((o) => {
      const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: unknown[]; next?: unknown } };
      scope.__RUN_FAKE_SERIAL__ ??= { ports: [] };
      scope.__RUN_FAKE_SERIAL__.next = o;
    }, options.board);
  }
  // X still homed: a board that did not restart, so "Position is right" is an answer.
  if (options.unknown === true && options.board === undefined) await openPoweredBoard(worker, [], { homed: ['x'] }, true);
  else expect(await request(worker, { v: 3, kind: 'open', port: PORT, ...(options.unknown === true ? { previousSessionEnded: true } : {}) })).toMatchObject({ ok: true });
  if (options.level === 'advanced') await page.locator('[data-action="ui-level-advanced"]').click();
  // A read-only board configures no reports: wait for the classification instead.
  await expect.poll(async () => { const s = await session(worker); return s.reports.phase === 'done' || s.overlays.includes('READ_ONLY'); }, { timeout: 10_000 }).toBe(true);
  return worker;
}

const inspector = (page: Page) => page.locator('.run-inspector');

for (const level of ['simple', 'advanced'] as const) {
  test(`${level}: a build that is not approved gets one card with the way out, and no controls that cannot work`, async ({ page }) => {
    const worker = await connect(page, { board: { build: { fb: 449.01, fv: 0.97, hv: 8, layout: 10002 } }, level });
    expect((await session(worker)).overlays).toContain('READ_ONLY');
    const card = page.locator('[data-region="position"] [data-region="control-block"]');
    await expect(card).toHaveAttribute('data-block', 'not-approved');
    // Owner 150: the state in two words and one short line; the long reason sits behind the card's "?".
    await expect(card).toContainText('Update required');
    await expect(card).toContainText('449.01 is read only in Run. Install 450.08.');
    for (const sel of ['[data-jog="panel"]', '[data-machine-control="zero"]', '[data-machine-control="jog"]', '.sec-home', '[data-region="home-quick"]', '#insp-tab-jog']) {
      await expect(inspector(page).locator(sel), sel).toHaveCount(0);
    }
    await expect(page.locator('[data-position="gate"]')).toHaveCount(0);
    await expect(page.getByText('Where these numbers come from')).toHaveCount(0);
    await card.locator('[data-action="block-update"]').click();
    await expect(page.locator('[data-screen="board"]')).toBeVisible();
    await expect(page.locator('[data-board-tab="firmware"]')).toHaveAttribute('aria-selected', 'true');
  });
}

test('after a reload: one question on connect, "Position is right" clears UNKNOWN, and the controls come back', async ({ page }) => {
  const worker = await connect(page, { unknown: true });
  const card = page.locator('[data-region="unknown-exits"]');
  await expect(card).toContainText('Is the position still right?');
  await expect(inspector(page).locator('[data-jog="panel"]')).toHaveCount(0);
  // Not sure puts it off; the Position panel's Check… brings it back.
  await card.locator('[data-action="unknown-later"]').click();
  await expect(card).toHaveCount(0);
  await page.locator('[data-region="position"] [data-action="unknown-ask"]').click();
  await card.getByRole('button', { name: 'Position is right' }).click();
  await expect.poll(async () => (await session(worker)).overlays).toEqual([]);
  await expect(card).toHaveCount(0);
  await expect(inspector(page).locator('[data-jog="panel"]')).toHaveCount(1);
  await expect(inspector(page).locator('[data-machine-control="zero"]').first()).toBeEnabled();
});

test('a normal board: no card, one plain status line, and the X, Y and Z actions on its row', async ({ page }) => {
  await connect(page, { level: 'advanced' });
  await expect(page.locator('[data-region="control-block"]')).toHaveCount(0);
  const status = page.locator('[data-region="position"] [data-position="status"]');
  await expect(status).toBeVisible();
  // The words of the line, without the W34 help that opens from "Not homed".
  const words = await status.evaluate((el) => {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('.help-copy').forEach((n) => n.remove());
    return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
  });
  expect(words).toBe('G54 · X, Y and Z not homed · Tool T0');
  await expect(status.locator('[data-position="homing"] .help-copy')).toHaveAttribute('data-safety', 'W34');
  const row = page.locator('[data-region="position"] .pos-status-row');
  await expect(row.getByRole('button', { name: 'Set X, Y and Z work zero here' })).toBeEnabled();
  // The all-axes buttons line up with the per-axis buttons' column.
  const perAxis = await page.locator('[data-position-axis="x"] .dro-actions').boundingBox();
  const all = await row.locator('.dro-actions').boundingBox();
  expect(Math.abs((perAxis?.x ?? 0) + (perAxis?.width ?? 0) - ((all?.x ?? 0) + (all?.width ?? 0))), JSON.stringify({ perAxis, all })).toBeLessThan(1);
});

for (const later of [false, true]) test('limit hit: verify the fault, check the machine and clear without reconnecting' + (later ? ' after Later' : ''), async ({ page }) => {
  const worker = await connect(page, { unknown: later });
  if (later) await page.locator('[data-action="unknown-later"]').click();
  await worker.evaluate(() => {
    const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__: { devices: { injectLimitSwitch(input: number): void }[] } };
    scope.__RUN_FAKE_SERIAL__.devices.at(-1)!.injectLimitSwitch(2);
  });
  const reason = 'X max limit hit (input 2).';
  await expect(page.locator('[data-block="fault"]')).toContainText(reason);
  await page.getByRole('alertdialog').getByRole('button', { name: 'Acknowledge fault' }).click();
  await expect(page.locator('[data-region="unknown-exits"]')).toContainText(reason);
  await expect.soft(page.locator('[data-region="unknown-exits"]')).not.toContainText('The last session ended');
  await page.locator('[data-action="unknown-verify"]').click();
  await expect(page.locator('[data-block="alarm"]')).toContainText(reason);
  const alarm = page.getByRole('alertdialog');
  await expect(alarm).toContainText(reason);
  const clear = alarm.getByRole('button', { name: 'Clear alarm' });
  await expect(clear).toHaveAttribute('data-machine-control', 'clear-alarm');
  await clear.click();
  await expect.poll(async () => (await session(worker)).base).toBe('IDLE_UNHOMED');
});

test('Later leaves Home and Set machine zero reachable, and 450.07 confirms hand placement without global home', async ({ page }) => {
  const worker = await connect(page, { unknown: true, board: { build: { fb: 450.07, fv: 0.97, hv: 8, layout: 10003 } } });
  await page.locator('[data-action="unknown-later"]').click();
  const panel = inspector(page).locator('[data-region="home-quick"]');
  await expect(panel.getByRole('button', { name: /Home all configured axes/ })).toBeVisible();
  await panel.getByRole('button', { name: 'Set machine zero here, without homing' }).click();
  await panel.locator('[data-safety="C26"] [data-action="motion-confirm"]').click();
  await expect.poll(async () => (await session(worker)).overlays).toEqual([]);
  await expect.poll(async () => (await session(worker)).live?.home).toBe(0);
  await expect(inspector(page).locator('[data-home="note"]')).toContainText('position read back');
});
