/**
 * After Stop job no G92 is left (SAFETY H68): without a Set zero the next file is cut where its zero is, as after a job
 * that ran to its M30. The G92.1 goes out when the stop is over, so nothing of the stop depends on it.
 */
import { STOP_TEXT, type SentLine } from '@synthetos/safety';
import type { TinyGEdgeNextModel } from '@synthetos/testkit';
import { expect, it } from 'vitest';
import { droView, type JobPhase, type SessionIntent } from '../src/index.ts';
import { clearsAfterStop } from '../src/session/motion/clearFirst.ts';
import { loseOne } from './droppedPressHarness.ts';
import { confirmFor, EN_APPROVED, JOBS_RELEASE, runUntil, start, writes } from './jobHarness.ts';
import { cutting as liftCutting, DOWN, liftBoard, liftOf } from './liftHarness.ts';
import { pulled } from './restartHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const SAVED = { x: 3, y: 2, z: -5 };
const SHIFT = 'G92 X0.5 Y0.5 Z2';
const STOP = { intent: 'stopJob' } as const;
const NONE = { x: 0, y: 0, z: 0 };
const g92 = (h: Harness) => h.session.state.values['g92']?.value;
const lines = (h: Harness, from: number) => writes(h).slice(from).filter((line) => /^[GM!%]/.test(line));
const place = (h: Harness) => h.device.snapshot().position.slice(0, 3);

/** A job is cutting. Long enough that the board has not read its M30 yet: reading it would take the G92 away. */
async function cutting(head: readonly string[], board: readonly string[] = [], until: JobPhase = 'running'): Promise<Harness> {
  const h = harness('en', { device: { start: 'ready', rxm: 1 }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  for (const line of ['G10 L2 P1 X3 Y2 Z-5', 'G10 L2 P2 X3 Y2 Z-5', ...board]) for (const byte of new TextEncoder().encode(`${line}\n`)) h.device.receive(byte, false);
  await h.run(500);
  void h.session.connect(PORT);
  await h.run(4000);
  const cuts = Array.from({ length: 200 }, (_, i) => `G1 X${i % 2 === 0 ? 20 : 2} F600`);
  await start(h, ['G21 G90', ...head, ...cuts, 'M30'].join('\n'));
  await h.run(3000);
  expect(h.session.state.job?.phase).toBe(until);
  return h;
}

async function press(h: Harness, request: SessionIntent = STOP, ms = 5000): Promise<readonly string[]> {
  const from = writes(h).length;
  expect(h.session.request(request)).toEqual({ allowed: true });
  await h.run(ms);
  return lines(h, from);
}

/** The stop counts as a good one, whatever became of the G92.1. */
function expectGoodStop(h: Harness): void {
  expect(h.session.state).toMatchObject({ motion: null, queue: [], overlays: [], fault: null });
  expect(h.session.state.job).toMatchObject({ endedAt: expect.any(Number) });
  expect(h.session.state.notices.motion).toMatchObject({ kind: 'stopped', text: STOP_TEXT.stopped });
  expect(h.session.state.notices.adviseEstop).toBe(false);
  // Position shows where the machine is, and "G92 on" exactly when the board still has one.
  const { marker, axes } = droView(h.session.snapshot, h.clock.now());
  expect(axes.slice(0, 3).map(({ machine }) => machine)).toEqual(place(h).map((at) => expect.closeTo(at, 2)));
  expect(marker?.g92).toBe(Object.values(g92(h) as Record<string, number>).some((v) => v !== 0));
}

it.each(['G54', 'G55'])('the next file is cut at its zero in %s, and the same file again too', async (system) => {
  const h = await cutting([system, 'G0 X2 Y2', SHIFT]);
  await press(h);
  for (const run of ['first', 'second']) {
    await start(h, ['G21 G90', system, 'G1 X1 F600', 'G1 X0 Y0 Z0 F600', 'M30'].join('\n'));
    expect(await runUntil(h, () => h.session.state.job?.phase === 'done', 30_000)).toBe(true);
    await h.run(3000);
    place(h).forEach((at, i) => expect(at, `${run} run`).toBeCloseTo([SAVED.x, SAVED.y, SAVED.z][i] as number, 3));
  }
});

it.each([
  ['Stop job', [STOP]],
  ['Stop job on a phone', [{ ...STOP, origin: 'phone', press: 'p1' }]],
  ['Spindle off', [{ intent: 'spindleOffNow' }]],
  ['Pause, then Stop job', [{ intent: 'feedhold' }, STOP]],
] as const)('%s: the G92.1 is the last line, after the whole stop', async (_, presses) => {
  const h = await cutting(['G0 X2 Y2', SHIFT]);
  const sent: string[] = [];
  for (const request of presses) sent.push(...await press(h, request));
  expect(sent[0]).toBe('!');
  expect(sent.slice(-4)).toEqual(['M5', 'M9', 'G90', 'G92.1']);
  expectGoodStop(h);
  expect(g92(h)).toMatchObject(NONE);
  expect(h.session.state.values['ofs']?.value).toMatchObject(SAVED);
});

it('a G92 from before the job goes too, as at the M30 of a job that ends', async () => {
  const h = await cutting([], ['G92 X1']);
  expect((await press(h)).at(-1)).toBe('G92.1');
  expect(g92(h)).toMatchObject(NONE);
});

it('with no G92 on the board or in the file the stop is as it was', async () => {
  const h = await cutting([]);
  expect((await press(h)).slice(-3)).toEqual(['M5', 'M9', 'G90']);
  expectGoodStop(h);
});

it('a G92.1 with no answer leaves a good stop: the G92 is still shown, and Set zero takes it away', async () => {
  const h = await cutting(['G0 X2 Y2', SHIFT]);
  const lost = loseOne(h, (line) => line === 'G92.1');
  await press(h, STOP, 12_000);
  expect(lost.lost).toBe(true);
  expectGoodStop(h);
  expect(h.session.state.notices.change).toBeUndefined();
  expect(g92(h)).not.toMatchObject(NONE);
  expect(await press(h, { intent: 'setWorkZero', axes: ['x', 'y', 'z'] })).toEqual(['G92.1', 'G10 L20 P1 X0 Y0 Z0']);
  expect(g92(h)).toMatchObject(NONE);
});

it('a refused G92.1 leaves a good stop, and the G92 is still shown', async () => {
  const h = await cutting(['G0 X2 Y2', SHIFT]);
  (h.device as TinyGEdgeNextModel).injectRefusal(/^G92\.1/, 106, 1);
  await press(h);
  expectGoodStop(h);
  // Nobody pressed it, so nothing is said of it.
  expect(h.session.state.notices.change).toBeUndefined();
  expect(g92(h)).not.toMatchObject(NONE);
});

/** Presses Start every ms until it is let through, and returns that moment. */
async function startAgain(h: Harness): Promise<number> {
  expect(await runUntil(h, () => h.session.startJob([], confirmFor(h)).allowed, 2000, 1)).toBe(true);
  return h.clock.now();
}

// Start goes before the other reads after a job (start-after-job.test.ts), so the check that counts is its own (R3).
it.each(['G54', 'G55'])('Run again in %s works at the first press that is let through: the file is checked again once, on the zero read after it', async (system) => {
  const h = await cutting([system, 'G0 X2 Y2', SHIFT]);
  const checks: JobPhase[] = [];
  let phase = h.session.state.job?.phase;
  h.session.subscribe(() => {
    const now = h.session.state.job?.phase;
    if (now !== phase && (now === 'loading' || now === 'checking')) checks.push(now);
    phase = now;
  });
  await press(h, STOP, 0);
  const from = writes(h).length;
  const started = await startAgain(h);
  expect(writes(h).slice(from)).toContain('G92.1');
  await h.run(3000);
  expect(h.session.state.job?.phase).toBe('running');
  expect(checks).toEqual(['checking']);
  const used = h.session.state.job?.startValues as Record<string, { readonly value: unknown; readonly at: number }>;
  for (const token of ['coor', 'ofs', 'g92', 'g54', 'g55']) expect(used[token]?.at, token).toBeGreaterThan(started);
  expect(used['g92']?.value).toMatchObject(NONE);
  expect(used['ofs']?.value).toMatchObject(SAVED);
  const sent = writes(h).slice(from);
  expect(sent.indexOf('G92.1')).toBeGreaterThan(sent.indexOf('M9'));
  expect(sent.findIndex((line) => line.startsWith('N1 '))).toBeGreaterThan(sent.lastIndexOf('{"ofs":null}'));
});

it('a file that fitted only under the G92 does not run again once it is off, at whatever moment Start is pressed', async () => {
  for (let later = 0; later <= 600; later += 40) {
    // Zero is at X50 while the G92 from before the job is on: X-40 fits. Without it, it is past the end of the travel.
    const h = await cutting(['G0 X-40'], ['G92 X-50']);
    expect(confirmFor(h).travel).toBeNull();
    const stale = confirmFor(h);
    await press(h, STOP, 0);
    await runUntil(h, () => h.session.snapshot.startReads === null && h.session.state.motion === null && h.session.state.base.startsWith('IDLE_'), 2000, 1);
    await h.run(later);
    const from = writes(h).length;
    h.session.startJob([], stale);
    await h.run(3000);
    expect(writes(h).slice(from).filter((line) => line.startsWith('N')), `${later} ms`).toEqual([]);
    expect(h.session.state.job?.phase, `${later} ms`).not.toBe('running');
    expect(confirmFor(h).travel, `${later} ms`).toContain('X');
  }
}, 60_000);

it('at a tool change Stop job takes the G92 of the file off too', async () => {
  const h = await cutting(['G0 X2 Y2', SHIFT, 'T2 M6'], [], 'toolChange');
  const sent = await press(h);
  expect(sent.slice(-4)).toEqual(['M5', 'M9', 'G90', 'G92.1']);
  expect(h.session.state.base).toMatch(/^IDLE_/);
  expect(g92(h)).toMatchObject(NONE);
});

it('with the lift to Safe Z the G92.1 waits until the lift is over', async () => {
  const h = await liftBoard();
  await liftCutting(h, DOWN.replace('G0 X0 Y0 Z-2', 'G92 X1\nG0 X0 Y0 Z-2'));
  const from = writes(h).length;
  expect(h.session.stopJob('page')).toEqual({ allowed: true });
  await h.run(15_000);
  const sent = lines(h, from);
  expect(liftOf(h)).toEqual({ state: 'closed', why: 'reached' });
  expect(sent.slice(-2)).toEqual([expect.stringMatching(/^G53 G0 Z/), 'G92.1']);
  expect(h.session.state.notices.adviseEstop).toBe(false);
});

it.each([40, 60, 80, 100, 150, 250])('Stop job pressed again %s ms later is a whole stop too', async (wait) => {
  const h = await cutting(['G0 X2 Y2', SHIFT]);
  await press(h, STOP, wait);
  const again = await press(h);
  expect(again[0]).toBe('!');
  expectGoodStop(h);
  expect(again).toContain('M5');
});

it.each(['M5', 'M9'])('%s with no answer: nothing follows the stop, and the E-stop advice stays', async (line) => {
  const h = await cutting(['G0 X2 Y2', SHIFT]);
  loseOne(h, (text) => text === line);
  expect(await press(h, STOP, 12_000)).not.toContain('G92.1');
  expect(h.session.state.notices.adviseEstop).toBe(true);
});

it('a stop whose rest is never shown sends nothing more', async () => {
  const h = await cutting(['G0 X2 Y2', SHIFT]);
  const send = h.endpoint.hostWrite;
  h.endpoint.hostWrite = () => {};
  const sent = await press(h, STOP, 20_000);
  h.endpoint.hostWrite = send;
  await h.run(5000);
  expect(h.session.state.overlays).toContain('FAULT');
  expect(sent).not.toContain('G92.1');
  expect(writes(h)).not.toContain('G92.1');
});

it('a board that reset in the job gets nothing', async () => {
  const h = await cutting(['G0 X2 Y2', SHIFT]);
  const from = writes(h).length;
  h.device.receive(0x18, false);
  await h.run(8000);
  expect(lines(h, from)).not.toContain('G92.1');
});

it('a connection lost between the stop and its G92.1: nothing is sent after it, and the G92 is shown', async () => {
  const h = await cutting(['G0 X2 Y2', SHIFT]);
  const from = writes(h).length;
  expect(h.session.request(STOP)).toEqual({ allowed: true });
  expect(await runUntil(h, () => lines(h, from).at(-1) === 'G90', 5000, 0.5)).toBe(true);
  expect(lines(h, from)).not.toContain('G92.1');
  // The log of the written lines begins again with the new connection.
  await pulled(h);
  await h.run(5000);
  expect(writes(h).length).toBeGreaterThan(0);
  expect(lines(h, 0)).toEqual([]);
  expect(g92(h)).toMatchObject({ x: expect.not.closeTo(0, 3) });
});

it('stopped before the board came to the G92 of the file: the G92.1 goes out all the same', async () => {
  const h = await cutting(['G1 X200 F100', SHIFT]);
  expect((await press(h)).slice(-4)).toEqual(['M5', 'M9', 'G90', 'G92.1']);
  expect(place(h)[0]).toBeLessThan(150);
  expectGoodStop(h);
  expect(g92(h)).toMatchObject(NONE);
});

const read = (x: number, status = 0) => ({ g92: { value: { x, y: 0, z: 0, a: 0 }, status, at: 10 } });
const job = (phase: JobPhase, body = 'G1 X1') => ({ phase, lines: [{ n: 1, text: `N1 ${body}`, body, sourceLine: 1, origin: 'file' } as SentLine] });
it.each<[string, Parameters<typeof clearsAfterStop>[0], boolean]>([
  ['none on the board, none in the file', { overlays: [], values: read(0), job: job('stopped') }, false],
  ['one on the board', { overlays: [], values: read(1), job: job('stopped') }, true],
  ['one in the file', { overlays: [], values: read(0), job: job('stopped', 'G92 X1') }, true],
  ['one in the file, in small letters', { overlays: [], values: read(0), job: job('stopped', 'g92 x0.5') }, true],
  ['one in the file, with a space', { overlays: [], values: read(0), job: job('stopped', 'G 92 X0.5') }, true],
  ['one in the file, with a zero', { overlays: [], values: read(0), job: job('stopped', 'G092 X0.5') }, true],
  ['not read', { overlays: [], values: {}, job: job('stopped') }, true],
  ['the read was refused', { overlays: [], values: read(0, 100), job: job('stopped') }, true],
  ['the job had failed before', { overlays: [], values: read(1), job: job('failed') }, false],
  ['a fault stands', { overlays: ['FAULT'], values: read(1), job: job('stopped') }, false],
  ['no job', { overlays: [], values: read(1), job: null }, false],
])('whether the G92.1 goes out: %s', (_, state, goes) => {
  expect(clearsAfterStop(state)).toBe(goes);
});

it('Stop job with no job running takes no G92 away', async () => {
  const h = await cutting(['G0 X2 Y2', SHIFT]);
  await press(h);
  await press(h, { intent: 'tempOffset', axes: ['x'] });
  expect(await press(h)).not.toContain('G92.1');
  expect(g92(h)).not.toMatchObject(NONE);
});
