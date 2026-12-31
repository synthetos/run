import { describe, expect, it, vi } from 'vitest';
import { MachineWorkerHost } from '../src/machine-worker/host.ts';
import { parseRequest, type SnapshotMessage } from '../src/machine-worker/rpc.ts';
import { approvedBuildsFor } from '../src/machine-worker/approval.ts';
import { motionEnabledFor, releaseFor } from '../src/machine-worker/motionFlag.ts';
import { PHASE_1_RELEASE, PHASE_2_RELEASE } from '@synthetos/safety';
import { classifyWith, BoardTransport, EN, source, settle, DESKTOP_NAVIGATOR, COMMITTED_MANIFEST, BENCH_ORIGIN, STAGING_ORIGIN, PRODUCTION_ORIGIN, VALID_NOW } from './machineWorkerFixtures.ts';
import { TestClock } from './machineWorkerClock.ts';

vi.stubGlobal('navigator', DESKTOP_NAVIGATOR);

const EN_MOTION = { ...EN, home: '{"r":{"home":0},"f":[3,0,10]}', unit: '{"r":{"unit":1},"f":[3,0,10]}' };
const commandHost = (t: BoardTransport, origin: string): MachineWorkerHost =>
  new MachineWorkerHost(
    source('fake', () => t),
    new TestClock(),
    undefined,
    { file: COMMITTED_MANIFEST, origin, verify: (f, o) => approvedBuildsFor(f, { origin: o, now: VALID_NOW }) },
    releaseFor(origin),
  );

describe('Phase 2: motion commands through the worker (SAFETY §4.5b, T-S92, T-S93)', () => {
  it('production, staging and loopback share the full release; other origins keep Phase 1', () => {
    for (const o of [BENCH_ORIGIN, 'http://127.0.0.1:4173', 'http://localhost', STAGING_ORIGIN, PRODUCTION_ORIGIN]) {
      expect(motionEnabledFor(o), o).toBe(true);
      // Phase 2 composed with the settings-write, jobs and flasher switches: all on in the staging environment.
      expect(releaseFor(o)).toMatchObject({ ...PHASE_2_RELEASE, name: 'Phase 2 + settings writes + jobs + flasher', settings: true, jobs: true, flash: true });
    }
    for (const o of ['http://run.synthetos.com', 'https://localhost:8793', 'https://run-abc.workers.dev', 'http://10.0.0.2:8793', 'null', '']) {
      expect(motionEnabledFor(o), o).toBe(false);
      expect(releaseFor(o)).toBe(PHASE_1_RELEASE);
    }
  });

  it.each([BENCH_ORIGIN, PRODUCTION_ORIGIN])('%s: a jog reaches the board; the snapshot carries the flag', async origin => {
    const t = new BoardTransport(undefined, EN_MOTION);
    const host = commandHost(t, origin);
    expect((await classifyWith(t, host)).mode).toBe('full');
    expect(host.session.snapshot.base).toBe('IDLE_UNHOMED');
    const reply = await host.handle({ v: 3, kind: 'motion', command: { op: 'jog', axes: { x: 1 }, distanceMm: 0.1, feed: 600 } });
    expect(reply).toMatchObject({ ok: true, kind: 'motion' });
    await settle();
    // The jog's units line goes first, on its own answered line (independent review 2026-11-03, R2); the piece follows its answer.
    expect(t.writes).toContain('G21\n');
    const posted: SnapshotMessage[] = [];
    await host.handle({ v: 3, kind: 'subscribe' }, { postMessage: (m) => posted.push(m) });
    expect(posted.at(-1)?.motion).toBe(true);
  });
});

describe('Motion command dispatch', () => {
  it('every command maps to its session intent; an unknown origin refuses them all and writes nothing', async () => {
    const commands = [
      { op: 'jogRenew', owner: 'workspace', holdId: 'one' },
      { op: 'jogRelease' },
      { op: 'spindleOn', direction: 'cw', rpm: 1000 },
      { op: 'coolantOn', which: 'mist' },
      { op: 'spindleOff' },
      { op: 'coolantOff' },
      { op: 'goToZero', axes: ['z'], safeZ: 0 },
      { op: 'resume' },
      { op: 'clearAlarm' },
      { op: 'positionVerify' },
    ] as const;
    const t = new BoardTransport(undefined, EN_MOTION);
    const host = commandHost(t, BENCH_ORIGIN);
    await classifyWith(t, host);
    const outcomes = [];
    for (const command of commands) outcomes.push((await host.handle({ v: 3, kind: 'motion', command })).ok);
    // Allowed now: release (nothing to release), spindle and coolant on and off, go to zero. Refused: no hold jog to
    // renew, no hold to resume, no alarm to clear, no UNKNOWN to verify.
    expect(outcomes).toEqual([false, true, true, true, true, true, true, false, false, false]);
    // The changes (amendment 2026-11-02) each run to their read-back before anything else moves: one host each.
    const changes = [
      { op: 'setZero', axes: ['x'] },
      { op: 'tempOffset', axes: ['x'] },
      { op: 'clearTempOffset' },
      { op: 'selectCoord', system: 2 },
      { op: 'setPosition', axes: ['x', 'y', 'z'] },
    ] as const;
    const lines = ['G10 L20 P1 X0\n', 'G92 X0\n', 'G92.1\n', 'G55\n', 'G28.3 X0 Y0 Z0\n'];
    for (const [i, command] of changes.entries()) {
      const ct = new BoardTransport(undefined, EN_MOTION);
      const ch = commandHost(ct, BENCH_ORIGIN);
      await classifyWith(ct, ch);
      const r = await ch.handle({ v: 3, kind: 'motion', command });
      expect(r.ok, `${command.op} ${JSON.stringify(r)}`).toBe(true);
      await settle();
      expect(ct.writes, command.op).toContain(lines[i]);
    }
    // Homing needs its axis settings read: without them it is refused with the reason.
    expect(await host.handle({ v: 3, kind: 'motion', command: { op: 'home', axes: ['x'] } })).toMatchObject({ ok: false, code: 'denied' });

    const p = new BoardTransport();
    const prod = commandHost(p, 'https://unknown.example');
    await classifyWith(p, prod);
    const before = p.writes.filter((w) => !w.startsWith('{')).length;
    for (const command of [{ op: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 }, { op: 'home', axes: ['x'] }, { op: 'setZero', axes: ['x'] }, { op: 'tempOffset', axes: ['x'] }, { op: 'clearTempOffset' }, { op: 'selectCoord', system: 2 }, { op: 'setPosition', axes: ['x'] }, ...commands.filter((c) => c.op !== 'jogRelease' && c.op !== 'spindleOff' && c.op !== 'coolantOff' && c.op !== 'positionVerify')]) {
      const reply = await prod.handle({ v: 3, kind: 'motion', command });
      expect(reply.ok, command.op).toBe(false);
    }
    await settle();
    expect(p.writes.filter((w) => !w.startsWith('{')).length).toBe(before);
  });
});

describe('Motion command validation', () => {
  it('parses motion commands strictly', () => {
    const ok = [
      { op: 'jog', axes: { x: 1, y: -1 }, distanceMm: null, owner: 'workspace', holdId: 'one', feed: 600 },
      { op: 'goToZero', axes: ['x', 'y', 'z'], safeZ: -1 },
      { op: 'setZero', axes: ['a'] },
      { op: 'spindleOn', direction: 'ccw', rpm: 5000 },
      { op: 'coolantOn', which: 'flood' },
      { op: 'resume' },
      { op: 'home', axes: ['z', 'x'] },
      { op: 'setPosition', axes: ['x'] },
      { op: 'tempOffset', axes: ['y'] },
      { op: 'clearTempOffset' },
      { op: 'selectCoord', system: 6 },
      // H91: a typed line with the user's answers; the session parses and decides it.
      { op: 'typedMove', line: 'G0 X10', travel: null, lowZ: null },
      { op: 'typedMove', line: 'G0 X160', travel: 'line 1: X would reach machine 160 mm', lowZ: 'asTyped' },
      { op: 'typedMove', line: 'G0 X1', travel: null, lowZ: 'raise' },
    ];
    for (const command of ok) expect(parseRequest({ v: 3, kind: 'motion', command }), JSON.stringify(command)).not.toBeNull();
    const bad: unknown[] = [
      null,
      [],
      { op: 'jog', axes: { x: 1 }, distanceMm: 1 },
      { op: 'jog', axes: { x: 2 }, distanceMm: 1, feed: 1 },
      { op: 'jog', axes: { w: 1 }, distanceMm: 1, feed: 1 },
      { op: 'jog', axes: {}, distanceMm: 1, feed: 1 },
      { op: 'jog', axes: [], distanceMm: 1, feed: 1 },
      { op: 'jog', axes: { x: 1 }, distanceMm: Number.NaN, feed: 1 },
      { op: 'jog', axes: { x: 1 }, distanceMm: 1, feed: Number.POSITIVE_INFINITY },
      { op: 'goToZero', axes: ['x', 'x'], safeZ: 0 },
      { op: 'goToZero', axes: [], safeZ: 0 },
      { op: 'goToZero', axes: 'x', safeZ: 0 },
      { op: 'goToZero', axes: ['q'], safeZ: 0 },
      { op: 'goToZero', axes: ['x'] },
      { op: 'setZero', axes: ['x'], extra: 1 },
      { op: 'spindleOn', direction: 'up', rpm: 1 },
      { op: 'spindleOn', direction: 'cw', rpm: '1' },
      { op: 'coolantOn', which: 'air' },
      { op: 'resume', now: true },
      { op: 'home', axes: [] },
      { op: 'home', axes: ['x'], extra: 1 },
      { op: 'clearTempOffset', axes: ['x'] },
      { op: 'selectCoord', system: 0 },
      { op: 'selectCoord', system: 7 },
      { op: 'selectCoord', system: 1.5 },
      { op: 'selectCoord' },
      { op: 'raw', line: 'G0 X0' },
      { op: 'typedMove', line: 'G0 X1' },
      { op: 'typedMove', line: 7, travel: null, lowZ: null },
      { op: 'typedMove', line: 'x'.repeat(255), travel: null, lowZ: null },
      { op: 'typedMove', line: 'G0 X1', travel: 5, lowZ: null },
      { op: 'typedMove', line: 'G0 X1', travel: 'x'.repeat(1001), lowZ: null },
      { op: 'typedMove', line: 'G0 X1', travel: null, lowZ: 'up' },
      { op: 'typedMove', line: 'G0 X1', travel: null, lowZ: null, extra: 1 },
      Object.create({ op: 'resume' }) as unknown,
    ];
    for (const command of bad) expect(parseRequest({ v: 3, kind: 'motion', command }), JSON.stringify(command)).toBeNull();
    expect(parseRequest({ v: 3, kind: 'motion', command: { op: 'resume' }, extra: 1 })).toBeNull();
  });
});

describe('Probe Z command dispatch', () => {
  it('Probe Z commands parse with exact keys and reach the session, which decides each (SAFETY §4.5c)', async () => {
    for (const command of [{ op: 'probeTouch', thicknessMm: 12.7, depthMm: 5, feed: 25 }, { op: 'probeStart', confirm: true }, { op: 'probeRetest' }, { op: 'probeCancel' }, { op: 'probePlateOff' }]) {
      expect(parseRequest({ v: 3, kind: 'motion', command }), JSON.stringify(command)).not.toBeNull();
    }
    const bad: unknown[] = [
      { op: 'probeTouch', thicknessMm: 12.7, depthMm: 5 },
      { op: 'probeTouch', thicknessMm: '12.7', depthMm: 5, feed: 25 },
      { op: 'probeTouch', thicknessMm: 12.7, depthMm: Number.NaN, feed: 25 },
      { op: 'probeTouch', thicknessMm: 12.7, depthMm: 5, feed: 25, extra: 1 },
      { op: 'probeStart' },
      { op: 'probeStart', confirm: 'yes' },
      { op: 'probeStart', confirm: false },
      { op: 'probeRetest', now: true },
      { op: 'probeCancel', step: 'x' },
      { op: 'probePlateOff', plate: true },
    ];
    for (const command of bad) expect(parseRequest({ v: 3, kind: 'motion', command }), JSON.stringify(command)).toBeNull();
    const t = new BoardTransport(undefined, EN_MOTION);
    const host = commandHost(t, BENCH_ORIGIN);
    await classifyWith(t, host);
    const reply = async (command: unknown): Promise<unknown> => host.handle({ v: 3, kind: 'motion', command } as never);
    // The session decides: a plan over the limits is refused with its reason (never a placeholder); a good one starts the touch test.
    expect(await reply({ op: 'probeTouch', thicknessMm: 12.7, depthMm: 50, feed: 25 })).toMatchObject({ ok: false, code: 'denied', decision: { reason: 'Depth limit can be 1 to 15 mm.' } });
    expect(await reply({ op: 'probeStart', confirm: true })).toMatchObject({ ok: false, decision: { reason: 'The touch test has not passed.' } });
    expect(await reply({ op: 'probeRetest' })).toMatchObject({ ok: false, decision: { reason: 'There is no touch test to repeat.' } });
    expect(await reply({ op: 'probeCancel' })).toMatchObject({ ok: false, decision: { reason: 'There is nothing to cancel.' } });
    expect(await reply({ op: 'probePlateOff' })).toMatchObject({ ok: true });
    expect(await reply({ op: 'probeTouch', thicknessMm: 12.7, depthMm: 5, feed: 25 })).toMatchObject({ ok: true });
    expect(await reply({ op: 'probeCancel' })).toMatchObject({ ok: true });
    const posted: SnapshotMessage[] = [];
    await host.handle({ v: 3, kind: 'subscribe' }, { postMessage: (m) => posted.push(m) });
    expect(posted.at(-1)?.snapshot.probeZ).toMatchObject({ block: null, step: 'result', outcome: { kind: 'cancelled' }, plateOut: true });
    expect(await reply({ op: 'probePlateOff' })).toMatchObject({ ok: true });
  });
});

describe('Phase 3: job commands through the worker (SAFETY §4.4a, T-S117)', () => {
  it('production, staging and loopback have jobs; unknown origins do not', () => {
    for (const o of [BENCH_ORIGIN, STAGING_ORIGIN, PRODUCTION_ORIGIN]) expect(releaseFor(o).jobs, o).toBe(true);
    for (const o of ['https://run-abc.workers.dev', '']) expect(releaseFor(o).jobs, o).toBeUndefined();
  });

  it.each([BENCH_ORIGIN, PRODUCTION_ORIGIN])('%s: jobs reach the session; unknown origins refuse without writes', async origin => {
    const p = new BoardTransport();
    const prod = commandHost(p, 'https://unknown.example');
    await classifyWith(p, prod);
    const before = p.writes.length;
    for (const command of [
      { op: 'load', name: 'a.nc', text: 'G0 X1\nM30', c22: false },
      { op: 'start', breakpoints: [], confirm: { unhomed: true, workZero: true, spindle: true, travel: null } },
      { op: 'resume', skip: false, spindleRestart: false },
      { op: 'breakpoints', lines: [3] },
      { op: 'unload' },
    ] as const) {
      const reply = await prod.handle({ v: 3, kind: 'job', command });
      expect(reply, command.op).toMatchObject({ ok: false, code: 'denied' });
    }
    expect(await prod.handle({ v: 3, kind: 'job', command: { op: 'lineModeMemory', epoch: prod.session.snapshot.epoch, remembered: 0 } })).toEqual({ v: 3, ok: true, kind: 'job' });
    await settle();
    expect(p.writes.length).toBe(before);
    const posted: SnapshotMessage[] = [];
    await prod.handle({ v: 3, kind: 'subscribe' }, { postMessage: (m) => posted.push(m) });
    expect(posted.at(-1)).toMatchObject({ jobs: false, jobElapsedMs: null });
    const t = new BoardTransport(undefined, EN_MOTION);
    const bench = commandHost(t, origin);
    await classifyWith(t, bench);
    const benchPosted: SnapshotMessage[] = [];
    await bench.handle({ v: 3, kind: 'subscribe' }, { postMessage: (m) => benchPosted.push(m) });
    expect(benchPosted.at(-1)?.jobs).toBe(true);
    const writes = t.writes.length;
    expect(await bench.handle({ v: 3, kind: 'job', command: { op: 'unload' } })).toEqual({ v: 3, ok: true, kind: 'job' });
    await settle();
    expect(t.writes.length).toBe(writes);
    // Start with nothing loaded is refused by the session, with its reason.
    expect(await bench.handle({ v: 3, kind: 'job', command: { op: 'start', breakpoints: [], confirm: { unhomed: true, workZero: true, spindle: true, travel: null } } })).toMatchObject({ ok: false, code: 'denied', message: 'No job is loaded and checked.' });
  });
});

describe('Job command validation', () => {
  it('parses job commands strictly', () => {
    const good = [
      { op: 'load', name: 'a.nc', text: 'G0', c22: true },
      { op: 'unload' },
      { op: 'start', breakpoints: [1, 2], confirm: { unhomed: false, workZero: true, spindle: false, travel: 'line 2: X would reach machine 200 mm' } },
      { op: 'resume', skip: true, spindleRestart: false },
      { op: 'breakpoints', lines: [] },
      { op: 'lineModeMemory', epoch: 3, remembered: null },
      { op: 'lineModeMemory', epoch: 3, remembered: 1 },
    ];
    for (const command of good) expect(parseRequest({ v: 3, kind: 'job', command }), JSON.stringify(command)).not.toBeNull();
    const bad: unknown[] = [
      { op: 'load', name: '', text: 'G0', c22: false },
      { op: 'load', name: 'a', text: '', c22: false },
      { op: 'load', name: 'a', text: 'G0', c22: 'no' },
      { op: 'load', name: 'a'.repeat(201), text: 'G0', c22: false },
      { op: 'load', name: 'a', text: 'G0' },
      { op: 'unload', now: true },
      ...[-1, 1.5, '1', null].map(stops => ({ op: 'start', breakpoints: [], confirm: { unhomed: false, workZero: true, spindle: false, travel: null }, stops })),
      { op: 'start', breakpoints: [0], confirm: { unhomed: false, workZero: true, spindle: false, travel: null } },
      { op: 'start', breakpoints: [1.5], confirm: { unhomed: false, workZero: true, spindle: false, travel: null } },
      { op: 'start', breakpoints: 'x', confirm: { unhomed: false, workZero: true, spindle: false, travel: null } },
      { op: 'start', breakpoints: [], confirm: { unhomed: 'yes', workZero: true, spindle: false, travel: null } },
      { op: 'start', breakpoints: [], confirm: { unhomed: false, workZero: true, spindle: false, travel: true } },
      { op: 'start', breakpoints: [], confirm: { unhomed: false, workZero: true, spindle: false, travel: 'x'.repeat(601) } },
      { op: 'start', breakpoints: [], confirm: { unhomed: false, workZero: true, spindle: false } },
      { op: 'start', breakpoints: [], confirm: { unhomed: false, workZero: true } },
      { op: 'start', breakpoints: [] },
      { op: 'resume', skip: 1, spindleRestart: false },
      { op: 'resume' },
      { op: 'breakpoints', lines: new Array(1001).fill(1) },
      { op: 'lineModeMemory', epoch: -1, remembered: 0 },
      { op: 'lineModeMemory', epoch: 1, remembered: 2 },
      { op: 'lineModeMemory', epoch: 1.5, remembered: 0 },
      { op: 'stream', line: 'G0 X0' },
      'load',
    ];
    for (const command of bad) expect(parseRequest({ v: 3, kind: 'job', command }), JSON.stringify(command)).toBeNull();
    expect(parseRequest({ v: 3, kind: 'job', command: { op: 'unload' }, extra: 1 })).toBeNull();
  });
});
