/**
 * A file that sets a G92 and has no M2 or M30 ends with that G92 on the board, and the next file would be cut shifted by
 * it. So it goes as after Stop job (stop-clears-g92.test.ts): one G92.1, once the job has ended and the board rests.
 */
import type { SentLine } from '@synthetos/safety';
import type { TinyGEdgeNextModel } from '@synthetos/testkit';
import { expect, it } from 'vitest';
import type { JobPhase } from '../src/index.ts';
import { clearsAfterEnd } from '../src/session/motion/clearFirst.ts';
import { loseOne } from './droppedPressHarness.ts';
import { confirmFor, EN_APPROVED, JOBS_RELEASE, runUntil, start, writes } from './jobHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const SAVED = { x: 3, y: 2, z: -5 };
const SHIFT = 'G92 X0.5 Y0.5 Z2';
const NONE = { x: 0, y: 0, z: 0 };
const g92 = (h: Harness) => h.session.state.values['g92']?.value;
const place = (h: Harness) => h.device.snapshot().position.slice(0, 3);
const clears = (h: Harness, from = 0) => writes(h).slice(from).filter((line) => line === 'G92.1').length;

async function ready(board: readonly string[] = []): Promise<Harness> {
  const h = harness('en', { device: { start: 'ready', rxm: 1 }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  for (const line of ['G10 L2 P1 X3 Y2 Z-5', ...board]) for (const byte of new TextEncoder().encode(`${line}\n`)) h.device.receive(byte, false);
  await h.run(500);
  void h.session.connect(PORT);
  await h.run(4000);
  return h;
}

/** Runs the file to its end. What was written since its start is in `writes` from the returned place on. */
async function ended(h: Harness, lines: readonly string[], ms = 3000): Promise<number> {
  const from = writes(h).length;
  await start(h, ['G21 G90', ...lines].join('\n'));
  expect(await runUntil(h, () => h.session.state.job?.phase === 'done', 30_000, 2)).toBe(true);
  await h.run(ms);
  return from;
}

function expectDone(h: Harness): void {
  expect(h.session.state).toMatchObject({ motion: null, queue: [], overlays: [], fault: null });
  expect(h.session.state.job).toMatchObject({ phase: 'done', message: expect.stringContaining('Job finished') });
  // Nobody pressed it, so nothing is said of it.
  expect(h.session.state.notices.change).toBeUndefined();
}

it('the next file is cut at its zero', async () => {
  const h = await ready();
  const from = await ended(h, ['G0 X2 Y2', SHIFT, 'G1 X5 F600']);
  expect(clears(h, from)).toBe(1);
  expectDone(h);
  expect(g92(h)).toMatchObject(NONE);
  expect(h.session.state.values['ofs']?.value).toMatchObject(SAVED);
  await ended(h, ['G1 X1 F600', 'G1 X0 Y0 Z0 F600', 'M30']);
  place(h).forEach((at, i) => expect(at).toBeCloseTo([SAVED.x, SAVED.y, SAVED.z][i] as number, 3));
});

it('it goes out after the last move, at rest', async () => {
  const h = await ready();
  await start(h, ['G21 G90', 'G0 X2 Y2', SHIFT, 'G1 X30 F600'].join('\n'));
  const from = writes(h).length;
  expect(await runUntil(h, () => clears(h, from) === 1, 30_000, 1)).toBe(true);
  expect(h.session.state.job?.phase).toBe('done');
  expect(h.device.snapshot()).toMatchObject({ motionState: 'stop' });
  expect(place(h)[0]).toBeCloseTo(30 + SAVED.x + (2 - 0.5), 3);
});

it.each([
  ['M30 takes the G92 away itself', ['G0 X2 Y2', SHIFT, 'G1 X5 F600', 'M30']],
  ['so does M2', ['G0 X2 Y2', SHIFT, 'G1 X5 F600', 'M2']],
  ['the file sets none', ['G1 X5 F600']],
])('nothing more is sent: %s', async (_, lines) => {
  const h = await ready();
  expect(clears(h, await ended(h, lines))).toBe(0);
  expectDone(h);
});

it('a G92 the person set before a file without one stays, and is shown', async () => {
  const h = await ready(['G92 X1']);
  expect(clears(h, await ended(h, ['G1 X5 F600']))).toBe(0);
  expect(g92(h)).not.toMatchObject(NONE);
});

it('it stays too when the file has a G92 without an axis, which sets none', async () => {
  const h = await ready(['G92 X1']);
  expect(clears(h, await ended(h, ['G92', 'G1 X5 F600']))).toBe(0);
  expect(g92(h)).not.toMatchObject(NONE);
  expectDone(h);
});

it('a file that takes it off itself with G92.1 gets no second one', async () => {
  const h = await ready(['G92 X1']);
  expect(clears(h, await ended(h, ['G92.1', 'G1 X5 F600']))).toBe(0);
  expect(g92(h)).toMatchObject(NONE);
  expectDone(h);
});

it('a G92.1 that is refused or gets no answer leaves the job done, and the G92 is still shown', async () => {
  const refused = await ready();
  (refused.device as TinyGEdgeNextModel).injectRefusal(/^G92\.1/, 106, 1);
  await ended(refused, ['G0 X2 Y2', SHIFT, 'G1 X5 F600']);
  expectDone(refused);
  expect(g92(refused)).not.toMatchObject(NONE);

  const lost = await ready();
  const line = loseOne(lost, (text) => text === 'G92.1');
  await ended(lost, ['G0 X2 Y2', SHIFT, 'G1 X5 F600'], 12_000);
  expect(line.lost).toBe(true);
  expectDone(lost);
  expect(g92(lost)).not.toMatchObject(NONE);
});

it('Run again at the first press that is let through starts behind the G92.1', async () => {
  const h = await ready();
  await start(h, ['G21 G90', 'G0 X2 Y2', SHIFT, 'G1 X5 F600'].join('\n'));
  const from = writes(h).length;
  expect(await runUntil(h, () => h.session.state.job?.phase === 'done', 30_000, 1)).toBe(true);
  expect(await runUntil(h, () => h.session.startJob([], confirmFor(h)).allowed, 3000, 1)).toBe(true);
  await h.run(500);
  const sent = writes(h).slice(from);
  const again = sent.map((line) => line.startsWith('N1 ')).lastIndexOf(true);
  expect(sent.indexOf('G92.1')).toBeGreaterThan(-1);
  expect(again).toBeGreaterThan(sent.indexOf('G92.1'));
});

it.each([1, 20, 60, 120, 200])('Stop job %s ms after the end is a whole stop', async (ms) => {
  const h = await ready();
  await ended(h, ['G0 X2 Y2', SHIFT, 'G1 X5 F600'], ms);
  const from = writes(h).length;
  expect(h.session.stopJob()).toEqual({ allowed: true });
  await h.run(5000);
  expect(writes(h).slice(from)[0]).toBe('!');
  expect(h.session.state).toMatchObject({ motion: null, overlays: [], fault: null });
});

const line = (body: string, holdback = false) => ({ n: 1, text: `N1 ${body}`, body, sourceLine: 1, origin: 'file', barrier: false, holdback, motion: null }) as SentLine;
const job = (phase: JobPhase, ...lines: SentLine[]) => ({ phase, lines });
it.each<[string, Parameters<typeof clearsAfterEnd>[0], boolean]>([
  ['a G92 in the file', { overlays: [], job: job('done', line('G92 X1'), line('G1 X1')) }, true],
  ['in another spelling', { overlays: [], job: job('done', line('g 092 x1')) }, true],
  ['M30 at the end', { overlays: [], job: job('done', line('G92 X1'), line('M30', true)) }, false],
  ['none in the file', { overlays: [], job: job('done', line('G1 X1')) }, false],
  ['G92 without an axis', { overlays: [], job: job('done', line('G92'), line('G1 X1')) }, false],
  ['G92.1 alone', { overlays: [], job: job('done', line('G92.1'), line('G1 X1')) }, false],
  ['G92.2 alone', { overlays: [], job: job('done', line('G92.2'), line('G1 X1')) }, false],
  ['G92.3 alone', { overlays: [], job: job('done', line('G92.3'), line('G1 X1')) }, false],
  ['a fault stands', { overlays: ['FAULT'], job: job('done', line('G92 X1')) }, false],
  ['the job failed', { overlays: [], job: job('failed', line('G92 X1')) }, false],
  ['no job', { overlays: [], job: null }, false],
])('whether the G92.1 goes out: %s', (_, state, goes) => {
  expect(clearsAfterEnd(state)).toBe(goes);
});
