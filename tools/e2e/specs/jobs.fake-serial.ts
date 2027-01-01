/**
 * Phase 3 jobs in the built app (fake-serial TEST build, loopback: motion and jobs are on and the signed bench
 * channel approves the simulated edge-next board, which starts in character mode). SAFETY §4.4a, H70-H78; T-S118:
 *
 * - a file streamed to completion from the Check → Set zero → Start stepper, with the line mode set and put back;
 * - Pause and Resume; Stop job mid-job ("Stopped at line N");
 * - the manual tool-change flow (W37, C34, C35);
 * - a breakpoint (W43); a refused line (W38, Skip behind C33); a reset mid-job (FAULT, W40);
 * - independent review 2026-11-03: Start checks the file again first (R3); a line refused while paused keeps the job
 *   refused until Skip or Stop (R4); the tool-change card comes only after M5 and M9 are answered and the return
 *   runs in explicit absolute millimetres (R1, R6); a jog from a board left in inches writes G21 first (R2).
 *
 * The page is not LIVE here (the worker is opened directly, as in the other fake-serial specs), so Pause and Stop job
 * go to the worker as requests; the stepper, the cards and the G-code list are driven in the page. With
 * RUN_SCREENSHOTS_DIR set, a running job (planner view), the tool-change card and a refused line are captured at 1440.
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { motion, request } from './machineWorker.ts';
import { connect, open, phase, session, start, zigzag } from './jobFlow.ts';
import { pressResume } from './resumeJob.ts';

const SHOTS = process.env['RUN_SCREENSHOTS_DIR'];

async function epochOf(worker: Worker): Promise<number> {
  return ((await request(worker, { v: 3, kind: 'status' })) as { status: { session: { epoch: number } } }).status.session.epoch;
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

/** The simulated board's own state. */
function board(worker: Worker): Promise<{ position: number[]; hold: number; spindle: string }> {
  return worker.evaluate(() => {
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: { endpoint: { device: { snapshot(): unknown } } }[] } }).__RUN_FAKE_SERIAL__;
    return registry?.ports.at(-1)?.endpoint.device.snapshot() as { position: number[]; hold: number; spindle: string };
  });
}

async function panelShot(page: Page, name: string) {
  await page.setViewportSize({ width:1280, height:800 });
  await page.evaluate(() => document.fonts.ready);
  const dir = process.env['JOB_STATE_SHOTS'];
  if (dir) for (const theme of ['light','dark'] as const) {
    await page.emulateMedia({colorScheme:theme});
    await page.evaluate(t => {document.documentElement.dataset['theme']=t;}, theme);
    await page.mouse.move(0,0);
    await page.waitForTimeout(450);
    await page.screenshot({path:dir+'/'+name+'-'+theme+'.png',animations:'disabled'});
  }
  const panel = page.locator('.job-panel-scroll');
  await expect(panel.locator('[data-job="status"]')).toBeVisible();
  const spare = await panel.evaluate(el => {
    const last = el.querySelector('.job-status')!;
    const bottom = el.getBoundingClientRect().bottom;
    return bottom-last.getBoundingClientRect().bottom;
  });
  expect.soft(spare).toBeGreaterThanOrEqual(20);
  expect(await page.evaluate(()=>document.documentElement.scrollHeight)).toBeLessThanOrEqual(800);
}

async function shot(page: Page, name: string, selector?: string): Promise<void> {
  if (SHOTS === undefined) return;
  await page.waitForTimeout(300);
  if (selector === undefined) await page.screenshot({ path: `${SHOTS}/${name}-1440.png` });
  else await page.locator(selector).screenshot({ path: `${SHOTS}/${name}-1440.png` });
}

test('a file streams to completion from the stepper; Start is enabled only when every blocker is gone; rxm set and put back', async ({ page }) => {
  test.setTimeout(180_000);
  const worker = await connect(page);
  expect((await session(worker)).footerRev).toBe(2);
  // Long enough that the job still owns the machine while the setup lock is checked. Headless Chrome draws the 3D view
  // in software, and each frame holds the page for about half a second while the job runs; a 24-move job (about 9 s)
  // could end before the page had handled the clicks (CI run 42706629535).
  await open(page, zigzag(120, [], ['M3 S12000']).replace('M30', 'M5\nM30'));
  // Ready to start? (owner, 2026-11-09): what needs you is marked !, one tick confirms it; Start waits for the tick.
  expect(await page.locator('[data-ready-item][data-mark="needs"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-ready-item')))).toEqual(expect.arrayContaining(['zero', 'position']));
  // What passed folds into one row (owner, 2026-11-09).
  await expect(page.locator('[data-job="ready-passed"] summary')).toHaveText('4 checks passed');
  await expect(page.locator('.ready-passed [data-ready-item="spindle"]')).toHaveAttribute('data-mark', 'done');
  await expect(page.locator('[data-job="confirm-start"]')).toContainText("the board's work zero · axes checked · hands clear.");
  await expect(page.locator('[data-job="confirm-start-box"]')).toHaveCount(1);
  await expect(page.locator('[data-job-panel="run"] input[type="checkbox"]')).toHaveCount(1);
  await expect(page.locator('[data-action="start-job"]')).toBeDisabled();
  const from = (await writes(worker)).length;
  await start(page);
  await expect.poll(() => phase(worker), { timeout: 10_000 }).toBe('running');
  await expect(page.locator('[data-job="status"]')).toBeVisible();
  await page.locator('[data-job-step="stock"]').click();
  await expect(page.locator('[data-job-panel="stock"] input').first()).toBeDisabled();
  await expect(page.locator('[data-region="job"] [data-preview="file"]')).toBeDisabled();
  await expect(page.locator('[data-action="job-close"]')).toBeDisabled();
  // The lock above was seen while the job ran, not after it ended.
  expect(await phase(worker)).not.toBe('done');
  await page.locator('[data-job-step="run"]').click();
  await expect.poll(async () => (await session(worker)).job?.acked ?? 0, { timeout: 20_000 }).toBeGreaterThan(8);
  await panelShot(page, 'running');
  await shot(page, 'job-running');
  await page.locator('#dock-tab-live').click();
  await expect(page.locator('[data-live="events"]')).toContainText('Streaming in line mode.');
  await shot(page, 'job-running-live');
  await expect.poll(() => phase(worker), { timeout: 120_000 }).toBe('done');
  await expect.poll(async () => (await session(worker)).footerRev, { timeout: 10_000 }).toBe(2);
  const w = (await writes(worker)).slice(from);
  // Start reads the board again first (R3: rxm is among its prep reads), then the line mode is read, set and read back.
  expect(w.filter((x) => x.startsWith('{"rxm":')).slice(0, 4)).toEqual(['{"rxm":null}\n', '{"rxm":null}\n', '{"rxm":1}\n', '{"rxm":null}\n']);
  expect(w.filter((x) => x.startsWith('N'))).toHaveLength((await session(worker)).job?.total as number);
  expect(w).toContain('{"rxm":0}\n');
  // The finished card says it in facts (DoneCard.tsx); the job's own sentence is on Live job.
  await expect(page.locator('[data-job="status"][data-phase="done"] [data-job="phase"]')).toHaveText('Finished');
  await expect(page.locator('[data-job="message"]')).toHaveCount(0);
  await expect(page.locator('[data-live="events"]')).toContainText('Job finished');
  await page.locator('[data-job-step="file"]').click(); // Close job sits with the file at step 1.
  await page.locator('[data-action="job-close"]').click();
  await expect(page.locator('[data-preview="file-name"]')).toHaveText('none');
  await expect(page.locator('.strip-disconnect[data-action="disconnect"]')).toBeEnabled();
  expect(await phase(worker)).toBe('done'); // Closing the workspace file leaves the connected worker alone.
});

test('Pause holds the job and Resume streams on; Stop job clears the queue, spindle and coolant off', async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await connect(page);
  await page.setViewportSize({width:1280,height:800});
  await open(page, zigzag(40));
  const oldStart = await page.locator('[data-action=start-job]').boundingBox();
  await start(page);
  const controls = page.locator('.job-work-panel > .job-step-actions .job-controls');
  await expect(controls).toBeVisible();
  const running = await controls.boundingBox();
  expect(running!.x+running!.width).toBeLessThanOrEqual(oldStart!.x);
  await expect.poll(async () => (await session(worker)).job?.acked ?? 0, { timeout: 20_000 }).toBeGreaterThan(5);
  expect(await request(worker, { v: 3, kind: 'intent', intent: 'feedhold' })).toMatchObject({ ok: true });
  await expect.poll(() => phase(worker), { timeout: 10_000 }).toBe('paused');
  expect((await board(worker)).hold).toBe(6);
  await expect(page.locator('[data-job="phase"]')).toHaveText('Paused');
  expect(await controls.boundingBox()).toEqual(running);
  await panelShot(page, 'paused');
  await expect(page.locator('[data-action="job-close"]')).toBeDisabled();
  await pressResume(worker, page.locator('[data-job="status"]'));
  await expect.poll(() => phase(worker), { timeout: 10_000 }).toBe('running');
  await expect.poll(async () => (await session(worker)).job?.acked ?? 0, { timeout: 20_000 }).toBeGreaterThan(14);
  const from = (await writes(worker)).length;
  expect(await request(worker, { v: 3, kind: 'intent', intent: 'stopJob' })).toMatchObject({ ok: true });
  await expect.poll(() => phase(worker), { timeout: 15_000 }).toBe('stopped');
  const tail = (await writes(worker)).slice(from).filter((x) => !x.startsWith('{') && x !== '\x05');
  // One `!`, and one more when the board answers the line it still owed (job/earlyHold.ts); never after the `%`.
  const holds = tail.findIndex((x) => x !== '!');
  expect([1, 2]).toContain(holds);
  expect(tail.slice(holds, holds + 4)).toEqual(['%', 'M5\n', 'M9\n', 'G90\n']);
  expect(tail.slice(holds)).not.toContain('!');
  expect(tail.some((x) => x.startsWith('N'))).toBe(false);
  await expect(page.locator('[data-job="message"]')).toHaveText(/^Stopped at line \d+: queue cleared, spindle and coolant off$/);
  expect((await board(worker)).hold).toBe(0);
});

test('a manual tool change: stop before M6, spindle off, the card, jog away, Resume behind C34 and C35', async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await connect(page);
  const text = ['G21 G90', 'M3 S12000', 'G1 X3 F800', 'G1 X0', 'T2 M6', 'G1 X3 F800', 'G1 X0', 'M5', 'M30'].join('\n');
  await open(page, `${text}\n`, 'tool-change.nc');
  await start(page);
  const card = page.locator('[data-job="tool-change"]');
  // Drained at the M6: the outputs are being turned off first; the card comes only once M5 and M9 are answered (R6).
  await expect.poll(() => phase(worker), { timeout: 20_000 }).toMatch(/^(outputsOff|toolChange)$/);
  if ((await phase(worker)) === 'outputsOff') await expect(card).toHaveCount(0);
  await expect.poll(() => phase(worker), { timeout: 10_000 }).toBe('toolChange');
  await expect(page.locator('.dock-resizer')).toBeVisible();
  await page.locator('[data-tab="gcode"]').click();
  await expect(page.locator('.preview-row[data-line="4"]')).toBeInViewport({ratio:0.99});
  await expect(page.locator('.preview-row[data-line="5"]')).toBeInViewport({ratio:0.99});
  expect((await board(worker)).spindle).toBe('off');
  const written = await writes(worker);
  expect(written.indexOf('M9\n')).toBeGreaterThan(written.indexOf('M5\n'));
  await expect(card).toBeVisible();
  await expect(card.locator('[data-safety="W37"]')).toBeVisible();
  await expect(card.locator('[data-job="tool-next"]')).toContainText('T2');
  expect((await writes(worker)).some((w) => w.includes('M6'))).toBe(false);
  await panelShot(page, 'tool-change');
  await expect(card.locator('[data-job=line]')).toContainText('5: T2 M6');
  await expect(page.locator('.job-work-panel > .job-step-actions [data-machine-control=job-stop]')).toBeVisible();
  await shot(page, 'tool-change-card', '.job-work-panel');
  await shot(page, 'tool-change');
  await page.locator('[data-job-step=check]').click();
  await expect(page.locator('[data-job-step=run] small')).toBeVisible();
  await expect(page.locator('[data-job-step=run] small')).toHaveText('Tool change');
  await expect(card.locator('[data-safety=W37]')).toBeVisible();
  await expect(card.locator('.tool-steps, .job-facts')).toHaveCount(0);
  await card.locator('[data-action=tool-zero-z]').click();
  await expect(page.locator('[data-tab=zero]')).toHaveAttribute('aria-selected', 'true');
  await page.locator('[data-job-step=run]').click();
  // Jog Z up from the Jog tab (allowed only at the tool change).
  await page.locator('[data-tab="jog"]').click();
  await page.locator('.sec-jog [aria-label="Step size"] button', { hasText: /^1$/ }).click();
  await page.getByRole('button', { name: 'Z up', exact: true }).click();
  await expect.poll(async () => (await session(worker)).base, { timeout: 10_000 }).toBe('PROGRAM_PAUSED');
  await expect(card.locator('[data-job="tool-moved"]')).toContainText('Yes');
  const from = (await writes(worker)).length;
  await page.locator('.job-work-panel > .job-step-actions [data-action="tool-resume"]').click();
  await expect(page.locator('[data-safety="C34"]')).toBeVisible();
  await page.locator('[data-job="confirm-restart"]').check();
  await page.locator('[data-safety="C34"] [data-action="motion-confirm"]').click();
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('done');
  const after = (await writes(worker)).slice(from).filter((x) => !x.startsWith('{') && x !== '\x05');
  // Explicit absolute millimetres on their own line first, the job's modes put back after the return (R1).
  expect(after[0]).toBe('G90 G21\n');
  expect(after[1]).toMatch(/^G53 G0 Z/);
  expect(after.slice(2, 6)).toEqual(['G53 G0 X0 Y0\n', 'G90\n', 'M3 S12000\n', 'N5 T2 M6\n']);
});

test('at a tool change Resume… is in the fixed footer, in view at 700 px, and Pause and Stop job do not move', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 700 });
  const worker = await connect(page);
  await open(page, `${['G21 G90', 'G1 X3 F800', 'T2 M6', 'G1 X0', 'M30'].join('\n')}\n`, 'tool-footer.nc');
  await start(page);
  await expect.poll(() => phase(worker), { timeout: 20_000 }).toBe('toolChange');
  const footer = page.locator('.job-work-panel > .job-step-actions');
  const resume = footer.locator('[data-action="tool-resume"]');
  await expect(resume).toBeInViewport({ ratio: 1 });
  await expect(page.locator('[data-job="tool-change"] [data-action="tool-resume"]')).toHaveCount(0);
  // Without Resume the footer is the running job's: Pause and Stop job keep their exact boxes.
  const boxes = () => footer.evaluate(f => [...f.querySelectorAll('[data-machine-control="job-pause"], [data-machine-control="job-stop"]')]
    .map(b => { const r = b.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }));
  const withResume = await boxes();
  expect(withResume).toHaveLength(2);
  await resume.evaluate(el => { el.style.display = 'none'; });
  expect(await boxes()).toEqual(withResume);
  await resume.evaluate(el => { el.style.display = ''; });
  await resume.click();
  await expect(page.locator('[data-safety="C34"]')).toBeVisible();
  await page.locator('[data-safety="C34"] [data-action="motion-confirm"]').click();
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('done');
});

test('a line refused while the job is paused keeps it refused: no plain Resume, Skip line continues behind C33 (R4)', async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await connect(page);
  await open(page, zigzag(12), 'refused-paused.nc');
  await worker.evaluate(() => {
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: { endpoint: { device: { injectRefusal(m: RegExp, s: number): void } } }[] } }).__RUN_FAKE_SERIAL__;
    registry?.ports.at(-1)?.endpoint.device.injectRefusal(/^N3 /, 220);
  });
  await start(page);
  await expect.poll(() => phase(worker), { timeout: 20_000 }).toMatch(/^(running|refused)$/);
  // Pause at once: the board holds, and refuses N3 (queued before the hold) while the job is pausing or paused. (On
  // a fast run the refusal may land first; the job is refused and held either way, and Resume is governed the same.)
  expect(await request(worker, { v: 3, kind: 'intent', intent: 'feedhold' })).toMatchObject({ ok: true });
  await expect.poll(() => phase(worker), { timeout: 20_000 }).toBe('refused');
  await expect.poll(async () => (await session(worker)).base, { timeout: 10_000 }).toBe('HELD');
  const card = page.locator('[data-job="refused"]');
  await expect(card.locator('[data-safety="W38"]')).toContainText('The controller refused line 3 (status 220: outside the soft limits)');
  const before = (await writes(worker)).length;
  expect(await request(worker, { v: 3, kind: 'motion', command: { op: 'resume' } })).toMatchObject({ ok: false });
  await page.waitForTimeout(800);
  expect(await phase(worker)).toBe('refused');
  expect((await writes(worker)).slice(before)).not.toContain('~');
  await expect(card).toBeVisible();
  await card.locator('[data-action="skip-line"]').click();
  await page.locator('[data-safety="C33"] [data-action="motion-confirm"]').click();
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('done');
});

test('a jog from a board a stopped job left in inches: G21 on its own line first, the piece, then G90 G20 (R2)', async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await connect(page);
  // A job in inches, stopped mid-move: Stop job puts back absolute distance and the inches it found (G90 G20).
  await open(page, 'G21 G90\nG20\nG1 X0.5 F10\nM30\n', 'inches.nc');
  await start(page);
  await expect.poll(async () => (await session(worker)).job?.acked ?? 0, { timeout: 20_000 }).toBeGreaterThanOrEqual(3);
  await page.waitForTimeout(500);
  expect(await request(worker, { v: 3, kind: 'intent', intent: 'stopJob' })).toMatchObject({ ok: true });
  await expect.poll(() => phase(worker), { timeout: 15_000 }).toBe('stopped');
  expect((await writes(worker)).filter((x) => !x.startsWith('{') && x !== '\x05').at(-1)).toBe('G90 G20\n');
  await expect.poll(async () => (await session(worker)).base, { timeout: 10_000 }).toBe('IDLE_UNHOMED');
  const x0 = (await board(worker)).position[0] as number;
  await page.locator('[data-tab="jog"]').click();
  await page.locator('.sec-jog [aria-label="Step size"] button', { hasText: /^1$/ }).click();
  const from = (await writes(worker)).length;
  await page.getByRole('button', { name: 'X+', exact: true }).click();
  await expect.poll(async () => (await writes(worker)).slice(from).filter((w) => !w.startsWith('{') && w !== '\x05').at(-1), { timeout: 15_000 }).toBe('G90 G20\n');
  const w = (await writes(worker)).slice(from).filter((x) => !x.startsWith('{') && x !== '\x05');
  expect(w).toEqual(['G21\n', 'G21 G91 G1 X1 F1000\n', 'G90 G20\n']);
  // One millimetre, not one inch; the feed was read in millimetres (a piece at 25.4 times the feed would have been clamped and still moved 1 mm, so the modes are the proof here).
  await expect.poll(async () => ((await board(worker)).position[0] as number) - x0, { timeout: 5000 }).toBeCloseTo(1, 2);
});

test('a breakpoint stops the job before its line with the queue drained; Resume goes on', async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await connect(page);
  await open(page, zigzag(12), 'breakpoint.nc');
  expect(await page.locator(".gcode-bp-note").first().evaluate(el => el.clientHeight)).toBeLessThanOrEqual(16);
  await page.locator('.dock-resizer').press('End');
  await page.locator('[data-tab="gcode"]').click();
  await page.locator('.preview-row[data-line="9"] [data-gcode="breakpoint"]').click();
  await expect(page.locator('.preview-row[data-line="9"]')).toHaveAttribute('data-breakpoint', 'true');
  await start(page);
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('breakpoint');
  await expect(page.locator('.dock-resizer')).toBeVisible();
  await page.locator('[data-tab="gcode"]').click();
  await expect(page.locator('.preview-row[data-line="8"]')).toBeInViewport({ratio:0.99});
  await expect(page.locator('.preview-row[data-line="9"]')).toBeInViewport({ratio:0.99});
  await expect(page.locator('[data-job="breakpoint"] [data-safety="W43"]')).toHaveText('Stopped at breakpoint · before line 9');
  expect((await writes(worker)).filter((w) => w.startsWith('N')).at(-1)).toMatch(/^N8 /);
  await pressResume(worker, page.locator('.job-step-actions'));
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('done');
});

test('a refused line holds the job at that line with W38; Skip line continues behind C33', async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await connect(page);
  await open(page, zigzag(16), 'refused.nc');
  await worker.evaluate(() => {
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: { endpoint: { device: { injectRefusal(m: RegExp, s: number): void } } }[] } }).__RUN_FAKE_SERIAL__;
    registry?.ports.at(-1)?.endpoint.device.injectRefusal(/^N7 /, 221);
  });
  await start(page);
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('refused');
  const card = page.locator('[data-job="refused"]');
  await expect(card.locator('[data-safety="W38"]')).toContainText('The controller refused line 7 (status 221: outside the soft limits)');
  await expect(card.locator('[data-job="refused-line"]')).toHaveText(/G1 X/);
  await page.waitForTimeout(800);
  await shot(page, 'refused-line-card', '.run-inspector');
  await shot(page, 'refused-line');
  await card.locator('[data-action="skip-line"]').click();
  await page.locator('[data-safety="C33"] [data-action="motion-confirm"]').click();
  await expect.poll(() => phase(worker), { timeout: 30_000 }).toBe('done');
});

test('a reset mid-job is a FAULT with W40; nothing more is written', async ({ page }) => {
  test.setTimeout(120_000);
  const worker = await connect(page);
  await open(page, zigzag(30), 'reset.nc');
  await start(page);
  await expect.poll(async () => (await session(worker)).job?.acked ?? 0, { timeout: 20_000 }).toBeGreaterThan(4);
  await worker.evaluate(() => {
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: { endpoint: { device: { resetBoard(): void } } }[] } }).__RUN_FAKE_SERIAL__;
    registry?.ports.at(-1)?.endpoint.device.resetBoard();
  });
  await expect.poll(async () => (await session(worker)).fault?.cause, { timeout: 10_000 }).toBe('bannerAfterReady');
  const at = (await writes(worker)).length;
  await page.waitForTimeout(1500);
  expect((await writes(worker)).slice(at).some((w) => w.startsWith('N'))).toBe(false);
  expect(await phase(worker)).toBe('failed');
  await expect(page.locator('[data-job="message"]')).toContainText('The controller reset during the job.');
});

test('at connect, a board in line mode (the edge-next factory default) is left as found without a record; a pending record puts it back', async ({ page }) => {
  test.setTimeout(60_000);
  // No record in this browser: rxm stays 1, nothing is written, the session logs it.
  let worker = await connect(page, { rxm: 1 });
  expect((await session(worker)).footerRev).toBe(3);
  let from = (await writes(worker)).length;
  expect(await request(worker, { v: 3, kind: 'job', command: { op: 'lineModeMemory', epoch: await epochOf(worker), remembered: null } })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).rxm.leftAsFound, { timeout: 10_000 }).toBe(true);
  await page.waitForTimeout(1000);
  expect((await writes(worker)).slice(from).some((w) => w.startsWith('{"rxm":') && w !== '{"rxm":null}\n')).toBe(false);
  expect((await session(worker)).footerRev).toBe(3);
  await expect(page.locator('[data-safety="W44"]')).toHaveCount(0);
  expect(await request(worker, { v: 3, kind: 'close' })).toMatchObject({ ok: true });

  // A pending record (Run set line mode on an earlier link and never put it back): rxm 0 is written and read back.
  worker = await connect(page, { rxm: 1 });
  from = (await writes(worker)).length;
  expect(await request(worker, { v: 3, kind: 'job', command: { op: 'lineModeMemory', epoch: await epochOf(worker), remembered: 0 } })).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).footerRev, { timeout: 10_000 }).toBe(2);
  expect((await writes(worker)).slice(from)).toContain('{"rxm":0}\n');
  expect((await session(worker)).rxm.pending).toBe(false);
  await expect(page.locator('[data-safety="W44"]')).toContainText('Run put it back to rxm 0');
});

test('Close job unloads a checked but unstarted file from the worker', async ({ page }) => {
  const worker = await connect(page);
  await open(page, zigzag(4));
  await expect.poll(() => phase(worker)).toBe('ready');
  await page.locator('[data-job-step="file"]').click();
  await page.locator('[data-action="job-close"]').click();
  await expect.poll(async () => (await session(worker)).job).toBeNull();
  await expect(page.locator('[data-preview="file-name"]')).toHaveText('none');
});

test('Close during a jog unloads the checked file before the jog ends', async ({ page }) => {
  const worker = await connect(page);
  await open(page, zigzag(4));
  await expect.poll(() => phase(worker)).toBe('ready');
  const start = await motion(worker, { op: 'jog', axes: { x: 1 }, distanceMm: 2, feed: 60 });
  expect(start).toMatchObject({ ok: true });
  await expect.poll(async () => (await session(worker)).base).toBe('JOGGING');
  await page.locator('[data-job-step="file"]').click();
  await page.locator('[data-action="job-close"]').click();
  await expect(page.locator('[data-preview="file-name"]')).toHaveText('none');
  await expect.poll(async () => (await session(worker)).job).toBeNull();
  expect((await session(worker)).base).toBe('JOGGING');
  await expect.poll(async () => (await session(worker)).base).toBe('IDLE_UNHOMED');
  await expect.poll(async () => (await session(worker)).job).toBeNull();
});

for (const ending of ['done', 'stopped']) test(`the first Start after ${ending} can run the file again`, async ({ page }) => {
  const worker = await connect(page);
  await open(page, zigzag(12));
  await start(page);
  await expect.poll(() => phase(worker)).toMatch(/^(running|ending)$/);
  if (ending === 'stopped') expect(await request(worker, { v: 3, kind: 'intent', intent: 'stopJob' })).toMatchObject({ ok: true });
  await expect.poll(() => phase(worker), { timeout: 15_000 }).toBe(ending);
  await expect(page.locator('[data-action="run-again"]')).toBeVisible();
  await panelShot(page, ending);
  if (ending === 'stopped') {
    const line = page.locator('.state-meta .meta-text').filter({ hasText: 'Stopped: queue cleared' });
    await expect(line).toBeVisible();
    expect(await line.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
  }
  // Stop and M30 both read the offsets again, and a stopped file is then checked again by itself (jobOffsets.ts):
  // the phase is "loading" until that check is done. Run again itself only changes the page.
  await expect.poll(async () => {
    const s = await session(worker) as unknown as { values: Record<string, { at: number }>; job: { endedAt: number; phase: string } };
    return (s.values['g59']?.at ?? 0) > s.job.endedAt && s.job.phase;
  }).toBe(ending);
  // The main button keeps its corner: the next file after a whole run, the same file after a stop, then Start.
  const main = page.locator(`[data-action="${ending === 'done' ? 'open-another' : 'run-again'}"]`);
  await expect(main).toHaveClass(/primary/);
  await expect(page.locator('.ready-buttons button.primary')).toHaveCount(1);
  const corner = async (l: typeof main) => { const b = (await l.boundingBox())!; return [Math.round(b.x + b.width), Math.round(b.y + b.height)]; };
  const before = await corner(main);
  await page.locator('[data-action="run-again"]').click();
  expect(await phase(worker)).toBe(ending);
  await expect(page.locator('[data-action="start-job"]')).toBeVisible();
  expect(await corner(page.locator('[data-action="start-job"]'))).toEqual(before);
  await expect(page.locator('[data-strip="wake"]')).toHaveText('Wake lock: ON');
  await start(page);
  await expect.poll(() => phase(worker)).toMatch(/^(running|ending)$/);
});

test('Run again pressed while the stopped file is still being checked: Start waits for the check, then runs it', async ({ page }) => {
  test.setTimeout(90_000);
  const worker = await connect(page);
  // Long enough that the check is still running when the button is pressed.
  await open(page, zigzag(20_000), 'long.nc');
  await start(page);
  await expect.poll(() => phase(worker)).toBe('running');
  // Pressed in the page as soon as the button is there: the check is over before a click from outside lands.
  const seen = page.evaluate(() => new Promise<string[]>((resolve) => {
    const states: string[] = [];
    const look = (): void => {
      document.querySelector<HTMLElement>('[data-action="run-again"]')?.click();
      const start = document.querySelector<HTMLButtonElement>('[data-action="start-job"]');
      const mark = document.querySelector('[data-ready-item="file"]')?.getAttribute('data-mark');
      if (start === null || mark == null) return;
      const now = `${mark} ${start.disabled ? 'off' : 'on'}`;
      if (states.at(-1) !== now) states.push(now);
      if (mark !== 'done' || !states.includes('waiting off')) return;
      watch.disconnect();
      resolve(states);
    };
    const watch = new MutationObserver(look);
    watch.observe(document.body, { subtree: true, childList: true, attributes: true });
  }));
  expect(await request(worker, { v: 3, kind: 'intent', intent: 'stopJob' })).toMatchObject({ ok: true });
  // The offsets are read first, then the file is checked again. Start is never on meanwhile, nor without a new tick.
  expect(await seen).toEqual(['done off', 'waiting off', 'done off']);
  await start(page);
  await expect.poll(() => phase(worker)).toBe('running');
});

test('Stop outside X replaces the original Y warning before the first restart', async ({ page }) => {
  const worker = await connect(page);
  await open(page, 'G21 G90 G54\nG1 Y-2 F600\nG1 X-30\nG4 P5\nM30\n');
  const warning = page.locator('[data-ready-summary="travel"]');
  await expect(warning).toContainText('goes past Y');
  await start(page);
  await expect.poll(async () => {
    const s = await session(worker) as unknown as { live: { mpo: { x?: number } } };
    return s.live.mpo.x ?? 0;
  }, { timeout: 15_000 }).toBeLessThan(-5);
  expect(await request(worker, { v: 3, kind: 'intent', intent: 'stopJob' })).toMatchObject({ ok: true });
  await page.locator('[data-action="run-again"]').click();
  await expect(warning).toContainText('goes past X');
  await expect(page.locator('[data-strip="wake"]')).toHaveText('Wake lock: ON');
  await start(page);
  await expect.poll(() => phase(worker)).toMatch(/^(running|ending)$/);
});

test('the fixture changes the planned height but the board runs the original Z coordinates', async ({ page }) => {
  const worker = await connect(page);
  const from = (await writes(worker)).length;
  await open(page, 'G21 G90\nG0 Z5\nG1 X2 Z1 F200\nG0 Z5\nM30\n');
  await start(page);
  await expect.poll(() => phase(worker), { timeout: 20_000 }).toBe('done');
  const lines = (await writes(worker)).slice(from);
  expect(lines.some(line => /G10|G92|G28\.3/.test(line))).toBe(false);
  expect(lines.filter(line => /^N\d+.*Z/.test(line)).map(line => /Z([\d.-]+)/.exec(line)?.[1])).toEqual(['5', '1', '5']);
});
