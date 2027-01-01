/**
 * ROADMAP P1-06 in the built app (fake-serial TEST build): the machine Web
 * Lock, cross-tab stop requests, W29 and STOP NOT DELIVERED (T-S29, T-S73,
 * the automatable half of HIL-1.7 and HIL-1.11), and Escape (T-S18).
 *
 * Two pages of one browser context are two tabs of one browser: they share
 * the Web Locks and the BroadcastChannel. Tab A's worker opens the mock
 * board; tab B never connects.
 */
import type { Page, Worker } from '@playwright/test';
import { expectOwnPause, traceEscape, tracePage, traceWorker } from './escapeTrace.ts';
import { expect, test } from './fixtures.ts';
import { afterRunningFirmwarePrecheck, isReportConfig } from './helpers.ts';
import { STOP_TEXT, w29 } from '../../../packages/safety/src/strings.ts';
import { heldLocks, machineWorker, motion, request } from './machineWorker.ts';

const PORT = { usbVendorId: 0x0403, usbProductId: 0x6015, grantIndex: 0 } as const;
const BOARD = 'SIM-EN-0001';

/** Every write tab A's worker made to the simulated board, as text. */
function writes(worker: Worker): Promise<string[]> {
  return worker.evaluate(() => {
    interface Entry {
      readonly kind: string;
      readonly data: Uint8Array;
    }
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: { endpoint: { transcript: { entries(): readonly Entry[] } } }[] } }).__RUN_FAKE_SERIAL__;
    return (registry?.ports[0]?.endpoint.transcript.entries() ?? []).filter((e) => e.kind === 'host-write').map((e) => String.fromCharCode(...e.data));
  });
}

async function connectedTab(page: Page): Promise<Worker> {
  const worker = await machineWorker(page);
  expect(await request(worker, { v: 3, kind: 'open', port: PORT })).toMatchObject({ ok: true });
  await expect
    .poll(async () => ((await request(worker, { v: 3, kind: 'status' })) as { status: { session: { base: string } } }).status.session.base, { timeout: 10_000 })
    .toBe('IDLE_UNHOMED');
  return worker;
}

/**
 * The firmware offer can open just before the press, and an open dialog refuses presses outside it: press again until
 * Advanced is on. This is only the setup, before anything is timed.
 */
async function advanced(page: Page): Promise<void> {
  const button = page.locator('[data-action="ui-level-advanced"]');
  await expect(async () => {
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true', { timeout: 500 });
  }).toPass({ timeout: 10_000 });
}

function bangs(list: readonly string[]): number {
  return list.filter((w) => w === '!').length;
}

/**
 * Never ^X or ^D; only GETs, `!`, and (Phase 2 on loopback, SAFETY §4.4) the Stop job sequence of an idle
 * board: M5, M9, G90.
 */
function stopClassOnly(list: readonly string[]): void {
  for (const w of afterRunningFirmwarePrecheck(list)) {
    expect(w.includes('\x18') || w.includes('\x04'), JSON.stringify(w)).toBe(false);
    expect(/^\{"?[a-z0-9_]+"?:null\}\n$/.test(w) || w === '!' || ['M5\n', 'M9\n', 'G90\n'].includes(w) || isReportConfig(w), JSON.stringify(w)).toBe(true);
  }
}

test('an observer tab sees the lock, its request reaches the worker while tab A is frozen (T-S29), and W29 follows tab A closing (T-S73)', async ({ page }) => {
  const workerA = await connectedTab(page);
  // The lock is held under the board id, in this browser, wrapped by tab A's owner lock.
  await expect.poll(() => heldLocks(page, 'synthetos-machine:')).toEqual([`synthetos-machine:${BOARD}`]);
  expect(await heldLocks(page, 'synthetos-tab:')).toEqual([expect.stringMatching(new RegExp(`^synthetos-tab:[0-9a-f-]{36}:synthetos-machine:${BOARD}$`))]);

  const tabB = await page.context().newPage();
  await tabB.goto('/');
  await expect(tabB.locator('html')).toHaveAttribute('data-ready', 'true');
  const observer = tabB.locator('[data-observer="controlled"]');
  await expect(observer).toContainText(STOP_TEXT.controlledElsewhere);
  await expect(observer).toContainText(BOARD);
  await expect(tabB.locator('.stop-button')).toBeEnabled();

  const before = bangs(await writes(workerA));
  // Freeze tab A's main thread for 3 s (HIL-1.7 shape): only its worker can answer.
  const ownerResponsive = page.evaluate(() => {
    const end = Date.now() + 3000;
    while (Date.now() < end) {
      /* busy */
    }
  });
  await tabB.locator('[data-action="pause-request"]').click();
  await expect(tabB.locator('[data-stop-outcome="delivered"]')).toContainText(BOARD);
  expect(bangs(await writes(workerA))).toBe(before + 1);

  await tabB.locator('[data-action="stop-job-request"]').click();
  await expect.poll(async () => bangs(await writes(workerA))).toBe(before + 2);
  stopClassOnly(await writes(workerA));

  // End the frozen-page phase before preparing the separate close-during-motion case.
  // A quiet board can wait until the 5 s watchdog event to service the post-Stop position read.
  await ownerResponsive;
  // A completed idle Stop is now eligible for the quiet notice. Start a
  // slow step so the release under test is unambiguously during motion.
  await expect.poll(() => request(workerA, { v: 3, kind: 'status' })).toMatchObject({ status: { session: { base: 'IDLE_UNHOMED', motion: null, live: { xyzAt: expect.any(Number) } } } });
  const started = await motion(workerA, { op: 'jog', axes: { x: 1 }, distanceMm: 2, feed: 100 });
  expect(started, JSON.stringify(started)).toMatchObject({ ok: true });
  await expect.poll(() => heldLocks(tabB, 'synthetos_rest:')).toEqual([]);
  await page.close();
  const w29Banner = tabB.locator('[data-safety="W29"]');
  await expect(w29Banner).toContainText(w29().slice(w29().indexOf(' — ') + 3));
  await expect(tabB.locator('[data-action="pause-request"]')).toHaveCount(0);
});

test('a blocked worker leaves the request unacknowledged: STOP NOT DELIVERED (T-S73, HIL-1.11)', async ({ page }) => {
  const workerA = await connectedTab(page);
  const tabB = await page.context().newPage();
  await tabB.goto('/');
  await expect(tabB.locator('[data-observer="controlled"]')).toBeVisible();
  void workerA.evaluate(() => {
    const end = Date.now() + 2000;
    while (Date.now() < end) {
      /* busy */
    }
  }).catch(() => undefined);
  await tabB.locator('[data-action="pause-request"]').click();
  const line = tabB.locator('[data-stop-outcome="not-delivered"]');
  await expect(line).toHaveText(`${STOP_TEXT.notDelivered} (${BOARD})`);
  await expect(line).toHaveAttribute('role', 'alert');
});

test('Escape from any focus pauses through the worker; Space never does (T-S18)', async ({ page }) => {
  const worker = await connectedTab(page);
  const before = bangs(await writes(worker));
  // Any focused control: at Simple the connect card is gone once connected (OD-13), so the pane's level switch stands in.
  await page.locator('[data-action="ui-level-simple"]').focus();
  await page.keyboard.press('Space');
  await page.waitForTimeout(300);
  expect(bangs(await writes(worker))).toBe(before);
  // This tab's own worker holds the lock, so it controls the machine as a LIVE tab does: each Escape sends the
  // feedhold to its own worker and broadcasts a pause request, and each path writes one `!` (stopControls.ts).
  const perPress = 2;
  await page.keyboard.press('Escape');
  await expect.poll(async () => bangs(await writes(worker))).toBe(before + perPress);
  await page.getByRole('button', { name: 'About the preview', exact: true }).focus();
  await page.keyboard.press('Escape');
  await expect.poll(async () => bangs(await writes(worker))).toBe(before + 2 * perPress);
  await expect(page.locator('[data-safety="W13"]')).toBeHidden();
  // An open help popover beside the machine controls (the coolant button's "?", OD-43).
  await page.getByRole('button', { name: 'What the coolant button sends' }).click();
  await expect(page.locator('#coolant-help')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(async () => bangs(await writes(worker))).toBe(before + 3 * perPress);
  await expect(page.locator('#coolant-help')).toBeHidden();
  // The stop button stays visible and focusable.
  await expect(page.locator('.stop-button')).toBeVisible();
});

test('Escape reaches the wire as `!` in under 100 ms with a 1M-segment preview loaded (T-S19)', async ({ page }) => {
  test.setTimeout(240_000);
  await tracePage(page);
  const worker = await connectedTab(page);
  // T-S19's load: a 1M-segment program drawn in the full 3D preview (TB-03), in this same tab.
  const sheet = page.locator('[data-region="preview"]');
  // The preview options are an Advanced setting.
  await advanced(page);
  await expect(sheet.locator('[data-action="preview-detail"]')).toHaveText('Fine');
  const million = Buffer.from('G21 G90 G17\n' + 'G1 X10 Y5 F800\nG1 X0 Y0\n'.repeat(500_000));
  await sheet.locator('[data-preview="file"]').setInputFiles({ name: 'million.nc', mimeType: 'text/plain', buffer: million });
  await sheet.locator('[data-job-step="check"]').click();
  await expect(sheet.locator('[data-preview="summary"]')).toBeVisible({ timeout: 180_000 });
  await expect(sheet.locator('[data-lite="false"]')).toHaveCount(1);
  await expect(sheet.locator('[data-preview="canvas"], [data-preview="svg"]')).toHaveCount(1);
  // The canvas exists before it has drawn any segments. SVG renders the path with the result.
  await expect(sheet.locator('[data-preview="canvas"][data-first-draw-at], [data-preview="svg"] [data-preview="path-group"]')).toHaveCount(1, { timeout: 120_000 });
  await traceWorker(worker);
  await expectOwnPause(page, worker, BOARD);
  const { writes: stamps } = await traceEscape(page, worker);
  const [latency, second] = stamps;
  if (latency === undefined) throw new Error('No feedhold reached the simulated wire after Escape');
  test.info().annotations.push({ type: 'T-S19 keydown to ! (ms), 1M segments loaded', description: latency.toFixed(1) });
  process.stdout.write(`T-S19: Escape keydown to '!' on the wire: ${latency.toFixed(1)} ms with the 1M-segment preview loaded\n`);
  expect(latency).toBeGreaterThanOrEqual(0);
  expect(latency).toBeLessThan(100);
  // T-S18 still requires both the direct and broadcast feedholds. Only the first is timed for T-S19.
  expect(stamps, 'Escape to each ! in ms').toHaveLength(2);
  expect(second).toBeLessThan(5000);
});

test('Escape before the page observes its machine lock pauses directly and by broadcast', async ({ page }) => {
  await tracePage(page, true);
  const worker = await connectedTab(page);
  await traceWorker(worker);
  await expect(page.locator('.stop-button.pause'), 'Early Escape setup: an open port already enables Pause').toBeEnabled();
  const trace = await traceEscape(page, worker);
  expect(trace.directPost).not.toBeNull();
  expect(trace.directReceive).not.toBeNull();
  expect(trace.broadcastPost).not.toBeNull();
  expect(trace.broadcastAck).not.toBeNull();
  expect(trace.writes).toHaveLength(2);
  expect(trace.writes[0]).toBeGreaterThanOrEqual(0);
  expect(trace.writes[0]).toBeLessThan(100);
  await expectOwnPause(page, worker, BOARD);
});

// Tell Playwright from inside the result task. Calling keyboard.press from Node lets
// Chromium queue the key even while the page is still handling that same message.
const offsets = ['arrival', 'frame1', 'frame2', '50ms', '150ms', 'firstDraw'] as const;
type Offset = typeof offsets[number];

async function signalResult(page: Page, offset: Offset): Promise<void> {
  await page.addInitScript(offset => {
    const signal = () => console.debug('T-S19 preview result arrived');
    const next = () => requestAnimationFrame(signal);
    window.Worker = class extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (options?.name !== 'gcode') return;
        this.addEventListener('message', (event) => {
          if (event.data?.type !== 'result') return;
          performance.mark('result-arrival');
          if (offset === 'frame1') next();
          else if (offset === 'frame2') requestAnimationFrame(next);
          else if (offset === 'firstDraw') {
            const observer = new MutationObserver(() => {
              observer.disconnect();
              signal();
            });
            observer.observe(document, { subtree: true, attributes: true, attributeFilter: ['data-first-draw-at'] });
          } else signal();
        });
      }
    };
  }, offset);
}

for (const offset of offsets) {
  test(`Escape reaches the wire in under 100 ms during the 1M preview at ${offset} (T-S19)`, async ({ page }) => {
    test.setTimeout(240_000);
    await tracePage(page);
    await signalResult(page, offset);
    const worker = await connectedTab(page);
    const sheet = page.locator('[data-region="preview"]');
    await advanced(page);
    await expect(sheet.locator('[data-action="preview-detail"]')).toHaveText('Fine');
    await traceWorker(worker);
    await expectOwnPause(page, worker, BOARD);
    const million = Buffer.from('G21 G90 G17\n' + 'G1 X10 Y5 F800\nG1 X0 Y0\n'.repeat(500_000));
    const [trace] = await Promise.all([
      page.waitForEvent('console', { predicate: m => m.type() === 'debug' && m.text() === 'T-S19 preview result arrived', timeout: 180_000 })
        .then(async () => {
          // Delay outside the renderer so a busy main thread cannot postpone the press.
          if (offset === '50ms' || offset === '150ms') await new Promise(resolve => setTimeout(resolve, parseInt(offset, 10)));
          return traceEscape(page, worker);
        }),
      sheet.locator('[data-preview="file"]').setInputFiles({ name: 'million.nc', mimeType: 'text/plain', buffer: million })
        .then(() => sheet.locator('[data-job-step="check"]').click()),
    ]);
    await sheet.locator('[data-first-draw-at]').waitFor({ state: 'attached', timeout: 180_000 });
    const timing = await page.evaluate(() => {
      const arrival = performance.getEntriesByName('result-arrival')[0]!.startTime;
      const draw = Number(document.querySelector<HTMLElement>('[data-first-draw-at]')!.dataset['firstDrawAt']);
      const key = (window as unknown as { escapeTrace: { event: number } }).escapeTrace.event - performance.timeOrigin;
      return { key: key - arrival, firstDraw: draw - arrival, beforeDraw: key < draw };
    });
    process.stdout.write(offset + ' from result (ms): ' + JSON.stringify(timing) + '\n');
    expect(timing.key).toBeGreaterThanOrEqual(0);
    if (offset === 'firstDraw') expect(timing.beforeDraw).toBe(false);
    else if (offset === '50ms' || offset === '150ms') {
      // Fixed deadlines can fall on either side of draw. Verify against the measured draw, never shift the press.
      const delay = parseInt(offset, 10);
      expect(timing.key).toBeGreaterThanOrEqual(delay - 1);
      expect(timing.beforeDraw).toBe(timing.firstDraw > delay);
    } else expect(timing.beforeDraw).toBe(true);
    const [first, second] = trace.writes;
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(100);
    expect(trace.writes).toHaveLength(2);
    expect(second).toBeLessThan(5000);
  });
}

test('a lost owner cannot issue a delivered Pause receipt', async ({ page }) => {
  const worker = await connectedTab(page);
  const observer = await page.context().newPage();
  await observer.goto('/');
  await expect(observer.locator('[data-observer="controlled"]')).toBeVisible();
  const before = bangs(await writes(worker));
  await worker.evaluate(() => {
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: { endpoint: { disconnect(): void } }[] } }).__RUN_FAKE_SERIAL__;
    registry.ports[0]!.endpoint.disconnect();
  });
  await observer.locator('[data-action="pause-request"]').click();
  await expect(observer.locator('[data-stop-outcome="not-delivered"]')).toBeVisible();
  expect(bangs(await writes(worker))).toBe(before);
});

test('a second port reporting the same board cannot jog or answer for the owner', async ({ page }) => {
  const first = await connectedTab(page);
  const other = await page.context().newPage();
  const second = await connectedTab(other);
  expect((await writes(second)).some(isReportConfig)).toBe(false);
  const before = (await writes(second)).length;
  const offer = other.locator('[data-action="firmware-offer-later"]');
  if (await offer.isVisible()) await offer.click();
  const jog = await motion(second, { op: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 });
  expect(jog).toMatchObject({ ok: false });
  await expect(other.locator('[data-observer="controlled"]')).toContainText(STOP_TEXT.controlledElsewhere);
  await other.locator('[data-action="pause-request"]').click();
  await expect.poll(async () => bangs(await writes(first))).toBe(1);
  await expect.poll(async () => bangs(await writes(second))).toBeGreaterThan(0);
  expect((await writes(second)).slice(before).filter(line => /^G/.test(line))).toEqual([]);
});

test('a contended live link stops even when the lock holder is LOST and takes over on release', async ({ page }) => {
  const first = await connectedTab(page);
  await first.evaluate(() => {
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: { endpoint: { disconnect(): void } }[] } }).__RUN_FAKE_SERIAL__;
    registry.ports[0]!.endpoint.disconnect();
  });
  await expect.poll(() => request(first, { v: 3, kind: 'status' })).toMatchObject({ status: { session: { overlays: expect.arrayContaining(['LOST']) } } });
  const other = await page.context().newPage();
  const second = await connectedTab(other);
  await expect(other.locator('[data-observer=controlled]')).toBeVisible();
  await other.locator('[data-action=stop-job-request]').click();
  await expect.poll(async () => bangs(await writes(second))).toBeGreaterThan(0);
  await expect(other.locator('[data-stop-outcome=not-delivered]')).toContainText(BOARD);
  await expect(other.locator('[data-stop-outcome=not-delivered]')).toContainText('the board');
  await page.close();
  await expect.poll(() => heldLocks(other, 'synthetos-machine:')).toEqual(['synthetos-machine:' + BOARD]);
  await expect(other.locator('[data-observer=controlled]')).toHaveCount(0);
  await expect(other.locator('[data-safety=W29]')).toHaveCount(0);
});

/** A second tab beside the controlling one, which has seen that the machine rests. */
async function besideRest(page: Page): Promise<{ worker: Worker; tab: Page }> {
  const worker = await connectedTab(page);
  const tab = await page.context().newPage();
  await tab.goto('/');
  await expect(tab.locator('[data-observer="controlled"]')).toBeVisible();
  await expect.poll(async () => (await heldLocks(tab, 'synthetos_rest:')).length).toBe(1);
  // The other tab looks every 250 ms.
  await tab.waitForTimeout(1000);
  return { worker, tab };
}

for (const [how, leave] of [
  ['the tab is closed', (page: Page) => page.close()],
  ['Disconnect is pressed', async (_page: Page, worker: Worker) => { expect(await request(worker, { v: 3, kind: 'close' })).toMatchObject({ ok: true }); }],
] as const) {
  test(`an observer retires both requests quietly on confirmed idle with all outputs off: ${how}`, async ({ page }) => {
    const { worker, tab } = await besideRest(page);
    await leave(page, worker);
    await expect(tab.getByText(STOP_TEXT.noController, { exact: true })).toBeVisible();
    await expect(tab.locator('[data-safety="W29"], [data-action="pause-request"], [data-action="stop-job-request"]')).toHaveCount(0);
  });
}

// Chrome closes a real port some milliseconds before the worker ends. The simulated port has to be pulled for that.
for (const closing of [true, false]) {
  test(`the port goes ${closing ? 'because the tab closes: the other one stays calm' : 'before the tab closes: W29'}`, async ({ page }) => {
    const { worker, tab } = await besideRest(page);
    if (closing) await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })));
    await page.waitForTimeout(50);
    await worker.evaluate(() => {
      const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { ports: { endpoint: { disconnect(): void } }[] } }).__RUN_FAKE_SERIAL__;
      registry.ports[0]!.endpoint.disconnect();
    });
    await expect.poll(() => request(worker, { v: 3, kind: 'status' })).toMatchObject({ status: { session: { overlays: expect.arrayContaining(['LOST']) } } });
    await page.close();
    const calm = tab.getByText(STOP_TEXT.noController, { exact: true });
    const danger = tab.locator('[data-safety="W29"]');
    await expect(closing ? calm : danger).toBeVisible();
    await expect(closing ? danger : calm).toHaveCount(0);
  });
}

test('a tab closed during a move leaves W29 in the other one',async ({ page }) => {
  const { worker, tab } = await besideRest(page);
  expect(await motion(worker, { op: 'jog', axes: { x: 1 }, distanceMm: 50, feed: 300 })).toMatchObject({ ok: true });
  // A Disconnect is refused meanwhile.
  expect(await request(worker, { v: 3, kind: 'close' })).toMatchObject({ ok: false });
  await page.close();
  await expect(tab.locator('[data-safety="W29"]')).toBeVisible();
  await expect(tab.getByText(STOP_TEXT.noController, { exact: true })).toHaveCount(0);
});
