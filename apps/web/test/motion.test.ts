import { describe, expect, it, vi } from 'vitest';
import type { MotionCommand } from '../src/machine-worker/rpc.ts';
import { type LiveView } from '../src/workspace/model.ts';
import { axesText, goToZeroPath, JogController, jogKey, machineZ, motionUi, RENEW_MS, workOffsets } from '../src/workspace/motion.ts';
import { snap, view } from './runMotionHarness.ts';


describe('T-S92: motionUi decides when the motion controls are enabled', () => {
  it('enabled on an approved idle board with the flag on; homing state shown', () => {
    const ui = motionUi(view(snap()));
    expect(ui).toMatchObject({ enabled: true, reason: null, flag: true, homed: false, busy: false, held: false });
    expect(motionUi(view(snap({ live: { home: 1, pos: {}, mpo: {} }, base: 'IDLE_HOMED', missingSwitchAxes: [] }))).homed).toBe(true);
  });

  it('disabled, with a plain reason, in every other case', () => {
    const cases: [LiveView | null, string][] = [
      [null, 'Connect a machine'],
      [view(snap({ base: 'NOT_CONNECTED' })), 'Connect a machine'],
      [view(snap(), false), 'not enabled in this build'],
      [view(snap({ overlays: ['LOST'] })), 'connection is lost'],
      [view(snap({ overlays: ['FAULT'] })), 'fault is latched'],
      [view(snap({ overlays: ['ORPHANED_MOTION'], live: { ...snap().live, machineClass: 'held' } })), 'did not send'],
      [view(snap({ base: 'IDENTIFYING', classification: null })), 'Identifying'],
      [view(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['READ_ONLY'], classification: { dialectId: 'tinyg-en', mode: 'readOnly' } })), 'Read only: firmware 450.01 is not approved.'],
      [view(snap({ overlays: ['STALE'] })), 'No status'],
      [view(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'] })), 'confirm below'],
      [view(snap({ overlays: ['NEEDS_REVIEW'] })), 'Review them first'],
      [view(snap({ base: 'BLOCKED' })), 'not the selected board'],
      [view(snap({ base: 'RUNNING' })), 'job is in progress'],
      [view(snap({ base: 'ALARM' })), 'Clear the alarm'],
      [view(snap({ base: 'HELD', motion: { op: 'jog', phase: 'held', hold: false, held: true, stopping: false } })), 'Resume'],
      [view(snap({ base: 'STOPPING_JOB' })), 'Stopping'],
      [view(snap({ base: 'JOGGING', motion: { op: 'jog', phase: 'feed', hold: true, held: false, stopping: false } })), 'A move is running'],
      [view(snap({ base: 'CONNECTED_UNKNOWN' })), 'only available while the machine is idle'.replace('only', 'Only')],
    ];
    for (const [v, reason] of cases) {
      const ui = motionUi(v);
      expect(ui.enabled, reason).toBe(false);
      expect(ui.reason, reason).toContain(reason);
    }
    expect(motionUi(view(snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'] }))).unknown).toBe(true);
    expect(motionUi(view(snap({ base: 'ALARM' }))).alarm).toBe(true);
    expect(motionUi(view(snap({ base: 'JOGGING', motion: { op: 'jog', phase: 'feed', hold: true, held: false, stopping: false } })))).toMatchObject({ busy: true, holdJog: true });
  });

  it('offsets, machine Z, the Go to zero path (Z first, never lower) and axis names', () => {
    const v = view(snap(), true, [
      { axis: 'x', machine: 12, work: 2 },
      { axis: 'y', machine: null, work: 0 },
      { axis: 'z', machine: -3, work: 1 },
    ]);
    expect(workOffsets(v)).toEqual({ x: 10, z: -4 });
    expect(workOffsets(null)).toEqual({});
    expect(machineZ(v)).toBe(-3);
    expect(machineZ(null)).toBeNull();
    expect(goToZeroPath(['x', 'y', 'z'], -1, -3)).toBe('Z up to machine -1 mm, then X and Y to work 0, then Z down to work 0');
    expect(goToZeroPath(['x'], -10, -3)).toBe('Z stays at machine -3 mm, then X to work 0');
    expect(goToZeroPath(['z'], 0, -3)).toBe('Z down to work 0');
    expect(goToZeroPath(['y'], 5, null)).toBe('Z up to machine 5 mm, then Y to work 0');
    expect(axesText(['x', 'y', 'z'])).toBe('X, Y and Z');
    expect(axesText([])).toBe('');
    const read = view(snap());
    (read.message as { dro: { wcs: { offsets: unknown } } }).dro.wcs.offsets = { x: 1.5 };
    expect(workOffsets(read)).toEqual({ x: 1.5 });
  });
});


describe('T-S89: the jog controller (press, hold, release)', () => {
  function rig(reply: Promise<string | null> = Promise.resolve(null)) {
    const sent: MotionCommand[] = [];
    const intervals = new Map<number, () => void>();
    let next = 1;
    const c = new JogController((m) => { sent.push(m); return reply; }, {
      setInterval: (fn, ms) => {
        expect(ms).toBe(RENEW_MS);
        intervals.set(next, fn);
        return next++;
      },
      clearInterval: (id) => intervals.delete(id as number),
    });
    return { c, sent, intervals };
  }

  it('a step press sends one jog of the chosen size and nothing on release', () => {
    const { c, sent, intervals } = rig();
    c.press({ x: 1 }, { stepMm: 10, feed: 900 });
    c.release();
    expect(sent).toEqual([{ op: 'jog', axes: { x: 1 }, distanceMm: 10, feed: 900 }]);
    expect(intervals.size).toBe(0);
    expect(c.holding).toBe(false);
  });

  it('a hold press starts a hold jog and renews it until released; a second press meanwhile is ignored', async () => {
    const { c, sent, intervals } = rig();
    c.press({ z: -1 }, { stepMm: null, feed: 300 });
    expect(c.holding).toBe(true);
    expect(intervals.size).toBe(1);
    await Promise.resolve();
    for (const fn of intervals.values()) {
      fn();
      fn();
    }
    c.press({ x: 1 }, { stepMm: null, feed: 300 });
    c.release();
    c.release();
    const identity = { owner: 'workspace', holdId: (sent[0] as { holdId: string }).holdId };
    expect(identity.holdId).toBeTruthy();
    expect(sent).toEqual([{ op: 'jog', axes: { z: -1 }, distanceMm: null, feed: 300, ...identity }, { op: 'jogRenew', ...identity }, { op: 'jogRenew', ...identity }, { op: 'jogRelease' }]);
    expect(intervals.size).toBe(0);
  });

  it('a refused press and acceptance after release leave no renewal timer', async () => {
    const refused = rig(Promise.resolve('Busy'));
    const released = rig();
    for (const { c } of [refused, released]) c.press({ x: 1 }, { stepMm: null, feed: 300 });
    released.c.release();
    await Promise.resolve();
    expect(refused.intervals.size + released.intervals.size).toBe(0);
    expect(refused.c.holding).toBe(false);
  });

  it('jog keys: arrows for X and Y, Page Up and Page Down for Z, nothing else', () => {
    expect(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].map(jogKey)).toEqual([{ x: -1 }, { x: 1 }, { y: 1 }, { y: -1 }, { z: 1 }, { z: -1 }]);
    expect(jogKey('Enter')).toBeNull();
    expect(jogKey(' ')).toBeNull();
  });
});

describe('motion refusal precedence', () => {
  it.each(['PORT_REQUEST', 'OPENING', 'READING', 'IDENTIFYING'])('identifies before checking stale status in %s', (base) => {
    expect(motionUi(view(snap({ base, overlays: ['STALE'] }))).reason).toBe('Identifying the board.');
  });

  it.each([
    [['ORPHANED_MOTION', 'FAULT', 'LOST'], 'The connection is lost.'],
    [['ORPHANED_MOTION', 'FAULT'], 'A fault is latched. Use Stop job if needed, then acknowledge the fault.'],
    [['UNKNOWN', 'STALE'], 'No status from the machine. Wait for it to answer.'],
    [['NEEDS_REVIEW', 'UNKNOWN'], 'The previous session ended while connected. Check the machine, then confirm below.'],
  ] as const)('checks %j before the job state', (overlays, reason) => {
    expect(motionUi(view(snap({ base: 'RUNNING', overlays }))).reason).toBe(reason);
  });

  it('after a job that was cut off, says so and asks for no confirmation', () => {
    const s = snap({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'] });
    expect(motionUi(view({ ...s, live: { ...s.live, interruptedJob: true } })).reason).toBe('Position not verified: the last job was cut off.');
  });

  it.each([
    [{ classification: { dialectId: null, mode: 'full', reason: 'conflict' } }, 'Read only: firmware not identified.'],
    [{ classification: { dialectId: 'tinyg-en', mode: 'readOnly' } }, 'Read only: firmware 450.01 is not approved.'],
    [{ overlays: ['READ_ONLY'] }, 'Read only: firmware 450.01 is not approved.'],
    [{ classification: null }, 'Identifying the board.'],
    [{ base: 'HOMING' }, 'Homing. Pause or Stop job ends it.'],
    [{ base: 'JOGGING' }, 'A move is running.'],
    [{ motion: { op: 'jog' } }, 'A move is running.'],
    [{ base: 'HELD', job: { phase: 'paused' } }, 'Not available while a job is in progress.'],
    [{ base: 'PROGRAM_PAUSED', job: { phase: 'toolChange' }, motion: {} }, 'Not available while a job is in progress.'],
    [{ base: 'PROGRAM_PAUSED', job: { phase: 'paused' } }, 'Not available while a job is in progress.'],
    [{ base: 'PROGRAM_PAUSED', job: { phase: 'toolChange' } }, null],
    [{ base: 'IDLE_HOMED' }, null],
  ] as const)('explains the active state %j', (state, reason) => {
    expect(motionUi(view(snap(state))).reason).toBe(reason);
  });
});

it('a 350 ms acceptance delay leaves no 500 ms gap in the held press', async () => {
  vi.useFakeTimers({ now: 0 });
  try {
    const sends: [number, MotionCommand][] = [];
    const controller = new JogController(command => {
      sends.push([Date.now(), command]);
      return new Promise(resolve => setTimeout(resolve, 350, null));
    }, { setInterval: (fn, ms) => setInterval(fn, ms), clearInterval: id => clearInterval(id as ReturnType<typeof setInterval>) });
    controller.press({ x: 1 }, { stepMm: null, feed: 300 });
    await vi.advanceTimersByTimeAsync(501);
    expect(sends.map(([at, command]) => [at, command.op])).toEqual([[0, 'jog'], [200, 'jogRenew'], [400, 'jogRenew']]);
    controller.release();
  } finally { vi.useRealTimers(); }
});
