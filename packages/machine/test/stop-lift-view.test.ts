/** T-S147, part 7: what the page is told of the lift, and that it is told nothing on any other board. */
import { describe, expect, it } from 'vitest';
import { initialState, snapshotOf } from '../src/index.ts';
import { runUntil, start, writes, zigzag } from './jobHarness.ts';
import { LiftDriver, cutting, liftBoard, liftSetting } from './liftHarness.ts';
import type { Harness } from './sessionHarness.ts';

const view = (h: Harness) => h.session.snapshot.lift;
const stopped = (h: Harness) => runUntil(h, () => h.session.state.job?.phase === 'stopped', 20_000);
const CAN = { range: { min: -20, max: 4 }, homesAtTop: true };

it('says nothing for a board that is not on the list', async () => {
  const h = await liftBoard({ liftBuilds: null });
  expect('lift' in h.session.snapshot).toBe(false);
  await cutting(h);
  h.session.stopJob('page');
  expect(await stopped(h)).toBe(true);
  expect('lift' in h.session.snapshot).toBe(false);
  expect('lift' in snapshotOf(initialState())).toBe(false);
});

it('gives the heights a lift may go to, and the lift from its first step to its end', async () => {
  const h = await liftBoard();
  expect(view(h)).toEqual(CAN);
  await cutting(h);
  h.session.stopJob('page');
  expect(view(h)).toEqual(CAN);
  expect(await runUntil(h, () => view(h)?.outcome === 'lifting')).toBe(true);
  expect(writes(h).some((w) => w.includes('G53'))).toBe(false);
  expect(await stopped(h)).toBe(true);
  expect(view(h)).toEqual({ ...CAN, outcome: 'atHeight' });
});

it('knows no heights before the Z settings are read, and claims nothing about its switches', async () => {
  const h = await liftBoard();
  expect(snapshotOf({ ...h.session.state, values: {} },new LiftDriver(h.session.state).config).lift).toEqual({ range: null, homesAtTop: null });
});

describe('a machine that cannot home Z at its top', () => {
  const MACHINES = { 'at the bottom': { zsn: 1, zsx: 0 }, 'on no switch': { zsx: 0 }, 'on a limit switch only': { zsx: 2 }, 'without a Z axis': { zam: 0 } };
  const stopIt = async (h: Harness) => {
    // Z may be off, so the file must not wait for it.
    await start(h, zigzag(60));
    expect(await runUntil(h, () => h.session.state.job?.phase === 'running')).toBe(true);
    await h.run(500);
    h.session.stopJob('page');
    expect(await stopped(h)).toBe(true);
    expect(writes(h).filter((w) => w.startsWith('G53'))).toEqual([]);
  };

  it.each(Object.entries(MACHINES))('%s: nothing is enabled by default, and nothing is said after a stop', async (_name, eeprom) => {
    const h = await liftBoard({ eeprom, home: false });
    expect(view(h)?.homesAtTop).toBe(false);
    await stopIt(h);
    expect(view(h)?.outcome).toBeUndefined();
  });

  it('with Custom chosen it is enabled, so the stop says that it could not lift', async () => {
    const h = await liftBoard({ eeprom: MACHINES['at the bottom'], home: false, choice: { z: 2 } });
    await stopIt(h);
    expect(view(h)?.outcome).toBe('unavailable');
  });
});

it('says so when the stop had no lift, on a machine that could lift but was not homed here', async () => {
  const h = await liftBoard({ home: false });
  await cutting(h);
  h.session.stopJob('page');
  expect(await stopped(h)).toBe(true);
  expect(view(h)?.outcome).toBe('unavailable');
});

it('says nothing with Off, and nothing after a job that ran to its end', async () => {
  const off = await liftBoard({ choice: 'off' });
  await cutting(off);
  off.session.stopJob('page');
  expect(await stopped(off)).toBe(true);
  expect(view(off)).toEqual(CAN);

  const done = await liftBoard({ choice: null });
  done.session.bindLift(liftSetting(done.session.state, 'automatic', 1));
  await start(done, 'G21 G90\nG1 X1 F600\nM30');
  expect(await runUntil(done, () => done.session.state.job?.phase === 'done')).toBe(true);
  expect(view(done)).toEqual(CAN);
});
