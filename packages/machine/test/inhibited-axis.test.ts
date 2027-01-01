/**
 * Bench, 2027-01-01 (IN-1): with A inhibited (`$aam=2`) at 5 degrees, a jog of X turned A's motor back to step 0, and
 * out again after the mode was changed back; on Z the same jump stopped the board. The Terminal refused such a move,
 * the buttons did not. One rule now stands before every motion. `motors` is where the simulated motors really are.
 */
import { describe, expect, it } from 'vitest';
import { zeroRecord, type SessionIntent, type SessionState } from '../src/index.ts';
import { inhibitedBlock, stepsCounted, withInhibitedAxes } from '../src/session/inhibitedAxes.ts';
import type { SettingWriteState } from '../src/session/settingWriteTypes.ts';
import { JOBS_RELEASE_NO_FI, confirmFor, load, runUntil } from './jobHarness.ts';
import { TOUCH, probeHarness } from './probeHarness.ts';
import { RESET, acknowledged, again, connected, done, pulled, setPosition, type Board } from './restartHarness.ts';
import type { Harness } from './sessionHarness.ts';

const AWAY = 'A is inhibited (aam=2) and it reads 5. Motion stays blocked until A reads 0.';
const LEFT = 'The motor of A may not be where its position says. Motion stays blocked until A is re-homed or its position is set.';
const JOG = { intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 } as const;
const JOG_Y = { ...JOG, axes: { y: 1 } } as const;
const SET_A = { intent: 'setMachinePosition', axes: ['a'] } as const;
const refusal = (reason: string) => ({ allowed: false, reason });
const motor = (h: Harness, axis: number) => h.device.snapshot().motors[axis] as number;
const A = 3;

async function write(h: Harness, key: string, value: number): Promise<void> {
  expect(h.session.writeSetting(key, value)).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.snapshot.settingWrite?.outcome === 'verified')).toBe(true);
  await h.run(500);
}

/** A typed move, with "Move anyway" where the travel cannot be checked. */
async function typed(h: Harness, line: string): Promise<void> {
  const request = { intent: 'typedMove', line, lowZ: 'asTyped' } as const;
  await done(h, request);
  const travel = h.session.snapshot.notices.typed?.travel?.text;
  if (travel !== undefined) await done(h, { ...request, travel });
  expect(h.session.snapshot.notices.typed?.kind).toBe('done');
}

/** An edge-next board with a probe input and a homing switch on X. */
async function board(eeprom: Readonly<Record<string, number>> = {}): Promise<Harness> {
  const h = await probeHarness({
    eeprom: { xam: 1, yam: 1, zam: 1, aam: 1, xsn: 1, xsv: 1500, xtm: 150, ...eeprom },
    session: { release: { ...JOBS_RELEASE_NO_FI, settings: true } },
  });
  h.session.read(['x', 'y', 'z', 'a', 'b', 'c']);
  await h.run(500);
  return h;
}

/** A stands at 5 degrees with its motor there, then its mode is set to inhibited. */
async function inhibited(): Promise<Harness> {
  const h = await board();
  await typed(h, 'G1 A5 F500');
  expect(motor(h, A)).toBeCloseTo(5, 3);
  await write(h, 'aam', 2);
  return h;
}

/** The same, and the mode is back at standard: nothing the board reports shows that its step count is another one. */
async function left(): Promise<Harness> {
  const h = await inhibited();
  await write(h, 'aam', 1);
  return h;
}

const MOVES: readonly (readonly [string, SessionIntent])[] = [
  ['a step', JOG],
  ['a held button', { intent: 'jog', axes: { x: 1 }, distanceMm: null, feed: 600, owner: 'workspace', holdId: 'h1' }],
  ['Go to zero', { intent: 'goToZero', axes: ['x', 'y'], safeZ: 0 }],
  ['homing of another axis', { intent: 'home', axes: ['x'] }],
  ['Probe Z', TOUCH],
];

describe('while an axis is inhibited away from 0', () => {
  it.each(MOVES)('%s is refused, and its motor stays', async (_name, request) => {
    const h = await inhibited();
    expect(h.session.request(request)).toMatchObject(refusal(AWAY));
    await h.run(3000);
    expect(motor(h, A)).toBeCloseTo(5, 3);
  });

  it('a file does not start', async () => {
    const h = await inhibited();
    await load(h, 'G21 G90\nG1 X5 F600\nM30');
    expect(h.session.snapshot.job?.report?.blocks[0]?.rule).toBe('inhibited-axis');
    expect(h.session.startJob([], confirmFor(h)).allowed).toBe(false);
    await h.run(3000);
    expect(motor(h, A)).toBeCloseTo(5, 3);
  });

  it('a typed move is refused', async () => {
    const h = await inhibited();
    expect(h.session.request({ intent: 'typedMove', line: 'G1 X2 F600' })).toMatchObject(refusal(AWAY));
    await h.run(3000);
    expect(motor(h, 0)).toBe(0);
    expect(motor(h, A)).toBeCloseTo(5, 3);
  });

  it('setting its position is the way out, also without a machine that has an A', async () => {
    const h = await inhibited();
    await done(h, SET_A);
    await done(h, JOG);
    expect(motor(h, 0)).toBeCloseTo(1, 3);
    expect(motor(h, A)).toBeCloseTo(5, 3);
  });
});

describe('after an axis was inhibited', () => {
  it.each(MOVES)('%s is refused until its position is set', async (_name, request) => {
    const h = await left();
    expect(h.session.request(request)).toMatchObject(refusal(LEFT));
    await h.run(3000);
    expect(motor(h, A)).toBeCloseTo(5, 3);
  });

  it('a file does not start', async () => {
    const h = await left();
    await load(h, 'G21 G90\nG1 X5 F600\nM30');
    expect(h.session.startJob([], confirmFor(h))).toMatchObject(refusal(LEFT));
  });

  it('a typed move is refused, a typed wait is not', async () => {
    const h = await left();
    expect(h.session.request({ intent: 'typedMove', line: 'G1 X2 F600' })).toMatchObject(refusal(LEFT));
    expect(h.session.request({ intent: 'typedMove', line: 'G4 P0.1' })).toEqual({ allowed: true });
  });

  it('setting its position puts the step count right: the next move leaves the motor where it is', async () => {
    const h = await left();
    await done(h, SET_A);
    await done(h, JOG);
    expect(motor(h, 0)).toBeCloseTo(1, 3);
    expect(motor(h, A)).toBeCloseTo(5, 3);
  });

  it('the position of other axes does not settle it', async () => {
    const h = await left();
    await done(h, { intent: 'setMachinePosition', axes: ['x', 'y', 'z'] });
    expect(h.session.request(JOG)).toMatchObject(refusal(LEFT));
  });

  it('its own homing is allowed, starts without a jump, and settles it', async () => {
    const h = await board();
    await typed(h, 'G1 X5 F500');
    await write(h, 'xam', 2);
    await write(h, 'xam', 1);
    expect(h.session.request(JOG_Y).allowed).toBe(false);
    expect(h.session.snapshot.positionCount.inhibitedReasons).toMatchObject([{ axis: 'x', needsZero: false }]);
    expect(h.session.request({ intent: 'home', axes: ['x'] })).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.state.notices.homedAxes?.includes('x') === true, 60_000)).toBe(true);
    await h.run(500);
    expect(h.session.snapshot.positionCount.inhibitedReasons).toBeUndefined();
    expect(h.session.request(JOG_Y)).toEqual({ allowed: true });
  });

  it('is kept over a new connection, and in the record of the board', async () => {
    const h = await left();
    await pulled(h);
    h.session.request({ intent: 'positionVerify' });
    await h.run(500);
    expect(zeroRecord(h.session.state.positionCount).inhibited).toEqual(['a']);
    expect(h.session.request(JOG)).toMatchObject(refusal(LEFT));
  });

  it('a page that knows it only from the record refuses too', async () => {
    const h = await board();
    const id = h.session.state.positionCount.id as string;
    const record = zeroRecord(h.session.state.positionCount);
    h.session.disconnect();
    await h.run(500);
    await again(h, { zeroRecords: new Map([[id, { ...record, inhibited: ['a'] }]]) });
    expect(h.session.request(JOG)).toMatchObject(refusal(LEFT));
  });

  it('a restart of the board ends it: position and step count both begin at 0', async () => {
    const h = await left();
    expect(h.session.state.positionCount.inhibited).toEqual(['a']);
    h.device.receive(RESET, false);
    await h.run(6000);
    await acknowledged(h);
    expect(h.session.state.positionCount.inhibited ?? []).toEqual([]);
  });
});

it('an inhibited axis that reads 0 stops nothing', async () => {
  const h = await board({ aam: 2 });
  expect(h.session.request(JOG)).toEqual({ allowed: true });
});

it('an axis that is in radius mode, or is switched off, stops nothing', async () => {
  const h = await board({ aam: 3 });
  await typed(h, 'G1 A0.1 F500');
  await write(h, 'aam', 0);
  expect(h.session.request(JOG)).toEqual({ allowed: true });
  await h.run(3000);
  // Without a machine that has an A, its position is set only as the way out.
  expect(h.session.request(SET_A)).toMatchObject(refusal('Choose a machine on the Job page first.'));
});

it('a mode that was written and not read back counts as inhibited', async () => {
  const h = await board();
  expect(h.session.writeSetting('aam', 2)).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.settingWrite?.phase === 'readback', 3000, 0.1)).toBe(true);
  expect(h.session.state.positionCount.inhibited).toEqual(['a']);
});

describe('the answer to the write of the mode is lost (IA-1)', () => {
  /** X at 5, and the write of its mode just put on the line, with nothing heard from the board any more. */
  async function unanswered(value = 2): Promise<Board> {
    const b = await connected({}, { eeprom: { xam: 1, yam: 1, zam: 1, aam: 1, xtm: 150 } });
    b.h.session.read(['x', 'y', 'z', 'a']);
    await b.h.run(500);
    await setPosition(b.h);
    await typed(b.h, 'G1 X5 F500');
    expect(b.h.session.writeSetting('xam', value)).toEqual({ allowed: true });
    expect(await runUntil(b.h, () => b.h.session.state.settingWrite?.phase === 'writing', 3000, 0.1)).toBe(true);
    b.mute(true);
    return b;
  }
  const ended = ({ h }: Board, outcome: string) => runUntil(h, () => h.session.state.settingWrite?.outcome === outcome, 20_000);
  const LEFT_X = LEFT.replace('of A', 'of X').replace('until A', 'until X');

  it('no answer: the next step is refused, and no motor moves by itself', async () => {
    const b = await unanswered();
    expect(await ended(b, 'unconfirmed')).toBe(true);
    b.mute(false);
    await b.h.run(1000);
    expect(b.h.session.state.positionCount.inhibited).toEqual(['x']);
    expect(b.h.session.request(JOG_Y)).toMatchObject({ allowed: false });
    await b.h.run(3000);
    expect(motor(b.h, 0)).toBeCloseTo(5, 3);
  });

  it('the connection goes: it is remembered on the next one, and in the record of the board', async () => {
    const b = await unanswered();
    b.h.endpoint.disconnect();
    expect(await ended(b, 'interrupted')).toBe(true);
    expect(zeroRecord(b.h.session.state.positionCount).inhibited).toEqual(['x']);
  });

  it.each([['also while that write is the last one', false], ['also after its mode was changed back', true]])('setting the position ends it, %s', async (_name, back) => {
    const b = await unanswered();
    expect(await ended(b, 'unconfirmed')).toBe(true);
    b.mute(false);
    await b.h.run(1000);
    if (back) await write(b.h, 'xam', 1);
    expect(b.h.session.request(JOG_Y)).toMatchObject(refusal(LEFT_X));
    await setPosition(b.h);
    await done(b.h, JOG_Y);
    expect(motor(b.h, 0)).toBeCloseTo(5, 3);
    expect(motor(b.h, 1)).toBeCloseTo(1, 3);
  });

  it('the board says that it did not save it: it may hold it until a restart', async () => {
    const b = await unanswered();
    const { state } = b.h.session;
    const over = (outcome: 'rejected', exception?: number) => withInhibitedAxes(state, { effects: [], state: {
      ...state, settingWrite: { ...state.settingWrite as SettingWriteState, phase: 'done', outcome, ...(exception === undefined ? {} : { exception }) },
    } }).state.positionCount.inhibited;
    expect(over('rejected', 9)).toEqual(['x']);
    expect(over('rejected')).toBeUndefined();
  });

  it('another mode is nothing to remember', async () => {
    const b = await unanswered(0);
    expect(await ended(b, 'unconfirmed')).toBe(true);
    expect(b.h.session.state.positionCount.inhibited ?? []).toEqual([]);
  });

  it('the board restarts in the middle of it: position and step count both begin at 0', async () => {
    const b = await unanswered();
    b.mute(false);
    b.h.device.receive(RESET, false);
    expect(await ended(b, 'interrupted')).toBe(true);
    expect(b.h.session.state.positionCount.inhibited ?? []).toEqual([]);
  });
});

it('in a file that names an inhibited axis, a jog at the tool change goes on: its motor stays at step 0', async () => {
  const h = await board({ aam: 2 });
  await load(h, 'G21 G90\nG1 X2 A5 F600\nT2 M6\nG1 X0 F600\nM30');
  expect(h.session.startJob([], confirmFor(h))).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.job?.phase === 'toolChange')).toBe(true);
  await h.run(1000);
  expect(h.device.snapshot().position[A]).toBe(5);
  expect(h.session.request(JOG)).toEqual({ allowed: true });
  await h.run(3000);
  expect(motor(h, A)).toBe(0);
});

it('B has no button of its own: any machine zero counts its motor again, once its mode is changed', async () => {
  const h = await board();
  const { state } = h.session;
  const at = (bam: number, b: number) => ({
    ...state, live: { ...state.live, mpo: { ...state.live.mpo, b } },
    values: { ...state.values, bam: { value: bam, status: 0, at: Infinity } }, positionCount: { ...state.positionCount, inhibited: ['b'] as const },
  });
  const set = (from: SessionState): SessionState => {
    const t = { s: from, set: (patch: Partial<SessionState>) => { t.s = { ...t.s, ...patch }; } };
    stepsCounted(t, ['x']);
    return t.s;
  };
  expect(inhibitedBlock(set(at(2, 4)))).toEqual({
    reason: 'B is inhibited (bam=2) and it reads 4. Motion stays blocked until B reads 0.', remedy: 'Change its mode on the Board page, then set machine zero.',
  });
  expect(inhibitedBlock(at(1, 4))?.reason).toContain('The motor of B may not be');
  expect(inhibitedBlock(set(at(1, 4)))).toBeNull();
});

it('an inhibited axis whose position is not known stops motion as well', async () => {
  const h = await board({ aam: 2 });
  const { state } = h.session;
  const { a: _gone, ...mpo } = state.live.mpo;
  expect(inhibitedBlock({ ...state, live: { ...state.live, mpo } })?.reason).toBe('A is inhibited (aam=2) and its position is not known. Motion stays blocked until A reads 0.');
});

it('Z is no different', async () => {
  const h = await board();
  await typed(h, 'G1 Z0.5 F100');
  await write(h, 'zam', 2);
  expect(h.session.request(JOG)).toMatchObject(refusal('Z is inhibited (zam=2) and it reads 0.5. Motion stays blocked until Z reads 0.'));
});

it('reports every Start refusal and retires each one with its cause', async () => {
  const h = await board();
  await typed(h, 'G1 X5 A5 F500');
  await write(h, 'xam', 2);
  await write(h, 'aam', 2);
  await write(h, 'xam', 1);
  const reasons = () => h.session.snapshot.positionCount.inhibitedReasons?.map(r => r.cause + ' ' + r.until) ?? [];
  expect(reasons()).toEqual([
    'The motor of X may not be where its position says. Motion stays blocked until X is re-homed or its position is set.',
    AWAY,
  ]);
  await done(h, { intent: 'setMachinePosition', axes: ['x'] });
  expect(reasons()).toEqual([AWAY]);
  await write(h, 'aam', 1);
  expect(reasons()).toEqual([LEFT]);
  await done(h, SET_A);
  expect(reasons()).toEqual([]);
});

const MOVE_FILE = 'G21 G90\nG1 X5 F600\nM30';

it('reports both a work zero set under G92 and an inhibited motor away from zero', async () => {
  const h = await inhibited();
  const { id } = h.session.state.positionCount;
  const record = zeroRecord(h.session.state.positionCount);
  h.session.disconnect();
  await h.run(500);
  await again(h, { zeroRecords: new Map([[id as string, { ...record, shifted: { 1: { x: true } } }]]) });
  await load(h, MOVE_FILE);
  const view = h.session.snapshot.positionCount;
  expect(view.inhibitedReasons).toMatchObject([{ axis: 'a', needsZero: true }]);
  expect(view.zeros).toMatchObject({ 1: { x: 'g92' } });
  await done(h, SET_A);
  expect(h.session.snapshot.positionCount.inhibitedReasons).toBeUndefined();
  expect(h.session.snapshot.positionCount.start).toMatchObject({ systems: [1], axes: ['x'], text: 'Set X zero again.' });
  expect(h.session.startJob([], confirmFor(h))).toMatchObject(refusal('Set X zero again.'));
});

it('keeps a later unrelated rule after thousands of inhibited moves in a bounded report', async () => {
  const h = await inhibited();
  await load(h, 'G21 G90\n' + 'G1 X5 F600\n'.repeat(2000) + 'G38.2\nM30');
  const report = h.session.snapshot.job?.report;
  expect(report?.counts.block).toBeGreaterThan(2000);
  expect(report?.blocks.length).toBeLessThanOrEqual(8);
  expect(report?.blocks.find(b => b.line === 2002)?.rule).toBeTruthy();
  expect(report?.blocks.every(b => b.rule)).toBe(true);
});

it.each(['file first', 'position first'])('%s: the check before Start uses the new position', async order => {
  const h = await inhibited();
  if (order === 'file first') {
    await load(h, MOVE_FILE);
    expect(h.session.snapshot.job?.phase).toBe('blocked');
  }
  await done(h, SET_A);
  if (order === 'position first') await load(h, MOVE_FILE);
  expect(h.session.snapshot.positionCount.inhibitedReasons).toBeUndefined();
  expect(h.session.snapshot.job).toMatchObject({ phase: 'ready', report: { blocked: false, blocks: [] } });
  expect(h.session.startJob([], confirmFor(h))).toEqual({ allowed: true });
});

it.each(['file first', 'home first'])('%s: homing after restoring the mode uses a fresh check', async order => {
  const h = await board();
  await typed(h, 'G1 X5 F500');
  await write(h, 'xam', 2);
  await write(h, 'xam', 1);
  if (order === 'file first') {
    await load(h, MOVE_FILE);
    expect(h.session.startJob([], confirmFor(h)).allowed).toBe(false);
    expect(h.session.writeSetting('xam', 2)).toMatchObject({ allowed: false });
  }
  const before = h.session.state.job?.report;
  await done(h, { intent: 'home', axes: ['x'] }, 60_000);
  if (order === 'home first') await load(h, MOVE_FILE);
  expect(h.session.state.job?.report).not.toBe(before);
  expect(h.session.snapshot.job?.phase).toBe('ready');
  expect(h.session.startJob([], confirmFor(h))).toEqual({ allowed: true });
});
