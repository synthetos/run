/**
 * Phase 2 bench motion in the built app (fake-serial TEST build, loopback: the motion flag is on and the
 * signed bench channel approves the simulated edge-next board). SAFETY §4.4, §4.5b; T-S89–T-S92 end to end:
 *
 * - a jog step from the jog panel, and a press-and-hold jog that stops on release with `!` then `%`;
 * - keyboard jog while the panel has focus, and a held key released by the window losing focus;
 * - Set zero (G10 L20 P1) and Go to zero (C25, Z first in machine coordinates);
 * - spindle on (C24) and off, coolant;
 * - Pause and Resume of this session's jog; Stop job clears the queue, then spindle and coolant off.
 *
 * The page is not LIVE here (the worker is opened directly, as in the other fake-serial specs), so Pause,
 * Stop job and Resume go to the worker as requests; the jog, zero and spindle controls are driven in the page.
 * With RUN_SCREENSHOTS_DIR set, the jog panel, the zero controls and the spindle card are captured at 1440.
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { STOP_TEXT } from '../../../packages/safety/src/strings.ts';
import { machineWorker, request } from './machineWorker.ts';

const PORT = { usbVendorId: 0x0403, usbProductId: 0x6015, grantIndex: 0 } as const;
const SHOTS = process.env['RUN_SCREENSHOTS_DIR'];

interface Status {
  readonly status: { readonly session: { readonly base: string; readonly live: { readonly dist?: number }; readonly reports: { readonly phase: string }; readonly notices: { readonly motion?: { readonly text: string } }; readonly motion: { readonly held: boolean } | null } };
}

async function status(worker: Worker): Promise<Status['status']['session']> {
  return ((await request(worker, { v: 3, kind: 'status' })) as Status).status.session;
}

/** Every write to the simulated board, as text. */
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

/** Writes that are not GETs or ENQ: the motion lines and the realtime bytes. */
async function motionWrites(worker: Worker, from = 0): Promise<string[]> {
  return (await writes(worker)).slice(from).filter((w) => !w.startsWith('{"') && w !== '{sr:null}\n' && w !== '\x05');
}

/** The simulated board's own state. */
function board(worker: Worker): Promise<{ position: number[]; hold: number; spindle: string; coolant: { mist: boolean; flood: boolean } }> {
  return worker.evaluate(() => {
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: { endpoint: { device: { snapshot(): unknown } } }[] } }).__RUN_FAKE_SERIAL__;
    return registry?.ports.at(-1)?.endpoint.device.snapshot() as { position: number[]; hold: number; spindle: string; coolant: { mist: boolean; flood: boolean } };
  });
}

async function connected(page: Page, eeprom?: Record<string, number>): Promise<Worker> {
  await page.setViewportSize({ width: 1440, height: 900 });
  const worker = await machineWorker(page);
  if (eeprom) await worker.evaluate(settings => {
    const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: unknown[]; next?: unknown } };
    scope.__RUN_FAKE_SERIAL__ ??= { ports: [] };
    scope.__RUN_FAKE_SERIAL__.next = { eeprom: settings };
  }, eeprom);
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  // These specs drive the Advanced pane (tabs); Simple is the default (OD-13).
  await page.locator('[data-action="ui-level-advanced"]').click();
  await expect.poll(async () => (await status(worker)).base, { timeout: 10_000 }).toBe('IDLE_UNHOMED');
  // The connect-time report configuration (amendment 2026-11-02) has finished: only motion is written from here.
  await expect.poll(async () => (await status(worker)).reports.phase, { timeout: 10_000 }).toBe('done');
  // The tag carries W34 behind its (?) help, so its text is more than the label (OD-13).
  await expect(page.locator('[data-position="homing"]')).toContainText('X, Y and Z not homed', { timeout: 10_000 });
  return worker;
}

/** The fake board's spindle limits are read (1 000–2 000 rpm), so the speed field starts inside them: 2000. */
async function spindleLimitsRead(page: Page): Promise<void> {
  await expect(page.locator('[data-spindle="limits"]')).toHaveText('Board limits: 1 000–2 000 rpm');
}

async function tab(page: Page, id: 'jog' | 'zero' | 'spindle'): Promise<void> {
  await page.locator(`[data-tab="${id}"]`).click();
  await expect(page.locator(`#insp-pane-${id}`)).toBeVisible();
}

/** A screenshot of one inspector section at 1440 wide, on a viewport tall enough to show all of it. */
async function shot(page: Page, selector: string, name: string): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 1600 });
  await page.waitForTimeout(200);
  await page.locator(selector).screenshot({ path: `${SHOTS as string}/${name}-1440.png` });
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function idle(worker: Worker): Promise<void> {
  await expect.poll(async () => (await status(worker)).base, { timeout: 15_000 }).toMatch(/^IDLE_/);
}

test('typed jog feed is preserved, invalid drafts cannot jog', async ({ page }) => {
  const worker = await connected(page);
  await tab(page, 'jog');
  const speed = page.getByLabel('Jog speed, mm per minute');
  const plus = page.getByRole('button', { name: 'X+', exact: true });
  // A click into the field selects the old value: typing replaces it.
  for (const value of ['25', '100', '50']) {
    await speed.click();
    await page.keyboard.type(value);
    await speed.blur();
    await expect(speed).toHaveValue(value);
  }
  const from = (await writes(worker)).length;
  await plus.click();
  await expect.poll(() => motionWrites(worker, from)).toContain('G21 G91 G1 X1 F50\n');
  await idle(worker);
  const end = (await writes(worker)).length;
  for (const value of ['0', '', '9', '5001']) {
    await speed.fill(value);
    await speed.blur();
    await expect(page.locator('.sec-jog .field-error')).toBeVisible();
    await expect(plus).toBeDisabled();
    await page.locator('[data-jog=panel]').focus();
    await page.keyboard.press('ArrowRight');
  }
  expect(await motionWrites(worker, end)).toEqual([]);
});

test('a jog step from the panel, with the unhomed warning; a hold jog stops on release with ! then %', async ({ page }) => {
  const worker = await connected(page);
  await tab(page, 'jog');
  // W34 is the Not-homed tag's help (OD-13): registered text present, shown on hover or focus, not a box.
  await expect(page.locator('[data-safety="W34"]')).toHaveCount(1);
  const from = (await writes(worker)).length;
  await page.locator('.sec-jog [aria-label="Step size"] button', { hasText: /^1$/ }).click();
  await page.getByRole('button', { name: 'X+', exact: true }).click();
  await idle(worker);
  // G21 on its own answered line before the first piece (independent review 2026-11-03, R2).
  expect(await motionWrites(worker, from)).toEqual(['G21\n', 'G21 G91 G1 X1 F1000\n', 'G90\n']);
  expect((await board(worker)).position[0]).toBeCloseTo(1, 3);

  const hold = (await writes(worker)).length;
  await page.locator('.sec-jog [aria-label="Step size"] button', { hasText: 'Hold' }).click();
  const yPlus = page.getByRole('button', { name: 'Y+', exact: true });
  await yPlus.scrollIntoViewIfNeeded();
  const box = await yPlus.boundingBox();
  await page.mouse.move((box?.x ?? 0) + 10, (box?.y ?? 0) + 10);
  await page.mouse.down();
  await page.waitForTimeout(800);
  await page.mouse.up();
  // The release reaches the worker after the page's own round trip: wait for the stop to finish, not only for idle.
  await expect.poll(async () => (await motionWrites(worker, hold)).at(-1), { timeout: 15_000 }).toBe('G90\n');
  await idle(worker);
  const w = await motionWrites(worker, hold);
  expect(w[0]).toBe('G21\n');
  expect(w[1]).toMatch(/^G21 G91 G1 Y\d/);
  expect(w.slice(w.indexOf('!'))).toEqual(['!', '%', 'G90\n']);
  expect(w).not.toContain('G91\n');
  expect((await board(worker)).hold).toBe(0);
  // The board itself reports absolute distance once its next report prints (the hold jog started inside the
  // window where the step's last report still showed G91: SAFETY §4.5b as amended 2026-11-08).
  await expect.poll(async () => (await status(worker)).live.dist, { timeout: 5000 }).toBe(0);
  const y = (await board(worker)).position[1] as number;
  expect(y).toBeGreaterThan(0);
  expect(y).toBeLessThan(30);
  if (SHOTS !== undefined) await shot(page, '.sec-jog', 'jog-panel');
});

test('keyboard jog only while the panel has focus; a held key is released when the window loses focus', async ({ page }) => {
  const worker = await connected(page);
  await tab(page, 'jog');
  const from = (await writes(worker)).length;
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(300);
  expect(await motionWrites(worker, from)).toEqual([]);
  await page.locator('[data-jog="panel"]').focus();
  await page.keyboard.press('ArrowRight');
  await idle(worker);
  expect((await motionWrites(worker, from)).slice(0, 2)).toEqual(['G21\n', 'G21 G91 G1 X1 F1000\n']);

  await page.locator('.sec-jog [aria-label="Step size"] button', { hasText: 'Hold' }).click();
  await page.locator('[data-jog="panel"]').focus();
  const held = (await writes(worker)).length;
  await page.keyboard.down('PageUp');
  await expect.poll(async () => (await status(worker)).motion !== null).toBe(true);
  // The units line goes first (R2); wait for the first piece so that the release ends a jog that was moving.
  await expect.poll(async () => (await motionWrites(worker, held)).some((x) => /^G21 G91 G1 Z\d/.test(x)), { timeout: 10_000 }).toBe(true);
  await page.evaluate(() => dispatchEvent(new Event('blur')));
  await idle(worker);
  await page.keyboard.up('PageUp');
  const w = await motionWrites(worker, held);
  expect(w[0]).toBe('G21\n');
  expect(w[1]).toMatch(/^G21 G91 G1 Z\d/);
  expect(w).toContain('!');
  expect(w).toContain('%');
});

test('jog keys edit fields without sending motion or moving focus', async ({ page }) => {
  const worker = await connected(page, { __layout: 10003, zsn: 4, zjh: 40, prbp: 0 });
  await tab(page, 'jog');
  const from = (await writes(worker)).length;
  const initial = (await board(worker)).position;
  const speed = page.getByLabel('Jog speed, mm per minute');
  await speed.press('ArrowUp');
  await expect(speed).toHaveValue('1010');
  await expect(speed).toBeFocused();
  await speed.press('ArrowDown');
  await expect(speed).toHaveValue('1000');

  // Exercise other editable descendants even if a particular board only shows speed.
  await page.locator('[data-jog="panel"]').evaluate(panel => {
    for (const tag of ['input', 'textarea', 'select', 'div']) {
      const field = document.createElement(tag);
      if (tag === 'div') field.contentEditable = 'true';
      panel.append(field);
    }
  });
  await page.locator('[data-action="probe-open"]').click();
  await page.locator('[data-probe-preset="Depth limit:custom"]').click();
  await page.locator('[data-probe-preset="Feed:custom"]').click();
  await expect(page.locator('[data-region="position"] input')).toHaveCount(4);
  for (const pane of ['jog', 'zero'] as const) {
    await tab(page, pane);
    const fields = page.locator(`#insp-pane-${pane}, [data-region="position"]`)
      .locator('input:enabled, select:enabled, textarea:enabled, [contenteditable=true]').filter({ visible: true });
    expect(await fields.count()).toBeGreaterThanOrEqual(pane === 'jog' ? 9 : 5);
    for (const field of await fields.all()) {
      for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown']) {
        await field.press(key);
        await expect(field).toBeFocused();
      }
    }
  }
  expect(await motionWrites(worker, from)).toEqual([]);
  expect((await board(worker)).position).toEqual(initial);
});

for (const panel of ['.sec-position', '.sec-zero']) {
  test('shared clearance and fresh C25 for a changed move from ' + panel, async ({ page }) => {
    const worker = await connected(page);
    await tab(page, 'zero');
    const safe = page.getByLabel('Safe Z height in machine coordinates, mm');
    const go = page.locator(panel).getByRole('button', { name: 'Go to X zero', exact: true });
    for (const height of [5, 7]) {
      await safe.fill(String(height));
      const from = (await writes(worker)).length;
      await go.click();
      await expect(page.locator('[data-safety=C25]')).toContainText('Z up to machine ' + height + ' mm');
      expect(await motionWrites(worker, from)).toEqual([]);
      await page.locator('[data-action=motion-confirm]').click();
      await expect.poll(() => motionWrites(worker, from)).toEqual(['G90 G21\n', 'G53 G0 Z' + height + '\n', 'G90 G0 X0\n', 'G90\n']);
      await idle(worker);
    }
    await page.locator(panel).getByRole('button', { name: 'Go to Y zero', exact: true }).click();
    await expect(page.locator('[data-safety=C25]')).toContainText('Y to work 0');
  });
}

test('Set zero (G10 L20 P1) and Go to zero (Z first, then X and Y, then Z), only Go confirmed', async ({ page }) => {
  const worker = await connected(page);
  await tab(page, 'jog');
  await page.locator('.sec-jog [aria-label="Step size"] button', { hasText: /^10$/ }).click();
  await page.getByRole('button', { name: 'X+, Y+', exact: true }).click();
  await idle(worker);
  await tab(page, 'zero');
  const from = (await writes(worker)).length;
  // Zero all lives on the Position readout (OD-13); the Offsets tab keeps the per-axis rows.
  await page.getByRole('button', { name: 'Set X, Y and Z work zero here' }).click();
  await expect(page.locator('[data-safety="C16"]')).toHaveCount(0);
  await expect.poll(async () => motionWrites(worker, from)).toEqual(['G10 L20 P1 X0 Y0 Z0\n']);
  // The old zero also passes a non-dash check. Both Go actions must use the same confirmed G54.
  for (const axis of ['x', 'y']) await expect(page.locator(`[data-zero-offset="${axis}"]`)).toHaveText('10.000');

  await tab(page, 'jog');
  await page.getByRole('button', { name: 'X−', exact: true }).click();
  await idle(worker);
  await tab(page, 'zero');
  const go = (await writes(worker)).length;
  await page.getByRole('button', { name: 'Go to X, Y and Z zero' }).click();
  await expect(page.locator('[data-safety="C25"]')).toContainText('then X and Y to work 0, then Z down to work 0');
  if (SHOTS !== undefined) await shot(page, '.sec-zero', 'zero-controls');
  await page.locator('[data-action="motion-confirm"]').click();
  await idle(worker);
  const lines = await motionWrites(worker, go);
  // Explicit absolute millimetres on their own line before the G53 move, the modes put back at the end (R1).
  expect(lines[0]).toBe('G90 G21\n');
  expect(lines[1]).toMatch(/^G53 G0 Z-?\d/);
  expect(lines.slice(2)).toEqual(['G90 G0 X0 Y0\n', 'G90 G0 Z0\n', 'G90\n']);
  const p = (await board(worker)).position;
  expect(p[0]).toBeCloseTo(10, 3);
  expect(p[1]).toBeCloseTo(10, 3);
  const again = (await writes(worker)).length;
  await page.getByRole('button', { name: 'Go to X, Y and Z zero' }).click();
  await expect(page.locator('[data-safety="C25"]')).toHaveCount(0);
  await expect.poll(async () => (await motionWrites(worker, again))[0]).toBe('G90 G21\n');
});

test('board speed limits appear at the rpm input without rewriting the requested speed', async ({ page }) => {
  await connected(page, { __layout: 10003, p1csl: 1000, p1csh: 2000, p1wsl: 900, p1wsh: 3500 });
  await tab(page, 'spindle');
  const speed = page.getByLabel('Spindle speed, rpm (commanded)');
  await speed.fill('8000');
  await expect(page.locator('[data-spindle="limits"]')).toHaveText('Board limits: CW 1 000–2 000 rpm · CCW 900–3 500 rpm');
  await expect(speed).toHaveValue('8000');
  await expect(speed).toHaveAccessibleDescription(/CW 1 000–2 000 rpm/);
  await page.getByRole('button', { name: 'CW', exact: true }).click();
  await page.locator('[data-action=motion-confirm]').click();
  await expect(page.locator('[data-spindle="spindle"]')).toContainText('2 000 rpm commanded');
  await expect(speed).toHaveValue('8000');
  await page.getByRole('button', { name: 'Off', exact: true }).click();
});

test('typed spindle speeds are validated before C24 and on every later start', async ({ page }) => {
  const worker = await connected(page);
  await tab(page, 'spindle');
  const speed = page.getByLabel('Spindle speed, rpm (commanded)');
  const cw = page.getByRole('button', { name: 'CW', exact: true });
  const ccw = page.getByRole('button', { name: 'CCW', exact: true });
  const from = (await writes(worker)).length;
  for (const value of ['0', '', '100001', '1.5']) {
    await speed.fill(value);
    await speed.blur();
    await expect(cw).toBeDisabled();
    await expect(ccw).toBeDisabled();
    await expect(page.locator('.sec-spindle .field-error')).toBeVisible();
    for (const button of [cw, ccw]) {
      await expect(button).toHaveAttribute('title', 'Spindle speed must be 1 to 100000.');
      await expect(button).toHaveAccessibleDescription('Spindle speed must be 1 to 100000.');
    }
    await expect(page.locator('[data-safety=C24]')).toHaveCount(0);
  }
  await speed.fill('12000');
  expect(await speed.evaluate(input => (input as HTMLInputElement).validity.valid)).toBe(true);
  await cw.click();
  await page.locator('[data-action=motion-confirm]').click();
  await expect.poll(() => motionWrites(worker, from)).toEqual(['M3 S12000\n']);
  await expect(ccw).toBeDisabled();
  await expect(ccw).toHaveAccessibleDescription('Turn the spindle off first.');
  await expect(cw).toBeEnabled();
  await speed.fill('0');
  await expect(ccw).toBeDisabled();
  await page.getByRole('button', { name: 'Off', exact: true }).click();
  await expect.poll(() => motionWrites(worker, from)).toEqual(['M3 S12000\n', 'M5\n']);
  await expect.poll(async () => (await board(worker)).spindle).toBe('off');
  await speed.fill('2345');
  await ccw.click();
  await expect.poll(() => motionWrites(worker, from)).toEqual(['M3 S12000\n', 'M5\n', 'M4 S2345\n']);
});

test('spindle on asks C24 and sends M3 S; Off sends M5; coolant mist M7 and off M9', async ({ page }) => {
  const worker = await connected(page);
  await tab(page, 'spindle');
  await spindleLimitsRead(page);
  const from = (await writes(worker)).length;
  await page.getByRole('button', { name: 'CW', exact: true }).click();
  await expect(page.locator('[data-safety="C24"]')).toContainText('Spindle will start (CW, S2000). Hands clear?');
  await expect(page.locator('[data-safety="C24"] input')).toHaveCount(0);
  if (SHOTS !== undefined) await shot(page, '.sec-spindle', 'spindle-card');
  await page.locator('[data-action="motion-confirm"]').click();
  await expect.poll(async () => (await board(worker)).spindle).toBe('cw');
  await page.getByRole('button', { name: 'Off', exact: true }).click();
  await expect.poll(async () => (await board(worker)).spindle).toBe('off');
  // One coolant toggle (owner 2026-11-18, 151/152): no machine chosen here, so it reads "Coolant" and sends M8, then M9.
  const coolant = page.getByRole('button', { name: 'Coolant', exact: true });
  await coolant.click();
  await expect.poll(async () => (await board(worker)).coolant.flood).toBe(true);
  await expect(coolant).toHaveAttribute('aria-pressed', 'true', { timeout: 5000 });
  await coolant.click();
  await expect.poll(async () => (await board(worker)).coolant.flood).toBe(false);
  expect(await motionWrites(worker, from)).toEqual(['M3 S2000\n', 'M5\n', 'M8\n', 'M9\n']);
  await expect(page.locator('.sec-spindle .tag')).toHaveText('Commanded');
  await page.getByRole('button', { name: 'CW', exact: true }).click();
  await expect.poll(async () => (await board(worker)).spindle).toBe('cw');
  await page.getByRole('button', { name: 'Off', exact: true }).click();
  await expect.poll(async () => (await board(worker)).spindle).toBe('off');
});

test('touch test locks the jog pad and spindle starts before confirmation', async ({ page }) => {
  const worker = await connected(page);
  await tab(page, 'jog');
  await page.locator('[data-action=probe-open]').click();
  await page.locator('[data-region=position] input').first().fill('1.5');
  await page.locator('[data-action=probe-spindle]').check();
  const from = (await writes(worker)).length;
  await page.locator('[data-action=probe-touch]').click();
  await expect(page.getByRole('button', { name: 'Go to X zero', exact: true }).first()).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Set X work zero here' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'X+', exact: true })).toBeDisabled();
  await tab(page, 'spindle');
  await expect(page.getByRole('button', { name: 'CW', exact: true })).toBeDisabled();
  await expect(page.locator('[data-machine-control=coolant]')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Off', exact: true })).toBeEnabled();
  await expect(page.locator('[data-safety=C24]')).toHaveCount(0);
  expect(await motionWrites(worker, from)).toEqual([]);
});

test('Pause holds this session\'s jog and Resume continues it; Stop job clears the queue, then spindle and coolant off', async ({ page }) => {
  const worker = await connected(page);
  await tab(page, 'jog');
  await page.locator('.sec-jog [aria-label="Step size"] button', { hasText: /^100$/ }).click();
  const from = (await writes(worker)).length;
  await page.getByRole('button', { name: 'X+', exact: true }).click();
  await expect.poll(async () => (await status(worker)).base).toBe('JOGGING');
  await expect.poll(async () => (await board(worker)).position[0] as number).toBeGreaterThan(0.5);
  expect(await request(worker, { v: 3, kind: 'intent', intent: 'feedhold' })).toMatchObject({ ok: true });
  await expect.poll(async () => (await status(worker)).base, { timeout: 5000 }).toBe('HELD');
  expect((await status(worker)).notices.motion?.text).toBe(STOP_TEXT.paused);
  expect(await request(worker, { v: 3, kind: 'motion', command: { op: 'resume' } })).toMatchObject({ ok: true });
  await expect.poll(async () => (await motionWrites(worker, from)).includes('~')).toBe(true);
  expect((await status(worker)).notices.motion?.text).toBe(STOP_TEXT.resumed);
  await idle(worker);

  await page.locator('.sec-jog [aria-label="Step size"] button', { hasText: /^100$/ }).click();
  const stop = (await writes(worker)).length;
  await page.getByRole('button', { name: 'X−', exact: true }).click();
  await expect.poll(async () => (await status(worker)).base).toBe('JOGGING');
  await page.waitForTimeout(400);
  expect(await request(worker, { v: 3, kind: 'intent', intent: 'stopJob' })).toMatchObject({ ok: true });
  await idle(worker);
  const w = await motionWrites(worker, stop);
  expect(w.slice(w.indexOf('!'))).toEqual(['!', '%', 'M5\n', 'M9\n', 'G90\n']);
  expect((await status(worker)).notices.motion?.text).toBe(STOP_TEXT.stopped);
  await expect(page.locator('[data-region="machine-strip"]')).toContainText(STOP_TEXT.stopped);
  expect((await board(worker)).hold).toBe(0);
  expect((await board(worker)).spindle).toBe('off');
  await expect(page.locator('body')).not.toContainText(/requested/i);
});

test('clearance after a short jog uses a new observation even without pushed reports', async ({ page }) => {
  const worker = await connected(page);
  await tab(page, 'jog');
  await worker.evaluate(() => {
    type Port = { endpoint: { device: { setReportSuppression(on: boolean): void } } };
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: Port[] } }).__RUN_FAKE_SERIAL__;
    registry.ports.at(-1)?.endpoint.device.setReportSuppression(true);
  });
  await page.locator('.sec-jog [aria-label="Step size"] button', { hasText: /^10$/ }).click();
  await page.getByRole('button', { name: 'Z up', exact: true }).click();
  await expect.poll(async () => (await board(worker)).position[2]).toBeCloseTo(10);
  await idle(worker);
  const from = (await writes(worker)).length;
  await page.locator('.sec-position').getByRole('button', { name: 'Go to X zero', exact: true }).click();
  await expect(page.locator('[data-safety=C25]')).toContainText('Z stays at machine 10 mm');
  await page.locator('[data-action=motion-confirm]').click();
  await expect.poll(() => motionWrites(worker, from)).toEqual(['G90 G21\n', 'G53 G0 Z10\n', 'G90 G0 X0\n', 'G90\n']);
});

test('Control-click keeps spindle Off and active coolant Off reachable', async ({ page }) => {
  const worker = await connected(page);
  await tab(page, 'spindle');
  await spindleLimitsRead(page);
  const from = (await writes(worker)).length;
  await page.getByRole('button', { name: 'CW', exact: true }).click();
  await page.locator('[data-action="motion-confirm"]').click();
  await expect.poll(async () => (await board(worker)).spindle).toBe('cw');
  // macOS opens a native menu instead. Exercise the Ctrl+click delivered on Windows/Linux.
  const ctrlClick = { ctrlKey: true, detail: 1, button: 0 };
  await page.getByRole('button', { name: 'Off', exact: true }).dispatchEvent('click', ctrlClick);
  await expect.poll(async () => (await board(worker)).spindle).toBe('off');
  const coolant = page.getByRole('button', { name: 'Coolant', exact: true });
  await coolant.click();
  await expect(coolant).toHaveAttribute('aria-pressed', 'true');
  await coolant.dispatchEvent('click', ctrlClick);
  await expect.poll(async () => (await board(worker)).coolant.flood).toBe(false);
  expect(await motionWrites(worker, from)).toEqual(['M3 S2000\n', 'M5\n', 'M8\n', 'M9\n']);
});

test('auxiliary buttons with modifiers cancel, turn outputs off, pause and stop without starting motion', async ({ page }) => {
  const worker = await connected(page);
  const right: { button: "right"; modifiers: "Shift"[] } = { button: 'right', modifiers: ['Shift'] };
  const middle: { button: "middle"; modifiers: "Alt"[] } = { button: 'middle', modifiers: ['Alt'] };
  const from = (await writes(worker)).length;
  await page.locator('[data-action=probe-open]').click();
  await page.locator('[data-action=probe-cancel]').click(right);
  await expect(page.locator('[data-action=probe-cancel]')).toHaveCount(0);
  await tab(page, 'spindle');
  await spindleLimitsRead(page);
  const cw = page.getByRole('button', { name: 'CW', exact: true });
  await cw.click();
  await page.locator('[data-action=motion-cancel]').click(middle);
  await expect(page.locator('[data-action=motion-confirm]')).toHaveCount(0);
  expect(await motionWrites(worker, from)).toEqual([]);
  await cw.click();
  await page.locator('[data-action=motion-confirm]').click();
  await expect.poll(async () => (await board(worker)).spindle).toBe('cw');
  await page.getByRole('button', { name: 'Off', exact: true }).click(right);
  await expect.poll(async () => (await board(worker)).spindle).toBe('off');
  const coolant = page.getByRole('button', { name: 'Coolant', exact: true });
  await coolant.click();
  await expect(coolant).toHaveAttribute('aria-pressed', 'true');
  await coolant.click(middle);
  await expect.poll(async () => (await board(worker)).coolant.flood).toBe(false);
  expect(await motionWrites(worker, from)).toEqual(['M3 S2000\n', 'M5\n', 'M8\n', 'M9\n']);
  const stops = page.locator('[data-region=machine-strip] [data-machine-control=stop]');
  const beforePause = (await writes(worker)).length;
  await stops.first().click(middle);
  await expect.poll(() => motionWrites(worker, beforePause)).toContain('!');
  const beforeStop = (await writes(worker)).length;
  await stops.last().click(right);
  await expect.poll(() => motionWrites(worker, beforeStop)).toEqual(expect.arrayContaining(['M5\n', 'M9\n']));
});

test('native Control-click turns off an active output exactly once even when the browser sends a menu event', async ({ page }) => {
  const worker = await connected(page);
  await tab(page, 'spindle');
  const coolant = page.getByRole('button', { name: 'Coolant', exact: true });
  const from = (await writes(worker)).length;
  await coolant.click();
  await expect(coolant).toHaveAttribute('aria-pressed', 'true');
  await coolant.click({ modifiers: ['Control'] });
  await expect(coolant).toHaveAttribute('aria-pressed', 'false');
  expect(await motionWrites(worker, from)).toEqual(['M8\n', 'M9\n']);
});

test('workspace machine cancellation controls pass modified clicks and handle auxiliary clicks exactly once', async ({ page }) => {
  await machineWorker(page);
  const results = await page.evaluate(() => {
    const actions = ['probe-cancel', 'probe-close', 'motion-cancel', 'flash-cancel', 'banner-cancel'];
    return actions.map(action => {
      const button = document.createElement('button');
      button.dataset['action'] = action;
      document.body.append(button);
      let clicks = 0;
      button.onclick = () => clicks++;
      for (const number of [0, 1, 2, 3, 4]) {
        button.dispatchEvent(new MouseEvent(number === 0 ? 'click' : 'auxclick', {
          bubbles: true, detail: 1, ctrlKey: true, shiftKey: true, altKey: true, metaKey: true, button: number,
        }));
      }
      button.remove();
      return clicks;
    });
  });
  expect(results).toEqual([5, 5, 5, 5, 5]);
});
