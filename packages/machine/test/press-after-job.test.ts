/**
 * After a job, a press that starts motion or changes zero waits for `unit`, `coor` and `ofs` (zeroReads.ts): refused
 * until they are answered, about a tenth of a second. It then goes before the other reads, and they are read again as
 * a whole once it is over (afterJobReads.ts).
 */
import { expect, it } from 'vitest';
import type { SessionIntent } from '../src/index.ts';
import { offsetsUnread, zeroUnread } from '../src/session/zeroReads.ts';
import { JOBS_RELEASE_NO_FI, confirmFor, runUntil, writes } from './jobHarness.ts';
import { model } from './jobLayerHarness.ts';
import { BUILD_450_02, EN_450_02_APPROVED } from './probeHarness.ts';
import { refreshPosition } from './refreshPosition.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const fb = 450.07;
const EEPROM = { __layout: 10002, xsn: 1, xsv: 1500, xtm: 100, ysn: 1, ysv: 1500, ytm: 100, zsx: 1, zsv: 1500, ztm: 60, aam: 3 };
const home = { intent: 'home', axes: ['x', 'y', 'z'] } as const;
const jog = { intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 } as const;
const hold = { ...jog, distanceMm: null, owner: 'workspace', holdId: 'h' } as const;
const go = { intent: 'goToZero', axes: ['x', 'y'], safeZ: 0 } as const;
const PRESSES: readonly [string, SessionIntent][] = [
  ['Home', home],
  ['step jog', jog],
  ['hold jog', hold],
  ['Set machine position', { intent: 'setMachinePosition', axes: ['x', 'y', 'z'] }],
  ['Set zero', { intent: 'setWorkZero', axes: ['x', 'y', 'z'] }],
  ['temporary offset', { intent: 'tempOffset', axes: ['x'] }],
  ['G56', { intent: 'selectCoordSystem', system: 3 }],
  ['Go to zero', go],
  ['Spindle on', { intent: 'spindleOn', output: 'spindle', direction: 'cw', rpm: 8000 }],
  ['Flood on', { intent: 'spindleOn', output: 'flood' }],
];
// It first reads its own travel limits and offsets (H91), so its first line takes longer.
const TYPED: [string, SessionIntent] = ['typed move', { intent: 'typedMove', line: 'G0 X0 Y0' }];
const JOB = 'G21 G90\nG0 X5\nG1 X10 F800\nM30';
/** The offsets of a job that ends in inches: every value the later reads must get right. */
const INCHES = 'G20 G90\nG10 L2 P2 X1 Y2\nG55\nG0 X0.1\nM2';
/** What a job can do to zero, and the `ofs` and `coor` after it. No M30 where it would go back to G54. */
const CHANGES = [
  ['G10', 'G21 G90\nG10 L2 P1 X7 Y8 Z-1\nG0 X1\nM30', { x: 7, y: 8, z: -1 }, 1],
  ['G92', 'G21 G90\nG0 X5\nG92 X0', { x: 5, y: 0, z: 0 }, 1],
  ['G54 to G55', 'G21 G90\nG10 L2 P2 X3\nG55\nG0 X1', { x: 3, y: 0, z: 0 }, 2],
] as const;
const G10 = CHANGES[0][1];
const LAST = '{"g59":null}';
const isRead = (w: string) => w.endsWith(':null}') || w.length < 2;
const busy = (h: Harness) => { const s = h.session.state; return s.queue.length > 0 || s.writing !== null || s.expected.some((e) => !e.late); };
const waiting = (h: Harness) => h.session.snapshot.connectionReads !== null;
const positioned = (h: Harness) => h.session.state.live.xyzAt !== undefined;
const atRest = (h: Harness) => runUntil(h, () => h.session.state.motion === null, 10_000, 1);

/** A board whose answers take 15 ms longer, as through a USB adapter, with its job running. */
async function running(text: string): Promise<Harness> {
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
  return h;
}

/** The moment its job has ended. */
async function ended(text = JOB): Promise<Harness> {
  const h = await running(text);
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

/** Pressed again every ms until it is taken; how often it was refused. Nothing moves for a refusal. */
async function refusals(h: Harness, request: SessionIntent): Promise<number> {
  for (let refused = 0; ; refused += 1) {
    const wait = waiting(h);
    const decision = h.session.request(request);
    if (decision.allowed) return refused;
    if (wait) expect(decision).toMatchObject({ reason: 'Wait a moment.', remedy: '' });
    else expect(positioned(h)).toBe(false);
    expect(h.session.state.motion).toBeNull();
    expect(refused).toBeLessThan(150);
    await h.run(1);
  }
}

it.each([...PRESSES, TYPED])('%s is refused until the new zero is read, and never sent for a refused press', async (_, request) => {
  for (const [, text, zero, coor] of CHANGES) {
    const h = await ended(text);
    const from = writes(h).length;
    expect(await refusals(h, request)).toBeGreaterThan(0);
    expect(h.session.state.values['ofs']?.value).toMatchObject(zero);
    expect(h.session.state.values['coor']?.value).toBe(coor);
    expect(writes(h).slice(from).every(isRead)).toBe(true);
  }
}, 60_000);

it.each(PRESSES)('%s then goes out within 100 ms, at any moment of the other reads', async (_, request) => {
  for (const after of [0, 40, 80, 120, 200, 300]) {
    const h = await ended();
    await runUntil(h, () => !waiting(h) && positioned(h), 1000, 1);
    await h.run(after);
    expect(h.session.request(request), `${after} ms`).toEqual({ allowed: true });
    expect(await firstLine(h), `pressed ${after} ms after the wait`).toBeLessThanOrEqual(100);
  }
}, 60_000);

it('a press refused after a job is not sent once the reads are in', async () => {
  const h = await ended();
  const from = writes(h).length;
  for (const [, request] of [...PRESSES, TYPED]) expect(h.session.request(request).allowed).toBe(false);
  await h.run(3000);
  expect(writes(h).slice(from).every(isRead)).toBe(true);
});

it('from the running job to the end of all reads, the buttons go on once and do not blink', async () => {
  const h = await running(JOB);
  await runUntil(h, () => h.session.state.job?.phase === 'running');
  const seen: string[] = [];
  for (let i = 0; i < 6000; i += 1) {
    const s = h.session.snapshot;
    const now = s.base.startsWith('IDLE_') && s.connectionReads === null ? 'on' : 'off';
    if (seen.at(-1) !== now) seen.push(now);
    await h.run(1);
  }
  expect(h.session.state.job?.phase).toBe('done');
  expect(offsetsUnread(h.session.state)).toBe(false);
  expect(seen).toEqual(['off', 'on']);
});

it('a chain of jogs and a hold asks for the wait once, and the reads that follow the last one end', async () => {
  const h = await ended(G10);
  for (const request of [jog, jog, hold, jog]) {
    await runUntil(h, () => !waiting(h) && positioned(h), 1000, 1);
    expect(h.session.request(request)).toEqual({ allowed: true });
    // A hold ends by itself when nothing renews it.
    await atRest(h);
    expect(waiting(h)).toBe(false);
    expect(offsetsUnread(h.session.state)).toBe(true);
  }
  expect(await runUntil(h, () => !offsetsUnread(h.session.state), 1000, 1)).toBe(true);
  expect(h.session.state.values['g54']?.value).toMatchObject({ x: 7, y: 8, z: -1 });
});

it.each(['unit', 'coor', 'ofs', 'g56'])('a lost answer to %s: the usual reason while the board is silent, then read again', async (token) => {
  const h = await ended();
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  let lost = 0;
  h.endpoint.hostWrite = (bytes) => {
    if (lost === 0 && new TextDecoder().decode(bytes).trim() === `{"${token}":null}`) lost += 1;
    else send(bytes);
  };
  // The board may be heard from again within a millisecond.
  expect(await runUntil(h, () => h.session.snapshot.overlays.includes('STALE'), 10_000, 0.5)).toBe(true);
  expect(lost).toBe(1);
  expect(waiting(h)).toBe(false);
  const { reason } = h.session.request(go) as { reason?: string };
  expect(reason).toBeDefined();
  expect(reason).not.toBe('Wait a moment.');
  expect(await runUntil(h, () => h.session.snapshot.overlays.length === 0, 10_000, 1)).toBe(true);
  expect(await runUntil(h, () => !waiting(h), 150, 1)).toBe(true);
  expect(await runUntil(h, () => !offsetsUnread(h.session.state), 1000, 1)).toBe(true);
  await refreshPosition(h);
  expect(h.session.request(go)).toEqual({ allowed: true });
}, 30_000);

/** From now on the board gets none of these reads. */
function deafTo(h: Harness, token: string): { heard: () => void } {
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  h.endpoint.hostWrite = (bytes) => { if (new TextDecoder().decode(bytes).trim() !== `{"${token}":null}`) send(bytes); };
  return { heard: () => { h.endpoint.hostWrite = send; } };
}
const asked = (h: Harness, from: number, token: string) => writes(h).slice(from).filter((w) => w === `{"${token}":null}`).length;

it.each(['unit', 'coor', 'ofs'])('two lost answers to %s: the zero is unknown, and the reads come once more when the board is heard from', async (token) => {
  const h = await ended(G10);
  const from = writes(h).length;
  expect(h.session.state.values['ofs']).toMatchObject({ value: null });
  const { heard } = deafTo(h, token);
  expect(await runUntil(h, () => h.session.state.offsetsMissed === 2, 12_000, 1)).toBe(true);
  expect(asked(h, from, token)).toBe(2);
  expect(h.session.state.values['ofs']).toMatchObject({ value: null });
  heard();
  await h.run(3000);
  expect(asked(h, from, token)).toBe(3);
  expect(waiting(h)).toBe(false);
  expect(h.session.state.values['ofs']?.value).toMatchObject({ x: 7, y: 8, z: -1 });
  expect(h.session.state.values['g54']?.value).toMatchObject({ x: 7, y: 8, z: -1 });
  await refreshPosition(h);
  expect(h.session.request(go)).toEqual({ allowed: true });
}, 60_000);

/** Spindle on is taken and answered, and the first read that follows it has just gone out. */
async function readAgainAfterSpindleOn(): Promise<Harness> {
  const h = await ended();
  await runUntil(h, () => !waiting(h) && positioned(h), 1000, 1);
  expect(h.session.request(PRESSES[8]![1])).toEqual({ allowed: true });
  await runUntil(h, () => writes(h).some((w) => w.startsWith('M3')), 1000, 1);
  await runUntil(h, () => writes(h).at(-1) === '{"unit":null}', 1000, 1);
  return h;
}
const TOKENS = ['coor', 'ofs', 'g92', 'plan', 'admo', 'g54', 'g55', 'g56', 'g57', 'g58', 'g59'];

it.each([
  ['spindle and coolant', undefined, ['M5', 'M9']],
  ['spindle', 'spindle', ['M5']],
  ['coolant', 'coolant', ['M9']],
] as const)('%s off goes before the reads not sent yet, which then go on', async (_, outputs, lines) => {
  const h = await readAgainAfterSpindleOn();
  const from = writes(h).length;
  expect(h.session.request({ intent: 'spindleOffNow', ...(outputs ? { outputs } : {}) })).toEqual({ allowed: true });
  await h.run(3000);
  const all = writes(h).slice(from);
  expect(all.slice(0, lines.length)).toEqual(lines);
  for (const token of TOKENS) expect(asked(h, from, token), token).toBe(1);
  expect(offsetsUnread(h.session.state)).toBe(false);
});

it('Spindle off pressed before the M3 has gone out follows it', async () => {
  const h = await ended();
  await runUntil(h, () => !waiting(h) && positioned(h), 1000, 1);
  const from = writes(h).length;
  expect(h.session.request(PRESSES[8]![1])).toEqual({ allowed: true });
  expect(h.session.spindleOffNow()).toEqual({ allowed: true });
  await h.run(3000);
  expect(writes(h).slice(from).filter((w) => /^M\d/.test(w))).toEqual(['M3 S8000', 'M5', 'M9']);
});

it('Stop job: all its own lines go before the reads not sent yet', async () => {
  const h = await readAgainAfterSpindleOn();
  const from = writes(h).length;
  expect(h.session.stopJob()).toEqual({ allowed: true });
  await h.run(3000);
  const all = writes(h).slice(from);
  const end = all.findIndex((w) => w.includes('G90'));
  expect(all[0]).toBe('!');
  expect(all.slice(0, end).filter((w) => /^M/.test(w))).toEqual(['M5', 'M9']);
  expect(all.slice(0, end).filter((w) => TOKENS.some((token) => w === `{"${token}":null}`))).toEqual([]);
  expect(offsetsUnread(h.session.state)).toBe(false);
});

it.each([0, 50, 150, 300, 600])('%s ms into the reads of a new connection, Stop job and Spindle off go before them too', async (after) => {
  for (const press of ['stopJob', 'spindleOffNow'] as const) {
    const h = await ended();
    await h.run(3000);
    await h.session.disconnect();
    void h.session.connect(PORT);
    await runUntil(h, () => h.session.state.base.startsWith('IDLE_'), 5000, 1);
    // As the page does for its settings pages.
    expect(h.session.read(['sys', '1', '2', '3', '4', 'x', 'y', 'z', 'a', 'p1'])).toEqual({ allowed: true });
    await h.run(after);
    const settings = () => h.session.state.queue.filter((q) => ['request', 'seed', 'probeZ', 'report'].includes(q.purpose)).length;
    const waitingReads = settings();
    expect(waitingReads).toBeGreaterThan(10);
    const from = writes(h).length;
    expect(h.session[press]()).toEqual({ allowed: true });
    expect(await runUntil(h, () => writes(h).slice(from).includes('M9'), 5000, 1)).toBe(true);
    // None of the waiting reads has gone out before the last off line.
    expect(settings(), press).toBeGreaterThanOrEqual(waitingReads);
  }
}, 60_000);

it.each(['unit', 'coor', 'ofs'])('no answer to %s, ever: two new tries, then the usual reason and no more reads; a new file or connection helps', async (token) => {
  for (const way of ['file', 'connection']) {
    const h = await ended();
    const from = writes(h).length;
    const { heard } = deafTo(h, token);
    await h.run(25_000);
    expect(asked(h, from, token)).toBe(3);
    expect(h.session.snapshot).toMatchObject({ connectionReads: 'silent', overlays: [] });
    expect(h.session.state.values['ofs']).toMatchObject({ value: null });
    // Its other reads are unknown now, not the values from before the job.
    expect(h.session.state.values['g54']).toMatchObject({ value: null });
    for (const [, request] of [...PRESSES, TYPED]) expect(h.session.request(request)).toMatchObject({ allowed: false, reason: 'No status from the machine.', remedy: 'Wait for it to answer.' });
    for (const stop of [h.session.feedhold(), h.session.stopJob(), h.session.spindleOffNow()]) expect(stop).toEqual({ allowed: true });
    heard();
    await h.run(3000);
    if (way === 'file') expect(h.session.loadJob({ name: 'next.nc', text: JOB })).toEqual({ allowed: true });
    else {
      await h.session.disconnect();
      void h.session.connect(PORT);
    }
    await h.run(4000);
    expect(waiting(h), way).toBe(false);
  }
}, 60_000);

it('no answer to g56, ever: no press waits for it, and it is unknown after one new try', async () => {
  const h = await ended(G10);
  const from = writes(h).length;
  deafTo(h, 'g56');
  await h.run(12_000);
  expect(asked(h, from, 'g56')).toBe(2);
  expect(h.session.state.values['g54']?.value).toMatchObject({ x: 7, y: 8, z: -1 });
  expect(h.session.state.values['g56']).toMatchObject({ value: null });
  expect(h.session.snapshot).toMatchObject({ connectionReads: null, overlays: [] });
  // The override reads, which come after them, are not held up.
  expect(h.session.state.values['mfo']?.at).toBeGreaterThan(h.session.state.offsetsDue!);
  await refreshPosition(h);
  expect(h.session.request(go)).toEqual({ allowed: true });
}, 30_000);

it('after a stopped job without those answers the file is not checked again from old offsets', async () => {
  const h = await running('G21 G90\n' + 'G1 X10 F600\nG1 X0\n'.repeat(20) + 'M30');
  await runUntil(h, () => (h.session.snapshot.job?.acked ?? 0) > 5);
  deafTo(h, 'ofs');
  expect(h.session.stopJob()).toEqual({ allowed: true });
  await h.run(15_000);
  expect(h.session.snapshot.connectionReads).toBe('silent');
  expect(h.session.state.job).toMatchObject({ phase: 'stopped', offsetsReread: true });
  expect(h.session.state.job?.previousEnd).toBeUndefined();
}, 30_000);

it('a limit in the middle of the three: the usual reason, and they are read after Clear alarm', async () => {
  const h = await ended();
  await runUntil(h, () => writes(h).at(-1) === '{"coor":null}', 1000, 1);
  expect(waiting(h)).toBe(true);
  model(h).injectLimitSwitch(2);
  await h.run(1000);
  expect(h.session.snapshot.overlays).toContain('FAULT');
  expect(waiting(h)).toBe(false);
  expect(h.session.ackFault()).toEqual({ allowed: true });
  await h.run(1500);
  expect(h.session.request(go)).not.toMatchObject({ reason: 'Wait a moment.' });
  expect(h.session.request({ intent: 'positionVerify' })).toEqual({ allowed: true });
  expect(h.session.request({ intent: 'clearAlarm' })).toEqual({ allowed: true });
  expect(await runUntil(h, () => !offsetsUnread(h.session.state) && !busy(h), 5000, 5)).toBe(true);
  await refreshPosition(h);
  expect(h.session.request(go)).toEqual({ allowed: true });
}, 30_000);

it('a read the board refuses counts as read, with no value: it is not asked for again and again', async () => {
  const h = await ended();
  await h.run(3000);
  const s = h.session.state;
  const refused = (token: string, at: number) => ({ ...s, values: { ...s.values, [token]: { value: null, status: 100, at } } });
  expect(zeroUnread(refused('ofs', s.offsetsDue!))).toBeNull();
  expect(zeroUnread(refused('ofs', s.offsetsDue! - 1))).toBe('read');
  expect(zeroUnread(refused('g56', s.offsetsDue! - 1))).toBeNull();
  expect(offsetsUnread(refused('g56', s.offsetsDue! - 1))).toBe(true);
  expect(offsetsUnread({ ...s, values: {} })).toBe(true);
  expect(offsetsUnread({ ...s, dialect: null })).toBe(true);
});

it('unloading the file does not make the old offsets good again', async () => {
  const h = await ended(G10);
  expect(h.session.request({ intent: 'loadJob', job: null })).toEqual({ allowed: true });
  expect(h.session.state.job).toBeNull();
  expect(await refusals(h, go)).toBeGreaterThan(0);
  expect(h.session.state.values['ofs']?.value).toMatchObject({ x: 7, y: 8, z: -1 });
});

it('a new connection owes no reads after a job', async () => {
  const h = await ended();
  expect(waiting(h)).toBe(true);
  await h.session.disconnect();
  expect(offsetsUnread(h.session.state)).toBe(false);
  void h.session.connect(PORT);
  await h.run(4000);
  expect(offsetsUnread(h.session.state)).toBe(false);
});

it.each([['jog', { ...jog, distanceMm: 5 }], ['Spindle on', PRESSES[8]![1]]] as const)('after a %s the reads are taken once more, whole, and none in the middle of it', async (_, request) => {
  const h = await ended();
  await runUntil(h, () => writes(h).at(-1) === '{"g54":null}', 1000, 1);
  const from = writes(h).length;
  expect(h.session.request(request)).toEqual({ allowed: true });
  await atRest(h);
  await h.run(3000);
  const all = writes(h).slice(from);
  // A jog's closing line puts the board's modes back.
  const end = all.map((w) => /^(G90|M3)/.test(w)).lastIndexOf(true);
  expect(end).toBeGreaterThanOrEqual(0);
  expect(all.slice(0, end).filter((w) => /^\{"(ofs|g92|coor|g5[4-9]|mfo|sso)":null\}$/.test(w))).toEqual([]);
  const later = all.slice(end);
  for (const token of ['unit', 'coor', 'ofs', 'g92', 'g54', 'g55', 'g56', 'g57', 'g58', 'g59', 'dist', 'plan', 'admo']) {
    expect(later.filter((w) => w === `{"${token}":null}`), token).toHaveLength(1);
  }
  expect(h.session.state.job?.offsetsReread).toBe(true);
  expect(busy(h)).toBe(false);
});

it('the override reads a press displaced are taken after the motion', async () => {
  const h = await ended();
  // The offsets come first, then the overrides.
  await runUntil(h, () => writes(h).at(-1) === '{"mfo":null}', 1000, 1);
  expect(offsetsUnread(h.session.state)).toBe(false);
  const at = h.clock.now();
  expect(h.session.request(home)).toEqual({ allowed: true });
  await runUntil(h, () => h.session.state.base === 'IDLE_HOMED', 60_000);
  await h.run(3000);
  for (const token of ['mfo', 'sso', 'sse']) expect(h.session.state.values[token]?.at, token).toBeGreaterThan(at);
}, 30_000);

it.each([
  ['Set zero', { intent: 'setWorkZero', axes: ['z'] }],
  ['a jog', { ...jog, distanceMm: 5 }],
] as const)('a job that ended in inches: %s between the reads does not mix units into the offsets', async (_, request) => {
  for (const after of [0, 40, 80, 120, 200, 300]) {
    const h = await ended(INCHES);
    await runUntil(h, () => !waiting(h) && positioned(h), 1000, 1);
    await h.run(after);
    const from = writes(h).length;
    expect(h.session.request(request)).toEqual({ allowed: true });
    await atRest(h);
    const written = writes(h).slice(from);
    await h.run(3000);
    // Set zero names the system the board says it is in, and that is read again after the change.
    if (request.intent === 'setWorkZero') expect(written).toContain(`G10 L20 P${h.session.state.live.coor} Z0`);
    expect(inInches(h), `${after} ms`).toEqual([0, 1, 2]);
  }
}, 60_000);

it('a refused press leaves the reads as they are', async () => {
  const h = await ended();
  await runUntil(h, () => writes(h).at(-1) === '{"g54":null}', 1000, 1);
  const { queue } = h.session.state;
  expect(h.session.request({ ...jog, axes: {} }).allowed).toBe(false);
  expect(h.session.state.queue).toEqual(queue);
  expect(await runUntil(h, () => writes(h).at(-1) === LAST, 1000, 1)).toBe(true);
});
