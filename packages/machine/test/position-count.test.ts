/** The position count on its own (positionCount.ts), and that no ordinary way to 0, 0, 0 reads as a restart. */
import { expect, it } from 'vitest';
import type { SessionState } from '../src/index.ts';
import {
  COUNT_TRUSTED, countFromFlags, doubtCount, heartbeatRestarted, lastLook, recallCount, restartedInSilence, runningTimeRead, setByHand,
} from '../src/session/positionCount.ts';
import type { PositionCount } from '../src/session/liveState.ts';
import { countView, goBlock, startBlock } from '../src/session/zeroBlock.ts';
import { EN_APPROVED, JOBS_RELEASE } from './jobHarness.ts';
import { connected } from './motionHarness.ts';
import { open } from './restartHarness.ts';
import { harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const HOUR = 3600;

function tx(count: Partial<PositionCount>, patch: Partial<SessionState> = {}) {
  const t = {
    s: { ...connected().state, epoch: 2, overlays: [], ...patch, positionCount: { ...COUNT_TRUSTED, ...count } } as SessionState,
    set(change: Partial<SessionState>) { t.s = { ...t.s, ...change }; },
  };
  return t;
}

const ID = connected().state.identity?.id;
const AT_ZERO = { live: { ...connected().state.live, mpo: { x: 0, y: 0, z: 0 } } };
/** Last seen on for an hour, at time 0, by connection 1. */
const SEEN = { id: ID, up: HOUR, at: 0, epoch: 1, check: 'pending' } as const;

function after(seconds: number, up: unknown, count: Partial<PositionCount> = {}, patch: Partial<SessionState> = {}) {
  const t = tx({ ...SEEN, ...count }, patch);
  runningTimeRead(t, up, seconds * 1000);
  return countView(t.s);
}

const SAME = { trusted: true, zeros: {}, start: null };
const UNPROVEN = { trusted: false, zeros: {}, start: null };
const RESTARTED = { trusted: false, zeros: open('restart'), start: null };

it.each<[string, number, unknown, object]>([
  ['on all the time', 60, HOUR + 60, SAME],
  ['on all the time, its clock 1 % slow', 1000, HOUR + 990, SAME],
  ['restarted while away', 60, 40, RESTARTED],
  ['away for as long as it has been on: it may have restarted right after the last look', 2 * HOUR, 2 * HOUR, RESTARTED],
  ['on for longer than it can have been', 60, 3 * HOUR, UNPROVEN],
  ['no running time', 60, undefined, UNPROVEN],
  ['not a number', 60, 'x', UNPROVEN],
])('%s', (_name, seconds, up, expected) => {
  expect(after(seconds, up)).toEqual(expected);
});

it('proves nothing without an earlier look at the same board', () => {
  expect(after(60, HOUR + 60, { id: ' ' })).toEqual(UNPROVEN);
  expect(after(60, HOUR + 60, { id: undefined })).toEqual(UNPROVEN);
  expect(after(60, HOUR + 60, { up: undefined })).toEqual(UNPROVEN);
  // A board seen for a moment, then away for longer: both stories fit.
  expect(after(60, 62, { up: 2 })).toEqual(UNPROVEN);
  // So long on that the board's clock starts again.
  expect(after(60, 10, { up: 4_194_000 })).toEqual(UNPROVEN);
});

it('on the same connection a position other than 0, 0, 0 proves it, and less running time disproves it', () => {
  expect(after(60, undefined, { epoch: 2 })).toEqual(SAME);
  expect(after(60, 5, { epoch: 2 }, AT_ZERO)).toEqual(RESTARTED);
  // The running time goes first: after a restart the machine may have been jogged away from 0 again.
  expect(after(60, 5, { epoch: 2 })).toEqual(RESTARTED);
  // Also when nothing was in doubt before.
  expect(after(60, 5, { epoch: 2, check: undefined }, AT_ZERO)).toEqual(RESTARTED);
  expect(after(60, 5, { check: undefined })).toEqual({ ...RESTARTED, trusted: true });
  expect(after(60, HOUR + 60, { check: 'refused' })).toEqual(UNPROVEN);
});

it('a silence: less running time is a restart; anything else settles the look and keeps the time', () => {
  const silence = (up: unknown) => {
    const t = tx({ ...SEEN, epoch: 2, look: true });
    return [restartedInSilence(t, up, 60_000), t.s.positionCount.look, t.s.positionCount.up];
  };
  expect(silence(5)).toEqual([true, true, HOUR]);
  expect(silence(HOUR + 60)).toEqual([false, undefined, HOUR + 60]);
  expect(silence(undefined)).toEqual([false, undefined, HOUR]);
});

it('a system that was not read can be any: Start and Go to zero are held by a zero that is open in one of them', () => {
  const { coor: _unread, ...live } = connected().state.live;
  const { s } = tx({ zeros: open('doubt', ['z'], [3]) }, { live });
  const block = { text: 'The position was in doubt. Set Z zero in G56 again.', systems: [3], axes: ['z'] };
  expect(startBlock(s, { zeros: [{ system: null, axes: ['X', 'Z'] }] } as never)).toEqual(block);
  expect(goBlock(s, ['z'])).toEqual(block);
  expect(goBlock(s, ['x'])).toBeNull();
});

it('one restart among the axes that are named is the reason given', () => {
  const t = tx({ zeros: { 1: { x: 'doubt', y: 'restart' } } });
  expect(goBlock(t.s, ['x'])?.text).toBe('The position was in doubt. Set X zero again.');
  expect(goBlock(t.s, ['x', 'y'])?.text).toBe('The board restarted. Set X and Y zero again.');
});

it('a position set by hand takes the axis off its switch; an open zero can still come back by homing', () => {
  const t = tx({ check: 'refused', frame: ['x', 'y'], zeros: open('restart', ['x'], [1]), switchZeros: { 1: { x: true }, 2: { x: true, y: true } } });
  setByHand(t, ['x']);
  expect(t.s.positionCount).toMatchObject({ frame: ['y'], zeros: open('restart', ['x'], [1]) });
  expect(t.s.positionCount.zeros).toEqual({ 1: { x: 'restart' }, 2: { x: 'doubt' }, 3: { x: 'doubt' }, 4: { x: 'doubt' }, 5: { x: 'doubt' }, 6: { x: 'doubt' } });
  expect(t.s.positionCount.switchZeros).toEqual({ 1: { x: true }, 2: { x: true, y: true } });
  const sure = tx({ frame: ['x', 'y'], switchZeros: { 2: { x: true, y: true } } });
  setByHand(sure, ['x']);
  expect(sure.s.positionCount).toMatchObject({ frame: ['y'], zeros: {}, switchZeros: { 2: { y: true } } });
  expect(sure.s.positionCount.switchZeros[2]).not.toHaveProperty('x');
});

it('a board without an id has the record of none, and keeps what this page saw of such a board', () => {
  const recalled = (count: Partial<PositionCount>, zeroRecords?: SessionState['zeroRecords']) => {
    const t = { ...tx(count, { identity: {}, zeroRecords }), requirePositionCheck() {} };
    const bound = { get s() { return t.s; }, set(change: Partial<SessionState>) { t.s = { ...t.s, ...change }; }, requirePositionCheck() {} };
    recallCount(bound as never);
    return t.s.positionCount;
  };
  expect(recalled({ id: '', zeros: open('doubt', ['x'], [1]) }).zeros).toEqual(open('doubt', ['x'], [1]));
  expect(recalled({ id: 'ANOTHER', zeros: open('doubt') })).toEqual({ ...COUNT_TRUSTED, id: '', check: undefined });
});

it('a heartbeat on this connection proves it, and one with less running time is a restart', () => {
  const beat = (up: unknown, count: Partial<PositionCount> = {}) => {
    const t = tx({ ...SEEN, epoch: 2, ...count });
    return [heartbeatRestarted(t, up, 1000), countView(t.s).trusted];
  };
  expect(beat(HOUR + 1)).toEqual([false, true]);
  expect(beat(HOUR, { up: HOUR + 0.7 })).toEqual([false, true]);
  expect(beat(HOUR + 1, { up: undefined })).toEqual([false, true]);
  expect(beat(HOUR + 1, { check: 'refused' })).toEqual([false, false]);
  expect(beat(4)[0]).toBe(true);
  expect(beat(4, { up: 4_194_000 })[0]).toBe(false);
  expect(beat(4, { epoch: 1 })).toEqual([false, false]);
  expect(beat(undefined)).toEqual([false, false]);
});

it('such a heartbeat is a fault that says so, and the position is not verified', () => {
  const d = connected();
  const beat = (up: number) => d.line(`{"hb":{"stat":3,"hold":0,"up":${up},"qt":null}}`);
  beat(500);
  expect(d.state.overlays).toEqual([]);
  beat(3);
  expect(d.state.fault).toMatchObject({ cause: 'bannerAfterReady', kind: 'integrity', detail: 'the board restarted: its position count began again' });
  expect(d.state.overlays).toContain('UNKNOWN');
  expect(countView(d.state)).toEqual(RESTARTED);
});

it('a homed flag proves it, only while it is open', () => {
  const flags = (homingFlags: SessionState['homingFlags'], check: PositionCount['check'] = 'pending') => {
    const t = tx({ check }, { homingFlags });
    countFromFlags(t);
    return countView(t.s).trusted;
  };
  expect(flags({ home: 1 })).toBe(true);
  expect(flags({ home: 0, hom: { x: 0, y: 1, z: 0 } })).toBe(true);
  expect(flags({ home: 0, hom: { x: 0, y: 0, z: 0 } })).toBe(false);
  expect(flags({ hom: null })).toBe(false);
  expect(flags(undefined)).toBe(false);
  expect(flags({ home: 1 }, 'refused')).toBe(false);
});

it('the last line of a connection carries the running time on, unless anything was in doubt', () => {
  const look = (count: Partial<PositionCount> = {}, patch: Partial<SessionState> = {}) => {
    const t = tx({ ...SEEN, epoch: 2, check: undefined, ...count }, { live: { ...connected().state.live, lastRxAt: 90_000 }, ...patch });
    lastLook(t);
    return t.s.positionCount.up;
  };
  expect(look()).toBe(HOUR + 90);
  expect(look({ up: undefined })).toBeUndefined();
  expect(look({ epoch: 1 })).toBe(HOUR);
  expect(look({ check: 'pending' })).toBe(HOUR);
  expect(look({}, { overlays: ['STALE'] })).toBe(HOUR);
  expect(look({}, { live: { pos: {}, mpo: {} } as SessionState['live'] })).toBe(HOUR);
});

it('a doubt does not soften an earlier refusal', () => {
  const t = tx({ check: 'refused' });
  doubtCount(t);
  expect(t.s.positionCount.check).toBe('refused');
});

it.each([
  ['Set position', { intent: 'setMachinePosition', axes: ['x', 'y', 'z'] }],
  ['Go to zero', { intent: 'goToZero', axes: ['x', 'y'], safeZ: 0 }],
  ['a typed line', { intent: 'typedMove', line: 'G1 X0 F600' }],
  ['a step back', { intent: 'jog', axes: { x: -1 }, distanceMm: 5, feed: 600 }],
] as const)('%s to 0, 0, 0 is no restart', async (_name, request) => {
  const h = harness('en', { device: { start: 'ready', rxm: 0, id: 'SIM-EN-0001' }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  void h.session.connect(PORT, {});
  await h.run(4000);
  expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 5, feed: 600 })).toEqual({ allowed: true });
  await h.run(4000);
  expect(h.session.snapshot.live.mpo.x).toBeCloseTo(5);
  expect(await h.session.request(request as never)).toMatchObject({ allowed: true });
  await h.run(6000);
  expect(h.session.snapshot.live.mpo).toMatchObject({ x: 0, y: 0, z: 0 });
  expect(h.session.snapshot.overlays).toEqual([]);
  expect(h.session.snapshot.positionCount).toEqual(SAME);
});
