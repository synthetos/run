/**
 * A press right after a job does not wait for the reads that follow it (afterJobReads.ts): it goes after the one read
 * in flight, and the reads are taken again, all of them, once the motion is over. A press that depends on where zero is
 * is refused until that is read (zeroReads.ts).
 */
import { expect, it } from 'vitest';
import type { SessionIntent } from '../src/index.ts';
import { offsetsUnread } from '../src/session/zeroReads.ts';
import { refreshPosition } from './refreshPosition.ts';
import { JOBS_RELEASE_NO_FI, confirmFor, runUntil, writes } from './jobHarness.ts';
import { model } from './jobLayerHarness.ts';
import { BUILD_450_02, EN_450_02_APPROVED } from './probeHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const fb = 450.07;
const EEPROM = { __layout: 10002, xsn: 1, xsv: 1500, xtm: 100, ysn: 1, ysv: 1500, ytm: 100, zsx: 1, zsv: 1500, ztm: 60, aam: 3 };
const PRESSES: readonly SessionIntent[] = [
  { intent: 'home', axes: ['x', 'y', 'z'] },
  { intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 },
  { intent: 'jog', axes: { x: 1 }, distanceMm: null, feed: 600, owner: 'workspace', holdId: 'h' },
  { intent: 'setMachinePosition', axes: ['x', 'y', 'z'] },
];
const ZERO: readonly SessionIntent[] = [
  { intent: 'setWorkZero', axes: ['x', 'y', 'z'] },
  { intent: 'tempOffset', axes: ['x'] },
  { intent: 'selectCoordSystem', system: 3 },
];
const BY_ZERO: readonly SessionIntent[] = [
  { intent: 'goToZero', axes: ['x', 'y'], safeZ: 0 },
  { intent: 'typedMove', line: 'G0 X0 Y0' },
];
/** The offsets of a job that ends in inches and in G55: every value the later reads must get right. */
const INCHES = 'G20 G90\nG10 L2 P2 X1 Y2\nG55\nG0 X0.1\nM2';
/** No program end, which would go back to G54. */
const IN_G55 = 'G21 G90\nG55\nG0 X1';
const LAST = '{"admo":null}';
const isRead = (w: string) => w.endsWith(':null}') || w.length < 2;
const busy = (h: Harness) => { const s = h.session.state; return s.queue.length > 0 || s.writing !== null || s.expected.some((e) => !e.late); };

/** A board whose answers take 15 ms longer, as through a USB adapter, at the moment its job has ended. */
async function ended(text = 'G21 G90\nG0 X5\nG1 X10 F800\nM30'): Promise<Harness> {
  const h = harness('en', {
    // A copy: the board writes a G10 into it.
    device: { start: 'ready', rxm: 0, build: { ...BUILD_450_02, fb }, eeprom: { ...EEPROM } },
    session: { manifest: { ...EN_450_02_APPROVED, builds: EN_450_02_APPROVED.builds.map((b) => ({ ...b, fb })) }, release: JOBS_RELEASE_NO_FI },
    faults: { faults: [{ kind: 'latency', direction: 'toHost', fromMs: 0, toMs: 1e9, extraMs: 15 }] } as never,
  });
  void h.session.connect(PORT);
  await h.run(4000);
  expect(h.session.loadJob({ name: 'part.nc', text })).toEqual({ allowed: true });
  await runUntil(h, () => h.session.state.job?.phase === 'ready');
  expect(h.session.startJob([], confirmFor(h))).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.job?.phase === 'done' && h.session.state.base.startsWith('IDLE_'), 60_000, 1)).toBe(true);
  return h;
}

/** The unit last read (0 is inches) and G55's X and Y as the board printed them. */
function inInches(h: Harness): unknown[] {
  const { unit, g55 } = h.session.state.values;
  const { x, y } = g55?.value as { x: number; y: number };
  return [unit?.value, x, y];
}

/** How long until the first line that is not a read goes out, in ms. */
async function firstLine(h: Harness): Promise<number> {
  const from = writes(h).length;
  let ms = 0;
  while (ms < 1000 && writes(h).slice(from).every(isRead)) { await h.run(1); ms++; }
  return ms;
}

const unread = (h: Harness) => h.session.snapshot.offsetsUnread;
/** The end position is read first; a press before it is refused for that. */
const positioned = (h: Harness) => runUntil(h, () => h.session.state.live.xyzAt !== undefined, 1000, 1);

it.each(PRESSES)('$intent goes out within 100 ms at any moment of those reads', async (request) => {
  for (const after of [0, 60, 100, 150, 190, 230, 300, 400]) {
    const h = await ended();
    await positioned(h);
    await h.run(after);
    expect(h.session.request(request), `${after} ms`).toEqual({ allowed: true });
    expect(await firstLine(h), `pressed ${after} ms after the end`).toBeLessThanOrEqual(100);
  }
}, 60_000);

it.each(ZERO)('$intent waits for the active system, then goes out within 100 ms', async (request) => {
  const h = await ended(IN_G55);
  const from = writes(h).length;
  const { refused } = await refusedUntilTaken(h, request);
  expect(refused).toBeGreaterThan(0);
  expect(refused).toBeLessThan(150);
  expect(h.session.state.values['coor']).toMatchObject({ value: 2 });
  expect(h.session.state.live.coor).toBe(2);
  expect(writes(h).slice(from).every(isRead)).toBe(true);
  expect(await firstLine(h)).toBeLessThanOrEqual(100);
});

/** Pressed again every ms. Each refusal is the short one, and nothing moves for it. */
async function refusedUntilTaken(h: Harness, request: SessionIntent): Promise<{ refused: number }> {
  let refused = 0;
  while (unread(h) !== null || h.session.state.live.xyzAt === undefined) {
    const decision = h.session.request(request);
    if (decision.allowed) return { refused };
    if (h.session.state.live.xyzAt !== undefined) expect(decision).toMatchObject({ reason: 'Wait a moment.', remedy: '' });
    expect(h.session.state.motion).toBeNull();
    refused += 1;
    await h.run(1);
  }
  expect(h.session.request(request)).toEqual({ allowed: true });
  return { refused };
}

it.each([
  ['G10', 'G21 G90\nG10 L2 P1 X7 Y8 Z-1\nG0 X1\nM30', { x: 7, y: 8, z: -1 }],
  ['G92', 'G21 G90\nG0 X5\nG92 X0', { x: 5, y: 0, z: 0 }],
] as const)('after a job with %s, Go to zero and a typed move are refused until the new zero is read, and never sent later', async (_, text, zero) => {
  for (const request of BY_ZERO) {
    const h = await ended(text);
    expect(h.session.state.values['ofs']?.value).not.toMatchObject(zero);
    const from = writes(h).length;
    const { refused } = await refusedUntilTaken(h, request);
    expect(refused).toBeGreaterThan(0);
    expect(refused, request.intent).toBeLessThan(600);
    expect(h.session.state.values['ofs']?.value).toMatchObject(zero);
    expect(writes(h).slice(from).every(isRead)).toBe(true);
  }
}, 60_000);

it('a Go to zero refused after a job is not sent once the reads are in', async () => {
  const h = await ended();
  const from = writes(h).length;
  for (const request of BY_ZERO) expect(h.session.request(request).allowed).toBe(false);
  await h.run(3000);
  expect(writes(h).slice(from).every(isRead)).toBe(true);
});

it('Go to zero stays refused through a chain of jogs and a hold, and works after the reads that follow', async () => {
  const h = await ended('G21 G90\nG10 L2 P1 X7 Y8 Z-1\nG0 X1\nM30');
  const jogs = [PRESSES[1], PRESSES[1], PRESSES[2], PRESSES[1]] as SessionIntent[];
  for (const jog of jogs) {
    await positioned(h);
    expect(h.session.request(jog)).toEqual({ allowed: true });
    // A hold ends by itself when nothing renews it.
    await runUntil(h, () => h.session.state.motion === null, 10_000, 1);
    expect(unread(h)).not.toBeNull();
    expect(h.session.request(BY_ZERO[0]!).allowed).toBe(false);
  }
  expect(await runUntil(h, () => unread(h) === null, 1000, 1)).toBe(true);
  expect(h.session.state.values['ofs']?.value).toMatchObject({ x: 7, y: 8, z: -1 });
  await runUntil(h, () => !busy(h), 1000, 1);
  expect(h.session.request(BY_ZERO[0]!)).toEqual({ allowed: true });
}, 30_000);

it('a lost answer: refused while the board is not heard from, then all are read again and Go to zero works', async () => {
  const h = await ended();
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  let lost = 0;
  h.endpoint.hostWrite = (bytes) => {
    if (lost === 0 && new TextDecoder().decode(bytes).trim() === '{"g56":null}') lost += 1;
    else send(bytes);
  };
  await runUntil(h, () => h.session.snapshot.overlays.includes('STALE'), 10_000, 5);
  expect(lost).toBe(1);
  expect(unread(h)).toBe('offsets');
  expect(h.session.request(BY_ZERO[0]!).allowed).toBe(false);
  expect(await runUntil(h, () => unread(h) === null && h.session.snapshot.overlays.length === 0, 10_000, 5)).toBe(true);
  await refreshPosition(h);
  expect(h.session.request(BY_ZERO[0]!)).toEqual({ allowed: true });
}, 30_000);

it('a limit in the middle of the reads: refused until the alarm is cleared and they are read', async () => {
  const h = await ended();
  await runUntil(h, () => writes(h).at(-1) === '{"g54":null}', 1000, 1);
  model(h).injectLimitSwitch(2);
  await h.run(1000);
  expect(h.session.snapshot.overlays).toContain('FAULT');
  expect(h.session.ackFault()).toEqual({ allowed: true });
  await h.run(1500);
  expect(h.session.request(BY_ZERO[0]!).allowed).toBe(false);
  expect(h.session.request({ intent: 'positionVerify' })).toEqual({ allowed: true });
  expect(h.session.request({ intent: 'clearAlarm' })).toEqual({ allowed: true });
  expect(await runUntil(h, () => unread(h) === null && !busy(h), 5000, 5)).toBe(true);
  await refreshPosition(h);
  expect(h.session.request(BY_ZERO[0]!)).toEqual({ allowed: true });
}, 30_000);

it('a read the board refuses counts as read, with no value: it is not asked for again and again', async () => {
  const h = await ended();
  await h.run(3000);
  const s = h.session.state;
  const refused = (at: number) => ({ ...s, values: { ...s.values, g56: { value: null, status: 100, at } } });
  expect(offsetsUnread(refused(s.offsetsDue!))).toBeNull();
  expect(offsetsUnread(refused(s.offsetsDue! - 1))).toBe('offsets');
  expect(offsetsUnread({ ...s, values: {} })).toBe('system');
  expect(offsetsUnread({ ...s, dialect: null })).toBe('system');
});

it('unloading the file does not make the old offsets good again', async () => {
  const h = await ended('G21 G90\nG10 L2 P1 X7 Y8 Z-1\nG0 X1\nM30');
  await positioned(h);
  expect(h.session.request(PRESSES[1]!)).toEqual({ allowed: true });
  await runUntil(h, () => h.session.state.motion === null, 10_000, 1);
  expect(h.session.request({ intent: 'loadJob', job: null })).toEqual({ allowed: true });
  expect(h.session.state.job).toBeNull();
  expect(h.session.request(BY_ZERO[0]!).allowed).toBe(false);
  expect(await runUntil(h, () => unread(h) === null, 2000, 1)).toBe(true);
  expect(h.session.state.values['ofs']?.value).toMatchObject({ x: 7, y: 8, z: -1 });
});

it('a new connection owes no reads after a job', async () => {
  const h = await ended();
  expect(unread(h)).toBe('system');
  await h.session.disconnect();
  expect(unread(h)).toBeNull();
  void h.session.connect(PORT);
  await h.run(4000);
  expect(unread(h)).toBeNull();
});

it('the reads are taken once more, whole, after the motion and none in the middle of it', async () => {
  const h = await ended();
  await runUntil(h, () => writes(h).at(-1) === '{"g54":null}', 1000, 1);
  const from = writes(h).length;
  expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 5, feed: 600 })).toEqual({ allowed: true });
  await runUntil(h, () => h.session.state.motion === null, 10_000, 1);
  await h.run(3000);
  const all = writes(h).slice(from);
  // The jog's closing line puts the board's modes back.
  const end = all.map((w) => w.startsWith('G90')).lastIndexOf(true);
  expect(end).toBeGreaterThan(0);
  expect(all.slice(0, end).filter((w) => /^\{"(ofs|g92|coor|g5[4-9]|mfo|sso)":null\}$/.test(w))).toEqual([]);
  const later = all.slice(end);
  for (const token of ['unit', 'dist', 'plan', 'admo', 'coor', 'ofs', 'g92', 'g54', 'g55', 'g56', 'g57', 'g58', 'g59']) {
    expect(later.filter((w) => w === `{"${token}":null}`), token).toHaveLength(1);
  }
  expect(h.session.state.job?.offsetsReread).toBe(true);
  expect(busy(h)).toBe(false);
});

it('the override reads a press displaced are taken after the motion', async () => {
  const h = await ended();
  // The offsets come first, then the overrides.
  await runUntil(h, () => writes(h).at(-1) === '{"mfo":null}', 1000, 1);
  expect(unread(h)).toBeNull();
  const at = h.clock.now();
  expect(h.session.request({ intent: 'home', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
  await runUntil(h, () => h.session.state.base === 'IDLE_HOMED', 60_000);
  await h.run(3000);
  for (const token of ['mfo', 'sso', 'sse']) expect(h.session.state.values[token]?.at, token).toBeGreaterThan(at);
}, 30_000);

it('a job that ended in inches: Set zero writes its system, and every offset is read in the right unit', async () => {
  for (const after of [0, 150, 190, 230, 300, 400]) {
    const h = await ended(INCHES);
    await h.run(after);
    await runUntil(h, () => unread(h) !== 'system', 1000, 1);
    const from = writes(h).length;
    expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toEqual({ allowed: true });
    await runUntil(h, () => h.session.state.motion === null);
    const written = writes(h).slice(from);
    await h.run(3000);
    expect(h.session.state.notices.change?.kind).toBe('done');
    // The system the board says it is in, read again after the change.
    expect(written).toContain(`G10 L20 P${h.session.state.live.coor} Z0`);
    expect(inInches(h), `${after} ms`).toEqual([0, 1, 2]);
  }
}, 60_000);

it('a jog between those reads does not mix millimetres into offsets printed in inches', async () => {
  for (const after of [150, 190, 230, 300, 400]) {
    const h = await ended(INCHES);
    await h.run(after);
    expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 5, feed: 600 })).toEqual({ allowed: true });
    await runUntil(h, () => h.session.state.motion === null, 10_000);
    await h.run(3000);
    expect(inInches(h), `${after} ms`).toEqual([0, 1, 2]);
  }
}, 60_000);

it('a refused press leaves the reads as they are', async () => {
  const h = await ended();
  await runUntil(h, () => writes(h).at(-1) === '{"g54":null}', 1000, 1);
  const { queue } = h.session.state;
  expect(h.session.request({ intent: 'jog', axes: {}, distanceMm: 1, feed: 600 }).allowed).toBe(false);
  expect(h.session.state.queue).toEqual(queue);
  await runUntil(h, () => writes(h).at(-1) === LAST, 1000, 1);
  expect(writes(h).filter((w) => w === '{"g92":null}').length).toBeGreaterThan(0);
});
