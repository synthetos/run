/** T-S147, part 2: a run has one chance to lift Z, and only its first Stop job can open it. */
import { beforeAll, describe, expect, it } from 'vitest';
import type { JobState, LiftChoice, SessionIntent, SessionState } from '../src/index.ts';
import { withLiftChance } from '../src/session/stopLift/chance.ts';
import { runUntil, start, writes, zigzag } from './jobHarness.ts';
import { LiftDriver, TEST_BUILD, liftBoard, liftSetting, type LiftBoardOptions } from './liftHarness.ts';
import type { Harness } from './sessionHarness.ts';

const lift = (h: Harness) => h.session.state.job?.lift;
const phase = (h: Harness, name: JobState['phase']) => runUntil(h, () => h.session.state.job?.phase === name);

async function running(options: LiftBoardOptions = {}, text = zigzag(60)): Promise<Harness> {
  const h = await liftBoard(options);
  await start(h, text);
  expect(await phase(h, 'running')).toBe(true);
  await h.run(500);
  return h;
}

const STOP: SessionIntent = { intent: 'stopJob', origin: 'page' };

let moving: SessionState;
beforeAll(async () => {
  moving = (await running()).session.state;
}, 30_000);

describe('at Start', () => {
  it('holds the height, the travel, the build and the choice', () => {
    expect(moving.job?.lift).toEqual({
      state: 'armed',
      reportAt: expect.any(Number) as number,
      bound: { setting: liftSetting(moving, 'automatic', 1), build: TEST_BUILD, target: 4, travel: { min: -20, max: 5 }, slack: 0.001 },
    });
  });

  it.each<[string, LiftBoardOptions]>([
    ['a board that is not on the list', { liftBuilds: null }],
    ['no choice made', { choice: null }],
    ['the choice Off', { choice: 'off' }],
  ])('there is none with %s, and nothing is said', async (_name, options) => {
    const h = await running(options);
    expect(lift(h)).toBeUndefined();
    expect(h.session.stopJob('page').allowed).toBe(true);
    expect(await phase(h, 'stopped')).toBe(true);
    expect(lift(h)).toBeUndefined();
  });

  it('there is no height when Z was not homed here', async () => {
    const h = await running({ home: false });
    expect(lift(h)).toEqual({ state: 'closed', why: 'noTarget' });
  });

  it.each<[string, LiftChoice, unknown]>([
    ['Automatic has none, and nothing is said', 'automatic', undefined],
    ['Custom was enabled by the person, so the stop will say that there is no lift', { z: 2 }, { state: 'closed', why: 'noTarget' }],
  ])('while the Z switches are not read, %s', async (_name, choice, unread) => {
    const h = await running({ choice });
    const read = h.session.state;
    const { z: _unread, ...values } = read.values;
    const inPhase = (s: SessionState, name: JobState['phase']): SessionState => ({ ...s, job: { ...(s.job as JobState), phase: name, lift: undefined } });
    const { config } = new LiftDriver(read);
    const atStart = (s: SessionState) =>
      withLiftChance(config, inPhase(s, 'checking'), { type: 'pageSilent', at: 1 }, { state: inPhase(s, 'preparing'), effects: [] }).state.job?.lift;
    expect(atStart(read)?.state).toBe('armed');
    expect(atStart({ ...read, values })).toEqual(unread);
  });

  it('a choice for another board counts as none', async () => {
    const h = await liftBoard({ choice: null });
    h.session.bindLift(liftSetting(h.session.state, 'automatic', 1, { board: 'other' }));
    await start(h, zigzag(20));
    await phase(h, 'running');
    expect(lift(h)).toBeUndefined();
  });

  it('a new run gets its own chance, and none from the run before', async () => {
    const h = await running();
    h.session.stopJob('page');
    await phase(h, 'stopped');
    expect(lift(h)?.state).toBe('closed');
    await h.run(500);
    h.session.bindLift(liftSetting(h.session.state, 'off', 2));
    await start(h, zigzag(20));
    await phase(h, 'running');
    expect(lift(h)).toBeUndefined();
  });

  it('the stop itself writes the same as without it', async () => {
    const stops = [];
    for (const h of [await running(), await running({ choice: 'off' })]) {
      h.session.stopJob('page');
      await phase(h, 'stopped');
      const all = writes(h);
      stops.push(all.slice(0, all.lastIndexOf('G90') + 1));
    }
    expect(stops[0]?.slice(-3)).toEqual(['M5', 'M9', 'G90']);
    expect(stops[0]).toEqual(stops[1]);
  });
});

describe('the first Stop job', () => {
  it('opens it while the file runs', () => {
    const d = new LiftDriver(moving).press(STOP);
    expect(d.lift).toMatchObject({ state: 'open', at: 1_000_001, bound: { target: 4 } });
  });

  it('keeps it open until the stop has ended', async () => {
    const h = await running();
    h.session.stopJob('page');
    let last = lift(h);
    await runUntil(h, () => {
      if (h.session.state.job?.phase === 'stopped') return true;
      last = lift(h);
      return false;
    });
    expect(last?.state).toBe('open');
    // This file never took Z down.
    expect(lift(h)).toEqual({ state: 'closed', why: 'atHeight' });
  });

  it('opens it when a Pause has fully stopped the file', async () => {
    const h = await running();
    h.session.feedhold();
    expect(lift(h)?.state).toBe('armed');
    expect(await phase(h, 'paused')).toBe(true);
    expect(lift(h)?.state).toBe('armed');
    h.session.stopJob('page');
    expect(lift(h)?.state).toBe('open');
  });

  it('does not open it while a Pause is still stopping the file', async () => {
    const h = await running();
    h.session.feedhold();
    h.session.stopJob('page');
    expect(lift(h)).toEqual({ state: 'closed', why: 'thisStop' });
  });

  it('does not open it when nobody says where the press came from', () => {
    expect(new LiftDriver(moving).press({ intent: 'stopJob' }).lift).toEqual({ state: 'closed', why: 'thisStop' });
  });

  it.each([
    ['a tool change', 'T1 M6', 'toolChange'],
    ['M0', 'M0', 'programStop'],
  ] as const)('does not open it at %s', async (_name, line, at) => {
    const h = await liftBoard();
    await start(h, `G21 G90\nG1 X5 F1000\n${line}\nG1 X0\nM30`);
    expect(await phase(h, at)).toBe(true);
    expect(lift(h)?.state).toBe('armed');
    h.session.stopJob('page');
    expect(lift(h)).toEqual({ state: 'closed', why: 'thisStop' });
  });

  it('does not open it at a breakpoint', async () => {
    const h = await liftBoard();
    await start(h, 'G21 G90\nG1 X5 F1000\nG1 X0\nG1 X5\nM30', [3]);
    expect(await phase(h, 'breakpoint')).toBe(true);
    h.session.stopJob('page');
    expect(lift(h)).toEqual({ state: 'closed', why: 'thisStop' });
  });

  it.each<[string, Partial<SessionState>, Partial<JobState>]>([
    ['on the way into a tool change', {}, { phase: 'draining', stop: { kind: 'toolChange', index: 9 } }],
    ['with a tool change next', {}, { stop: { kind: 'toolChange', index: 9 } }],
    ['before the first line', { base: 'PREAMBLE' }, { phase: 'preparing' }],
    ['after a refused line', { base: 'HELD' }, { phase: 'refused' }],
    ['while the outputs are off', { base: 'HELD' }, { phase: 'outputsOff' }],
    ['while resuming', {}, { phase: 'resuming' }],
    ['paused but not held', { base: 'RUNNING' }, { phase: 'paused' }],
    ['while a stop is under way', {}, { stopping: true }],
    ['while Run moves the machine itself', { motion: { op: 'jog', phase: 'moving', reason: null, steps: [], axes: null } as never }, {}],
    ['while the board shows a program stop', { live: { pos: {}, mpo: {}, machineClass: 'programStop' } }, {}],
    ['while the board shows a hold', { live: { pos: {}, mpo: {}, hold: 3 } }, {}],
  ])('does not open it %s', (_name, patch, job) => {
    expect(new LiftDriver(moving, patch, job).press(STOP).lift).toEqual({ state: 'closed', why: 'thisStop' });
  });

  it('opens it while the last lines of the file run', () => {
    expect(new LiftDriver(moving, {}, { phase: 'ending', stop: { kind: 'end', index: 63 } }).press(STOP).lift?.state).toBe('open');
  });
});

describe('closed for good', () => {
  it('by Spindle off', () => {
    const d = new LiftDriver(moving).press({ intent: 'spindleOffNow' });
    expect(d.lift).toEqual({ state: 'closed', why: 'thisStop' });
    expect(d.press(STOP).lift).toEqual({ state: 'closed', why: 'thisStop' });
  });

  it.each<[string, SessionIntent]>([
    ['Stop job', STOP],
    ['Pause', { intent: 'feedhold' }],
    ['Spindle off', { intent: 'spindleOffNow' }],
  ])('by %s after the Stop job', (_name, second) => {
    const d = new LiftDriver(moving).press(STOP).press(second);
    expect(d.lift).toEqual({ state: 'closed', why: 'pressedAgain' });
    expect(d.press(STOP).lift).toEqual({ state: 'closed', why: 'pressedAgain' });
  });

  it('not by the release of a jog button, nor by another request', () => {
    const release = { intent: 'feedhold', release: true } as SessionIntent;
    expect(new LiftDriver(moving).press(STOP).press(release).press({ intent: 'read', tokens: ['stat'] }).lift?.state).toBe('open');
  });

  it('by a stop nobody pressed', () => {
    const motion = new LiftDriver(moving).press({ intent: 'stopJob' }).state.motion;
    const d = new LiftDriver(moving, { motion }).send({ type: 'rotary', epoch: -1, board: null, sequence: 1 });
    expect(d.lift).toEqual({ state: 'closed', why: 'thisStop' });
  });

  it.each(['off', { z: 3 }, 'automatic'] as const)('by a newer choice (%o), before or after the press', (choice) => {
    const next = { type: 'liftSetting', ...liftSetting(moving, choice, 2) } as const;
    expect(new LiftDriver(moving).send(next).press(STOP).lift).toEqual({ state: 'closed', why: 'changed' });
    expect(new LiftDriver(moving).press(STOP).send(next).lift).toEqual({ state: 'closed', why: 'changed' });
  });

  it('not by an older choice, nor by one for another connection', () => {
    const d = new LiftDriver(moving)
      .send({ type: 'liftSetting', ...liftSetting(moving, 'off', 1) })
      .send({ type: 'liftSetting', ...liftSetting(moving, 'off', 9, { epoch: moving.epoch + 1 }) });
    expect(d.lift?.state).toBe('armed');
  });

  it('by another link', () => {
    expect(new LiftDriver(moving, { epoch: 99 }).press(STOP).lift).toEqual({ state: 'closed', why: 'changed' });
  });

  it.each([{ id: 'other' }, { hv: 9 }, { fb: 450.1 }, { fbs: 'abc' }])('by another board or build (%o)', (other) => {
    const identity = { ...moving.identity, ...other } as SessionState['identity'];
    expect(new LiftDriver(moving, { identity }).press(STOP).lift).toEqual({ state: 'closed', why: 'changed' });
  });

  it.each(['ALARM', 'LOST'] as const)('by %s', (overlay) => {
    expect(new LiftDriver(moving).press(STOP).lift?.state).toBe('open');
    expect(new LiftDriver(moving, { overlays: [overlay as never] }).press(STOP).lift).toEqual({ state: 'closed', why: 'notClear' });
  });

  it('by a banner after the Stop job', async () => {
    const h = await running();
    h.session.stopJob('page');
    const d = new LiftDriver(h.session.state);
    d.state = { ...d.state, overlays: ['FAULT'] };
    expect(d.press({ intent: 'read', tokens: ['stat'] }).lift).toEqual({ state: 'closed', why: 'notClear' });
  });

  it('by the end of the file', async () => {
    const h = await running({}, zigzag(4));
    expect(await phase(h, 'done')).toBe(true);
    expect(lift(h)).toEqual({ state: 'closed', why: 'ended' });
  });
});
