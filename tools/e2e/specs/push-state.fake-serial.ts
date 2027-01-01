/**
 * Push-driven state, homing, offsets and the ways out of "state unknown" in the built app (fake-serial TEST build,
 * loopback: motion and the report configuration are on; the signed bench channel approves the simulated
 * edge-next board). Amendment 2026-11-02; SAFETY H64-H69; T-S101-T-S106 end to end:
 *
 * - connect: the full state read, the status report list written once (W35 in the Connect card), the heartbeat
 *   turned on, and then nothing written while idle;
 * - homing from the Home tab (C4, G28.2 for the configured axes only), and IDLE_HOMED;
 * - the UNKNOWN banner after a reconnect: "I've checked the machine", and "Home machine";
 * - offsets: G55 (C29), Set work zero in G55 (G10 L20 P2), a temporary offset (G92, C27) and its clear (G92.1, C28).
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { open, phase, press, settled, startQuestion } from './jobFlow.ts';
import { machineWorker, motion, request } from './machineWorker.ts';
import { openPoweredBoard } from './poweredBoard.ts';

const PORT = { usbVendorId: 0x0403, usbProductId: 0x6015, grantIndex: 0 } as const;

/** Homing switches at the maximum end of X and Z, with a short travel so homing takes about a second. */
const HOMING_EEPROM = { __layout: 10003, xsx: 1, xsv: 1500, xtm: 20, zsx: 1, zsv: 1500, ztm: 10 };

interface Session {
  readonly base: string;
  readonly overlays: readonly string[];
  readonly live: { readonly xyzAt?: number; readonly coor?: number; readonly home?: number; readonly srList?: readonly string[] };
  readonly reports: { readonly phase: string; readonly heartbeatMs: number | null };
  readonly motion: unknown;
}

async function session(worker: Worker): Promise<Session> {
  return ((await request(worker, { v: 3, kind: 'status' })) as { status: { session: Session } }).status.session;
}

function writes(worker: Worker): Promise<string[]> {
  return worker.evaluate(() => {
    interface Entry {
      readonly kind: string;
      readonly data: Uint8Array;
    }
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: { endpoint: { transcript: { entries(): readonly Entry[] } } }[] } }).__RUN_FAKE_SERIAL__;
    return (registry?.ports.at(-1)?.endpoint.transcript.entries() ?? []).filter((e) => e.kind === 'host-write').map((e) => String.fromCharCode(...e.data));
  });
}

/** Sets the options of the next simulated board (test build only). */
async function nextBoard(worker: Worker, options: Record<string, unknown>): Promise<void> {
  await worker.evaluate((o) => {
    const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: unknown[]; next?: unknown } };
    scope.__RUN_FAKE_SERIAL__ ??= { ports: [] };
    scope.__RUN_FAKE_SERIAL__.next = o;
  }, options);
}

async function connect(page: Page, options: { readonly board?: Record<string, unknown>; readonly unknown?: boolean } = {}): Promise<Worker> {
  await page.setViewportSize({ width: 1440, height: 900 });
  const worker = await machineWorker(page);
  if (options.board !== undefined) await nextBoard(worker, options.board);
  // X still homed: a board that did not restart, so "Position is right" is an answer.
  if (options.unknown === true && options.board === undefined) await openPoweredBoard(worker, [], { homed: ['x'] }, true);
  else expect(await request(worker, { v: 3, kind: 'open', port: PORT, ...(options.unknown === true ? { previousSessionEnded: true } : {}) })).toMatchObject({ ok: true });
  // These specs drive the Advanced pane (tabs); Simple is the default (OD-13).
  await page.locator('[data-action="ui-level-advanced"]').click();
  await expect.poll(async () => (await session(worker)).reports.phase, { timeout: 10_000 }).toBe('done');
  return worker;
}

async function tab(page: Page, id: 'home' | 'zero'): Promise<void> {
  await page.locator(`[data-tab="${id}"]`).click();
  await expect(page.locator(`#insp-pane-${id}`)).toBeVisible();
}

async function confirm(page: Page, safety: string): Promise<void> {
  const card = page.locator(`.motion-confirm[data-safety="${safety}"]`);
  await expect(card).toBeVisible();
  await card.locator('[data-action="motion-confirm"]').click();
}

test('connect reads the state once, sets the status report list (W35) and the heartbeat, then writes nothing while idle', async ({ page }) => {
  const worker = await connect(page);
  const w = await writes(worker);
  expect(w.filter((x) => x.startsWith('{sr:{'))).toHaveLength(1);
  expect(w).toContain('{"rt":{"hb":1}}\n');
  for (const t of ['mpo', 'pos', 'g92', 'coor', 'spe', 'sv', 'si']) expect(w, t).toContain(`{"${t}":null}\n`);
  const s = await session(worker);
  expect(s.reports.heartbeatMs).toBe(1000);
  expect(s.live.srList).toContain('mpox');
  expect(s.live.srList).toContain('tool'); // OD-34: the active tool is pushed too
  await expect(page.locator('[data-note="reports-sr"][data-safety="W35"]')).toContainText('status reports to include position, spindle, coolant and tool');
  // Wait for the settings read of the page to finish, then nothing polls.
  await page.waitForTimeout(1500);
  const quiet = (await writes(worker)).length;
  await page.waitForTimeout(10_000);
  await expect(page.locator('[data-position="freshness"]')).toHaveClass(/lag-fresh/);
  expect((await writes(worker)).slice(quiet)).toEqual([]);
  expect((await session(worker)).overlays).toEqual([]);
});

test('Home all from the Home tab: C4 names the configured axes, one G28.2, then IDLE_HOMED', async ({ page }) => {
  const worker = await connect(page, { board: { eeprom: HOMING_EEPROM } });
  await tab(page, 'home');
  const homeAll = page.locator('.sec-home button', { hasText: /^Home all$/ });
  await expect(homeAll).toBeEnabled({ timeout: 10_000 });
  await expect(page.locator('[data-home-config="y"]')).toHaveText('none');
  await expect(page.locator('[data-home-config="y"]')).toHaveAttribute('title', 'no switch is set for homing');
  const from = (await writes(worker)).length;
  await homeAll.click();
  await expect(page.locator('.motion-confirm[data-safety="C4"]')).toContainText('Home X and Z? The machine will move each axis toward its homing switch');
  await confirm(page, 'C4');
  await expect(page.locator('[data-home-state="x"]')).toHaveText('yes', { timeout: 15_000 });
  await expect(page.locator('[data-home-state="z"]')).toHaveText('yes');
  // Y has no switch, so the machine is not homed as a whole: IDLE_UNHOMED.
  await expect.poll(async () => (await session(worker)).base, { timeout: 5_000 }).toBe('IDLE_UNHOMED');
  const g = (await writes(worker)).slice(from).filter((x) => x.startsWith('G'));
  expect(g).toEqual(['G28.2 X0 Z0\n']);
});

test('after a reload one question offers its exits: "Position is right" clears it', async ({ page }) => {
  const worker = await connect(page, { unknown: true });
  const banner = page.locator('[data-region="unknown-exits"]');
  await expect(banner).toContainText('Is the position still right?');
  // One click (owner, 2026-11-04): the question is the W6 confirmation.
  await banner.locator('[data-action="unknown-verify"]').click();
  await expect.poll(async () => (await session(worker)).overlays).toEqual([]);
  await expect(banner).toHaveCount(0);
});

for (const theme of ['light', 'dark'] as const) test('Position alone offers Home after Later in ' + theme, async ({ page }) => {
  await page.emulateMedia({ colorScheme: theme });
  const worker = await connect(page, { unknown: true, board: { eeprom: { ...HOMING_EEPROM, aam: 0, ysx: 1, ysv: 1500, ytm: 20 } } });
  await page.setViewportSize({ width: 1280, height: 800 });
  const banner = page.locator('[data-region="unknown-exits"]');
  // No answer that trusts the position is left, so the question is a statement and its way out is Later (WK-10).
  await expect(banner).toContainText('Position not verified');
  await expect(banner.locator('[data-action="unknown-verify"]')).toHaveCount(0);
  await expect(banner.locator('[data-action="unknown-later"]')).toHaveText('Later');
  await expect(banner.locator('[data-action="unknown-position"]')).toHaveCount(0);
  const folder = process.env['CAPTURE_HOME'];
  if (folder) await page.screenshot({ path: folder + '/' + theme + '.png' });
  await expect(banner.locator('[data-action="unknown-home"]')).toHaveCount(0);
  await banner.locator('[data-action="unknown-later"]').click();
  const home = page.locator('[data-position="unknown"]').getByRole('button', { name: /^Home all configured axes/ });
  await expect(home).toBeEnabled();
  if (folder) await page.screenshot({ path: folder + '/position-' + theme + '.png' });
  await home.click();
  await confirm(page, 'C4');
  await expect.poll(async () => (await session(worker)).base, { timeout: 15_000 }).toBe('IDLE_HOMED');
  expect((await session(worker)).overlays).toEqual([]);
  expect((await writes(worker)).filter((x) => x.startsWith('G28.2'))).toEqual(['G28.2 X0 Y0 Z0\n']);
});

test('offsets: G55, Set work zero saved in G55, a temporary offset and its clear, each sent directly and read back', async ({ page }) => {
  const worker = await connect(page);
  await tab(page, 'zero');
  await page.locator('.sec-zero [data-machine-control="offset"]', { hasText: /^G55$/ }).click();
  await expect(page.locator('[data-safety="C29"]')).toHaveCount(0);
  await expect.poll(async () => (await session(worker)).live.coor).toBe(2);
  await expect(page.locator('.sec-zero')).toContainText('G10 L20, saved on the controller');
  await expect(page.locator('.sec-zero [data-offsets="system"]')).toHaveText('G55');
  await page.getByRole('button', { name: 'Set work zero for X here, saved in G55' }).click();
  await expect(page.locator('[data-safety="C16"]')).toHaveCount(0);
  await expect.poll(async () => (await writes(worker)).includes('G10 L20 P2 X0\n')).toBe(true);
  await expect.poll(async () => (await writes(worker)).includes('{"g55":null}\n')).toBe(true);
  await expect.poll(async () => (await session(worker)).motion).toBeNull();
  // G10 invalidates the position. The direct worker request must wait for the same read as the pad.
  await expect.poll(async () => (await session(worker)).live.xyzAt).toBeDefined();
  // Move Y off zero so the temporary offset is not 0.
  expect(await motion(worker, { op: 'jog', axes: { y: 1 }, distanceMm: 2, feed: 1000 })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).base, { timeout: 10_000 }).toBe('IDLE_UNHOMED');
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Temporary offset: Y reads 0 here' }).click();
  await expect(page.locator('[data-safety="C27"]')).toHaveCount(0);
  await expect.poll(async () => (await writes(worker)).includes('G92 Y0\n')).toBe(true);
  await expect.poll(async () => (await writes(worker)).includes('{"g92":null}\n')).toBe(true);
  await expect(page.locator('[data-offsets="temporary"]')).toContainText('in force, not saved');
  await page.getByRole('button', { name: 'Clear the temporary offset (G92.1)' }).click();
  await expect(page.locator('[data-safety="C28"]')).toHaveCount(0);
  await expect.poll(async () => (await writes(worker)).includes('G92.1\n')).toBe(true);
});

test('stock M30 clears the temporary offset and returns to the default work system on every run', async ({ page }) => {
  const worker = await connect(page);
  await tab(page, 'zero');
  await page.locator('.sec-zero [data-machine-control="offset"]', { hasText: /^G56$/ }).click();
  const system = page.locator('[data-offsets="system"]');
  await expect(system).toHaveText('G56');
  await open(page, 'G21 G90\nG0 X5 Y5\nG1 X10 F800\nM30');

  async function checkStart(expected: string) {
    const tick = page.locator('[data-job="confirm-start-box"]');
    if (await tick.count()) await (await settled(tick)).check();
    await press(page.locator('[data-action="start-job"]'));
    const { words, go } = startQuestion(page);
    await expect(words).toContainText(expected);
    const before = (await writes(worker)).length;
    await press(go);
    await expect.poll(async () => (await writes(worker)).slice(before).some(line => line.includes('M30'))).toBe(true);
    await expect.poll(() => phase(worker), { timeout: 15000 }).toBe('done');
    await expect.poll(async () => (await session(worker)).live.coor).toBe(1);
    await expect(system).toHaveText('G54');
  }

  await checkStart('G56');
  await page.getByRole('button', { name: 'Temporary offset: Y reads 0 here' }).click();
  await expect(page.locator('[data-position="g92"]')).toHaveText('G92 on');
  await page.locator('[data-action="run-again"]').click();
  await checkStart('G54 with G92');
  await expect(page.locator('[data-position="g92"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Clear the temporary offset (G92.1)' })).toBeDisabled();
});

for (const note of ['zero', 'scene/'] as const) {
  test(`Home in ${note} notes only opens the controls even with C4 answered`, async ({ page }) => {
    const worker = await connect(page, { board: { eeprom: HOMING_EEPROM } });
    await tab(page, 'home');
    await page.locator('.sec-home button', { hasText: /^Home all$/ }).click();
    await confirm(page, 'C4');
    await expect(page.locator('[data-home-state="z"]')).toHaveText('yes', { timeout: 15_000 });
    await page.locator('[data-tab="jog"]').click();
    await open(page, 'G21 G90\nG0 X1\nM30\n');
    await expect.poll(() => phase(worker)).toBe('ready');
    await page.locator('[data-tab="notes"]').click();
    const home = page.locator(`[data-note^="${note}"]`).getByRole('button', { name: 'Home', exact: true });
    await expect(home).toBeVisible();
    const before = (await writes(worker)).length;
    await home.click();
    await expect(page.locator('#insp-pane-home')).toBeVisible();
    await expect(page.locator('.motion-confirm')).toHaveCount(0);
    await expect(page.locator('.sec-home button', { hasText: /^Home all$/ })).toBeEnabled();
    expect((await writes(worker)).slice(before)).toEqual([]);
  });
}
