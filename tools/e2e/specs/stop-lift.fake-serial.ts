/**
 * SAFETY §4.4a Safe Z in the built app (fake-serial TEST build): Stop job in a job Run started, then one lift of Z.
 * The product's list of boards that may lift is empty; the simulated 450.09 board is named by the fake port only.
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { open, phase, PORT, session, start, zigzag } from './jobFlow.ts';
import { machineWorker, request } from './machineWorker.ts';

const BOARD = 'SIM-EN-0001';
const SHOTS = process.env['RUN_LIFT_SHOTS'];
const LIFT = /^G53 G0 Z/;
const BUILD = { boardId: BOARD, sha256: 'a'.repeat(64), dialect: 'tinyg-en', fb: 450.09, fbs: null, name: 'lift.hex' } as const;
/** X, Y and Z home at a switch; Z travels from -20 to 5 mm, so Automatic is 4 mm. */
const EEPROM = { __layout: 10003, xam: 1, yam: 1, zam: 1, aam: 0, xsx: 1, xsv: 1500, xtm: 200, ysx: 1, ysv: 1500, ytm: 200, zsn: 0, zsx: 1, zsv: 400, ztn: -20, ztm: 5 };
const DOWN = zigzag(80).replace('G0 X0 Y0', 'G0 X0 Y0 Z-2');

function writes(worker: Worker): Promise<string[]> {
  return worker.evaluate(() => {
    interface Entry { readonly kind: string; readonly data: Uint8Array }
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: { endpoint: { transcript: { entries(): readonly Entry[] } } }[] } }).__RUN_FAKE_SERIAL__;
    return (registry?.ports.at(-1)?.endpoint.transcript.entries() ?? []).filter((e) => e.kind === 'host-write').map((e) => String.fromCharCode(...e.data));
  });
}

const strip = (page: Page) => page.locator('[data-region="machine-strip"]');

async function connected(page: Page, fb: number, more: Partial<typeof EEPROM> = {}): Promise<Worker> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript((boardId) => {
    const profile = { id: 'mill', name: 'My mill', templateId: 'custom', drive: 'any', travel: { x: 300, y: 300, z: 25 }, spindle: '', createdAt: '2026-12-30T00:00:00.000Z', boardId };
    localStorage.setItem('run.ws.machines', JSON.stringify({ v: 1, value: [profile] }));
    localStorage.setItem('run.ws.machine-selected', JSON.stringify({ v: 1, value: profile.id }));
  }, BOARD);
  const worker = await machineWorker(page);
  await worker.evaluate((next) => {
    const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: unknown[]; next?: unknown } };
    scope.__RUN_FAKE_SERIAL__ ??= { ports: [] };
    scope.__RUN_FAKE_SERIAL__.next = next;
  }, { build: { fb, fv: 0.97, hv: 8, layout: 10003 }, eeprom: { ...EEPROM, ...more } });
  const trusted = fb === BUILD.fb ? { trusted: [BUILD] } : {};
  expect(await request(worker, { v: 3, kind: 'open', port: PORT, ...trusted })).toMatchObject({ ok: true });
  await page.locator('[data-action="ui-level-advanced"]').click();
  await expect.poll(async () => (await session(worker)).reports.phase, { timeout: 10_000 }).toBe('done');
  return worker;
}

async function homeZ(worker: Worker): Promise<void> {
  expect(await request(worker, { v: 3, kind: 'read', tokens: ['x', 'y', 'z', 'a'] })).toMatchObject({ ok: true });
  await expect.poll(() => request(worker, { v: 3, kind: 'motion', command: { op: 'home', axes: ['z'] } }), { timeout: 10_000 }).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).live?.home, { timeout: 30_000 }).toBeTruthy();
  await expect.poll(async () => (await session(worker)).base, { timeout: 15_000 }).toMatch(/^IDLE_/);
}

/** Runs the file until it cuts below zero, presses the page's Stop job and returns what the board got from there. */
async function stopWhileCutting(page: Page, worker: Worker): Promise<string[]> {
  await open(page, DOWN);
  await start(page);
  await expect.poll(async () => (await session(worker)).job?.executing?.line ?? 0, { timeout: 20_000 }).toBeGreaterThan(5);
  const from = (await writes(worker)).length;
  await page.locator('[data-machine-control="job-stop"]:visible').first().click();
  await expect.poll(() => phase(worker), { timeout: 15_000 }).toBe('stopped');
  await expect.poll(async () => (await session(worker)).base, { timeout: 15_000 }).toMatch(/^IDLE_/);
  return (await writes(worker)).slice(from);
}

async function editMachine(page: Page): Promise<void> {
  await page.locator('[data-region=rail] [data-view=library]').first().click();
  await page.locator('.my-machine').getByRole('button', { name: 'Edit', exact: true }).click();
}

const field = (page: Page) => page.locator('[data-machine-field="safe-z"]');

test('Stop job lifts Z once to the Automatic height and says where Z is', async ({ page }) => {
  const worker = await connected(page, 450.09);
  await homeZ(worker);
  const sent = await stopWhileCutting(page, worker);
  const lifts = sent.filter((w) => LIFT.test(w));
  expect(lifts, JSON.stringify(sent)).toHaveLength(1);
  expect(lifts[0]).toContain('Z4');
  expect(sent.indexOf(lifts[0] as string)).toBeGreaterThan(sent.indexOf('M9\n'));
  await expect(strip(page)).toContainText('Z is at or above Safe Z.');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/at-height.png` });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('Z not homed on this connection: the stop is as always, and the strip says the lift was not possible', async ({ page }) => {
  const worker = await connected(page, 450.09);
  const sent = await stopWhileCutting(page, worker);
  expect(sent.filter((w) => LIFT.test(w))).toEqual([]);
  await expect(strip(page)).toContainText('Safe Z lift unavailable.');
  await expect(strip(page)).not.toContainText('Check clearance');
  await expect(page.locator('[data-job="message"]')).toContainText('Safe Z lift unavailable. Check clearance before restarting.');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/unavailable.png` });
});

test('Off is chosen in the machine\'s Edit form, stays, and nothing lifts', async ({ page }) => {
  const worker = await connected(page, 450.09);
  await homeZ(worker);
  await editMachine(page);
  const choice = field(page).locator('select');
  await expect(choice).toHaveValue('automatic');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/field-automatic.png` });
  await choice.selectOption('custom');
  await expect(field(page).locator('input')).toHaveValue('4');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/field-custom.png` });
  await choice.selectOption('off');
  await page.locator('.my-machine').getByRole('button', { name: 'Done', exact: true }).click();
  await page.locator('[data-region=rail] [data-view=job]').first().click();
  const sent = await stopWhileCutting(page, worker);
  expect(sent.filter((w) => LIFT.test(w))).toEqual([]);
  await expect(strip(page)).not.toContainText('Safe Z');
  await editMachine(page);
  await expect(choice).toHaveValue('off');
});

test('a machine that homes Z at the bottom has the choice unavailable, gets no lift, and the stop says nothing of it', async ({ page }) => {
  const worker = await connected(page, 450.09, { zsn: 1, zsx: 0 });
  expect(await request(worker, { v: 3, kind: 'read', tokens: ['z'] })).toMatchObject({ ok: true });
  await editMachine(page);
  await expect(field(page).locator('select')).toBeDisabled();
  await expect(field(page).locator('select')).toHaveValue('off');
  await expect(field(page)).toContainText('Needs a Z homing switch at the top.');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/field-unavailable.png` });
  await page.locator('.my-machine').getByRole('button', { name: 'Done', exact: true }).click();
  await page.locator('[data-region=rail] [data-view=job]').first().click();
  const sent = await stopWhileCutting(page, worker);
  expect(sent.filter((w) => LIFT.test(w))).toEqual([]);
  await expect(strip(page)).not.toContainText('Safe Z');
  await expect(page.locator('[data-job="message"]')).not.toContainText('Safe Z');
});

test('a board that may not lift shows no choice and gets no lift', async ({ page }) => {
  const worker = await connected(page, 450.08);
  await homeZ(worker);
  await editMachine(page);
  await expect(field(page)).toHaveCount(0);
  await page.locator('.my-machine').getByRole('button', { name: 'Done', exact: true }).click();
  await page.locator('[data-region=rail] [data-view=job]').first().click();
  const sent = await stopWhileCutting(page, worker);
  expect(sent.filter((w) => LIFT.test(w))).toEqual([]);
  await expect(strip(page)).not.toContainText('Safe Z');
});
