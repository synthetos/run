/**
 * A zero set in Run stays where it was set (SAFETY H68). A stopped job can leave its G92 on the board. A zero written
 * under it is right only until the next M30 takes the G92 away, so outside a job Set zero takes it away first.
 */
import type { TinyGEdgeNextModel } from '@synthetos/testkit';
import { describe, expect, it } from 'vitest';
import { clearsFirst } from '../src/session/motion/clearFirst.ts';
import type { ReadValue } from '../src/session/types.ts';
import { LOST_MS,loseOne, lostRead } from './droppedPressHarness.ts';
import { EN_APPROVED, JOBS_RELEASE, runUntil, start, writes } from './jobHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const ALL = ['x', 'y', 'z'] as const;
const SHIFT = 'G92 X0.5 Y0.5 Z2';
const changes = (h: Harness, from: number) => writes(h).slice(from).filter((line) => /^G(10|92)/.test(line));
const value = (h: Harness, token: string) => h.session.state.values[token]?.value;
const change = (h: Harness) => h.session.state.notices.change;

async function connected(board: readonly string[] = []): Promise<Harness> {
  const h = harness('en', { device: { start: 'ready', rxm: 1 }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  for (const line of ['G10 L2 P1 X3 Y2 Z-5', ...board]) for (const byte of new TextEncoder().encode(`${line}\n`)) h.device.receive(byte, false);
  await h.run(500);
  void h.session.connect(PORT);
  await h.run(4000);
  return h;
}

/** A job that sets a G92 is stopped in its first cut: its G92 stays on the board. */
async function stopped(system = 'G54'): Promise<Harness> {
  const h = await connected();
  // Long enough that the board has not read the M30 yet: reading it would take the G92 away.
  const cuts = Array.from({ length: 200 }, (_, i) => `G1 X${i % 2 === 0 ? 20 : 2} F600`);
  await start(h, ['G21 G90', system, 'G0 X2 Y2', SHIFT, ...cuts, 'M30'].join('\n'));
  await h.run(3000);
  expect(h.session.state.job?.phase).toBe('running');
  expect(h.session.request({ intent: 'stopJob' })).toEqual({ allowed: true });
  await h.run(5000);
  expect(h.session.state.job?.phase).toBe('stopped');
  expect(value(h, 'g92')).not.toMatchObject({ x: 0, y: 0, z: 0 });
  return h;
}

async function zero(h: Harness, axes: readonly ('x' | 'y' | 'z')[] = ALL): Promise<readonly string[]> {
  const from = writes(h).length;
  expect(h.session.request({ intent: 'setWorkZero', axes })).toEqual({ allowed: true });
  await h.run(3000);
  return changes(h, from);
}

describe('Set zero with a G92 left on the board', () => {
  it.each([['G54', 1], ['G55', 2]] as const)('the zero in %s is still there after the next job', async (system, number) => {
    const h = await stopped(system);
    const lines = await zero(h);
    const done = change(h);
    expect(done?.kind).toBe('done');
    expect(h.session.state.live.pos).toMatchObject({ x: 0, y: 0, z: 0 });
    const place = h.device.snapshot().position.slice(0, 3);
    expect(h.session.state.notices.workZeros?.[number]).toEqual({ x: expect.any(Number), y: expect.any(Number), z: expect.any(Number) });
    // A file that goes back to its zero at the end. Its M30 takes a G92 away, so the second run shows a zero that moved.
    for (const run of ['first', 'second']) {
      await start(h, ['G21 G90', system, 'G1 X1 F600', 'G1 X0 Y0 Z0 F600', 'M30'].join('\n'));
      expect(await runUntil(h, () => h.session.state.job?.phase === 'done', 30_000)).toBe(true);
      await h.run(3000);
      h.device.snapshot().position.slice(0, 3).forEach((at, i) => expect(at, `${run} run`).toBeCloseTo(place[i] as number, 3));
    }
    expect(lines).toEqual(['G92.1', `G10 L20 P${number} X0 Y0 Z0`]);
    expect(done?.text).toBe('Temporary offset cleared (G92.1). Work zero set for X, Y and Z (saved on the controller); offsets read back.');
  });

  it('one axis: the others go back to the zeros they were given', async () => {
    const h = await stopped();
    expect(await zero(h, ['z'])).toEqual(['G92.1', 'G10 L20 P1 Z0']);
    expect(change(h)?.kind).toBe('done');
    expect(value(h, 'g54')).toMatchObject({ x: 3, y: 2 });
    expect(value(h, 'ofs')).toMatchObject({ x: 3, y: 2 });
  });

  it('without a G92 only the zero is written', async () => {
    expect(await zero(await connected())).toEqual(['G10 L20 P1 X0 Y0 Z0']);
  });

  it('a G92 that was not read is taken away too', async () => {
    const h = await connected(['G92 X1']);
    await start(h, 'G21 G90\nG0 X2\nM30');
    expect(await runUntil(h, () => h.session.state.job?.phase === 'done', 30_000)).toBe(true);
    // The press comes before the g92 of after the job was read: what is known is from before it.
    expect(await runUntil(h, () => h.session.request({ intent: 'setWorkZero', axes: ALL }).allowed, 2000, 1)).toBe(true);
    const from = writes(h).length;
    await h.run(3000);
    expect(changes(h, from)).toEqual(['G92.1', 'G10 L20 P1 X0 Y0 Z0']);
    expect(change(h)?.kind).toBe('done');
  });
});

describe('when the G92.1 goes first', () => {
  const none = { x: 0, y: 0, z: 0, a: 0 };
  const read = (value: unknown, status = 0) => ({ value, status, at: 10 }) as ReadValue;
  it.each<[string, Parameters<typeof clearsFirst>[0], boolean]>([
    ['no G92 on the board', { base: 'IDLE_UNHOMED', values: { g92: read(none) } }, false],
    ['a G92 in A only', { base: 'IDLE_UNHOMED', values: { g92: read({ ...none, a: 2 }) } }, true],
    ['never read', { base: 'IDLE_UNHOMED', values: {} }, true],
    ['the read was refused', { base: 'IDLE_UNHOMED', values: { g92: read(none, 100) } }, true],
    ['the read holds nothing', { base: 'IDLE_UNHOMED', values: { g92: read(null) } }, true],
    ['read before the last job ended', { base: 'IDLE_UNHOMED', values: { g92: read(none) }, offsetsDue: 11 }, true],
    ['read since the last job ended', { base: 'IDLE_UNHOMED', values: { g92: read(none) }, offsetsDue: 10 }, false],
    ['at a tool change', { base: 'PROGRAM_PAUSED', values: { g92: read({ ...none, z: 2 }) } }, false],
  ])('%s', (_, state, first) => {
    expect(clearsFirst(state, 'setZero')).toBe(first);
    expect(clearsFirst(state, 'selectCoord')).toBe(false);
  });
});

describe('one of the two lines fails', () => {
  const saved = { x: 3, y: 2, z: -5 };
  const withG92 = async () => {
    const h = await connected(['G0 X1 Y1', 'G92 X0.5 Y0.5 Z-2']);
    const before = value(h, 'g92');
    expect(before).toMatchObject({ x: 0.5, y: 0.5, z: 7 });
    return { h, before };
  };
  const refuse = (h: Harness, line: RegExp, status: number, times: number) => (h.device as TinyGEdgeNextModel).injectRefusal(line, status, times);

  it.each([['G92.1', 1], ['G10', 2]] as const)('%s gets no answer: not verified, and nothing is written after it', async (lost, sent) => {
    const { h } = await withG92();
    const from = writes(h).length;
    loseOne(h, (line) => line.startsWith(lost));
    expect(h.session.request({ intent: 'setWorkZero', axes: ALL })).toEqual({ allowed: true });
    await h.run(8000);
    expect(changes(h, from)).toHaveLength(sent);
    expect(change(h)).toMatchObject({ kind: 'failed', unverified: true, text: 'Position not verified.' });
    expect(h.session.state.notices.workZeros).toBeUndefined();
    expect(h.session.state).toMatchObject({ motion: null, queue: [], overlays: [] });
    expect(h.session.read(['g92', 'g54'])).toEqual({ allowed: true });
    await h.run(1000);
    expect(value(h, 'g54')).toMatchObject(saved);
    // Pressed again, it is set.
    expect((await zero(h)).at(-1)).toBe('G10 L20 P1 X0 Y0 Z0');
    expect(change(h)?.kind).toBe('done');
  });

  it('G92.1 is refused: the zero is not written and nothing changed', async () => {
    const { h, before } = await withG92();
    refuse(h, /^G92\.1/, 106, 1);
    expect(await zero(h)).toEqual(['G92.1']);
    expect(change(h)?.kind).toBe('refused');
    expect(h.session.read(['g92', 'g54'])).toEqual({ allowed: true });
    await h.run(1000);
    expect(value(h, 'g92')).toEqual(before);
    expect(value(h, 'g54')).toMatchObject(saved);
  });

  it('the zero is refused after the G92.1: the G92 is read, and shown as gone', async () => {
    const { h } = await withG92();
    refuse(h, /^G10/, 106, 1);
    expect(await zero(h)).toEqual(['G92.1', 'G10 L20 P1 X0 Y0 Z0']);
    expect(change(h)?.kind).toBe('refused');
    expect(value(h, 'g92')).toMatchObject({ x: 0, y: 0, z: 0 });
    expect(value(h, 'ofs')).toMatchObject(saved);
  });

  it('a full buffer at G92.1: both are written again, in order', async () => {
    const { h } = await withG92();
    refuse(h, /^G92\.1/, 13, 1);
    expect(await zero(h)).toEqual(['G92.1', 'G92.1', 'G10 L20 P1 X0 Y0 Z0']);
    expect(change(h)?.kind).toBe('done');
  });

  it('a full buffer at the zero: only the zero is written again, and given up it does not say that nothing changed', async () => {
    const { h } = await withG92();
    refuse(h, /^G10/, 13, 3);
    expect(await zero(h)).toEqual(['G92.1', ...Array.from({ length: 3 }, () => 'G10 L20 P1 X0 Y0 Z0')]);
    expect(change(h)).toMatchObject({ kind: 'refused', text: 'The controller refused G10 L20 P1 X0 Y0 Z0 3 times (status 13, its buffer was full). Try again in a moment.' });
    expect(value(h, 'g92')).toMatchObject({ x: 0, y: 0, z: 0 });
  });

  it('a read is lost before anything is written: not sent', async () => {
    const { h, before } = await withG92();
    const from = writes(h).length;
    await lostRead(h);
    expect(h.session.request({ intent: 'setWorkZero', axes: ALL })).toEqual({ allowed: true });
    await h.run(LOST_MS);
    expect(change(h)).toMatchObject({ kind: 'refused', unsent: true });
    expect(changes(h, from)).toEqual([]);
    expect(value(h, 'g92')).toEqual(before);
  });
});
