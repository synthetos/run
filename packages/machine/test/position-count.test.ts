/** The position count on its own (positionCount.ts), and that no ordinary way to 0, 0, 0 reads as a restart. */
import { describe, expect, it, vi } from 'vitest';
import { mergedRecords, type SessionState } from '../src/index.ts';
import {
  COUNT_TRUSTED, countFromFlags, doubtCount, heartbeatRestarted, homedBySwitch, lastLook, recallCount, restartedInSilence, runningTimeRead, setByHand, zeroRecord,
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
/** The board may have restarted since the last look, or not: its zeros are open. */
const DOUBT = { trusted: false, zeros: open('doubt'), start: null };
/** The board's clock starts again. */
const WRAP = 4_194_304;

it.each<[string, number, unknown, object]>([
  ['on all the time', 60, HOUR + 60, SAME],
  ['on all the time, its clock 1 % slow', 1000, HOUR + 990, SAME],
  ['restarted while away', 60, 40, RESTARTED],
  ['away for as long as it has been on: it may have restarted right after the last look', 2 * HOUR, 2 * HOUR, RESTARTED],
  ['on for longer than it can have been', 60, 3 * HOUR, DOUBT],
  ['no running time', 60, undefined, DOUBT],
  ['not a number', 60, 'x', DOUBT],
  ['the allowance after an hour is 39 s: one less than that is no restart', HOUR, 2 * HOUR - 38, SAME],
  ['one more is', HOUR, 2 * HOUR - 40, RESTARTED],
])('%s', (_name, seconds, up, expected) => {
  expect(after(seconds, up)).toEqual(expected);
});

it('proves nothing without an earlier look at the same board', () => {
  expect(after(60, HOUR + 60, { id: ' ' })).toEqual(UNPROVEN);
  expect(after(60, HOUR + 60, { id: undefined })).toEqual(UNPROVEN);
  expect(after(60, HOUR + 60, { up: undefined })).toEqual(UNPROVEN);
  // A board seen for a moment, then away for longer: both stories fit.
  expect(after(60, 62, { up: 2 })).toEqual(DOUBT);
});

it('the board\'s clock starts again after 48.5 days: less running time across that is no proof of a restart', () => {
  expect(after(60, 10, { up: WRAP - 50 })).toEqual(DOUBT);
  expect(after(WRAP, 10)).toEqual(DOUBT);
  expect(after(60, 10, { up: WRAP - 100 })).toEqual(RESTARTED);
});

it('a computer\'s clock that went back proves nothing, also by just as long as the board had been on before its restart', () => {
  expect(after(10 - HOUR, 10)).toEqual(DOUBT);
  expect(after(-1, HOUR)).toEqual(DOUBT);
  expect(after(0, HOUR)).toEqual(SAME);
});

describe('the last look from another page', () => {
  const seen = (look: { up: number; at: number }, count: Partial<PositionCount> = {}) => after(60, HOUR + 60, { check: undefined, ...count, seen: look });

  it('goes before this page\'s own: another tab can have dealt with the restart', () => {
    expect(seen({ up: HOUR + 50, at: 50_000 }, { up: 2 * HOUR })).toEqual(SAME);
    expect(seen({ up: 2 * HOUR, at: 0 })).toEqual({ ...RESTARTED, trusted: true });
    expect(seen({ up: 2, at: 0 })).toEqual({ ...DOUBT, trusted: true });
  });

  it('does not answer the position question: only this page\'s own look does', () => {
    expect(seen({ up: HOUR, at: 0 }, { up: undefined, check: 'pending' })).toEqual(UNPROVEN);
  });

  it('is in the record until the running time is read', () => {
    const t = tx({ ...SEEN, seen: { up: 5, at: 1 } });
    expect(zeroRecord(t.s.positionCount).look).toEqual({ up: 5, at: 1 });
    runningTimeRead(t, 70, 70_000);
    expect(zeroRecord(t.s.positionCount).look).toEqual({ up: 70, at: 70_000 });
    expect(zeroRecord(COUNT_TRUSTED).look).toBeUndefined();
  });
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

it('a silence: less running time is a restart, more settles the look, and none is asked for once more', () => {
  const silence = (up: unknown, look: true | 'again' = true) => {
    const requireOwnPositionCheck = vi.fn();
    const t = Object.assign(tx({ ...SEEN, epoch: 2, look }), { requireOwnPositionCheck });
    const restarted = restartedInSilence(t, up, 60_000);
    return [restarted, t.s.positionCount.look, t.s.positionCount.up, t.s.positionCount.zeros, requireOwnPositionCheck.mock.calls.length];
  };
  expect(silence(5)).toEqual([true, true, HOUR, {}, 0]);
  expect(silence(HOUR + 60)).toEqual([false, undefined, HOUR + 60, {}, 0]);
  expect(silence(undefined)).toEqual([false, 'again', HOUR, {}, 0]);
  expect(silence(5, 'again')).toEqual([true, 'again', HOUR, {}, 0]);
  expect(silence(HOUR + 60, 'again')).toEqual([false, undefined, HOUR + 60, {}, 0]);
  expect(silence(undefined, 'again')).toEqual([false, undefined, HOUR, open('doubt'), 1]);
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
  expect(t.s.positionCount.frame).toEqual(['y']);
  expect(t.s.positionCount.zeros).toEqual({ ...open('doubt'), 1: { x: 'restart', y: 'doubt', z: 'doubt', a: 'doubt' } });
  expect(t.s.positionCount.switchZeros).toEqual({ 1: { x: true }, 2: { x: true, y: true } });
  const sure = tx({ frame: ['x', 'y'], switchZeros: { 2: { x: true, y: true } } });
  setByHand(sure, ['x']);
  expect(sure.s.positionCount).toMatchObject({ frame: ['y'], zeros: {}, switchZeros: { 2: { y: true } } });
  expect(sure.s.positionCount.switchZeros[2]).not.toHaveProperty('x');
});

it('homing A by its switch brings back an A zero that was set on it, and no other axis', () => {
  const t = tx({ zeros: open('restart', undefined, [1]), switchZeros: { 1: { x: true, a: true } } });
  homedBySwitch(t, ['a']);
  expect(t.s.positionCount).toMatchObject({ zeros: { 1: { x: 'restart', y: 'restart', z: 'restart' } }, frame: ['a'] });
  expect(t.s.positionCount.zeros[1]).not.toHaveProperty('a');
});

describe('the board is identified', () => {
  const recalled = (count: Partial<PositionCount>, zeroRecords?: SessionState['zeroRecords'], id?: string) => {
    const t = Object.assign(tx(count, { identity: id === undefined ? {} : { id }, zeroRecords }), { requirePositionCheck() {} });
    recallCount(t);
    return t.s.positionCount;
  };
  const X_OPEN = open('doubt', ['x'], [1]);

  it('a board without an id has the record of none, and keeps what this page saw of such a board', () => {
    expect(recalled({ id: '', zeros: X_OPEN }).zeros).toEqual(X_OPEN);
    expect(recalled({ id: 'ANOTHER', zeros: open('doubt') })).toEqual({ ...COUNT_TRUSTED, id: '', recalled: 2 });
  });

  it('the record of the board goes before what this page remembers, once per connection', () => {
    const records = new Map([['v8', { zeros: {}, switchZeros: {}, frame: ['x'], look: { up: 9, at: 1 } } as const]]);
    const own = { id: 'v8', zeros: X_OPEN, frame: ['x', 'y'], up: 5, at: 0, epoch: 1 } as const;
    expect(recalled({ ...own, recalled: 1 }, records, 'v8')).toMatchObject({ zeros: {}, frame: ['x'], up: 5, seen: { up: 9, at: 1 }, recalled: 2 });
    expect(recalled({ ...own, recalled: 2 }, records, 'v8').zeros).toEqual(X_OPEN);
    expect(recalled({ ...own, recalled: 1 }, new Map(), 'v8')).toMatchObject({ zeros: X_OPEN, frame: ['x', 'y'] });
  });

  it.each([undefined, 'v8', 'ANOTHER'])('after an update the zeros are open for the restart, on a page that last knew the board %s', (id) => {
    const count = recalled({ id, up: HOUR, at: 0, epoch: 2, recalled: 1, check: 'refused' }, undefined, 'v8');
    expect(count).toEqual({ id: 'v8', epoch: 2, recalled: 2, check: 'refused', zeros: open('restart'), frame: [], switchZeros: {} });
  });
});

it('what one page could not write and what the store holds: a zero open in either is open, and the later look counts', () => {
  const own = { zeros: { 1: { x: 'doubt', y: 'restart' } }, switchZeros: { 1: { x: true, z: true } }, frame: ['x'], look: { up: 1, at: 1 } } as const;
  const stored = { zeros: { 1: { x: 'restart', z: 'doubt' }, 2: { x: 'doubt' } }, switchZeros: { 1: { x: true, y: true } }, frame: ['x', 'y'], look: { up: 2, at: 2 } } as const;
  expect(mergedRecords(own, stored)).toEqual({ zeros: { 1: { x: 'restart', y: 'restart', z: 'doubt' }, 2: { x: 'doubt' } }, switchZeros: { 1: { x: true } }, frame: ['x'], look: { up: 2, at: 2 } });
  expect(mergedRecords({ ...own, look: { up: 3, at: 3 } }, stored).look).toEqual({ up: 3, at: 3 });
  expect(mergedRecords({ ...own, look: undefined }, stored).look).toEqual(stored.look);
  expect(mergedRecords(own, { ...stored, look: undefined }).look).toEqual(own.look);
});

it('an axis that was inhibited in either record was inhibited', () => {
  const record = { zeros: {}, switchZeros: {}, frame: [] };
  expect(mergedRecords({ ...record, inhibited: ['a', 'z'] }, { ...record, inhibited: ['z', 'y'] }).inhibited).toEqual(['a', 'z', 'y']);
  expect(mergedRecords({ ...record, inhibited: ['a'] }, record).inhibited).toEqual(['a']);
  expect(mergedRecords(record, { ...record, inhibited: ['y'] }).inhibited).toEqual(['y']);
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
  expect(beat(4, { up: WRAP - 1 })[0]).toBe(false);
  expect(beat(4, { up: WRAP - 10 })[0]).toBe(true);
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
