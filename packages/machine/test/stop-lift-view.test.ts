/** T-S147, part 7: what the page is told of the lift, and that it is told nothing on any other board. */
import { expect, it } from 'vitest';
import { initialState, snapshotOf } from '../src/index.ts';
import { runUntil, start, writes } from './jobHarness.ts';
import { LiftDriver, cutting, liftBoard, liftSetting } from './liftHarness.ts';
import type { Harness } from './sessionHarness.ts';

const view = (h: Harness) => h.session.snapshot.lift;
const stopped = (h: Harness) => runUntil(h, () => h.session.state.job?.phase === 'stopped', 20_000);
const RANGE = { min: -20, max: 4 };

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
  expect(view(h)).toEqual({ range: RANGE });
  await cutting(h);
  h.session.stopJob('page');
  expect(view(h)).toEqual({ range: RANGE });
  expect(await runUntil(h, () => view(h)?.outcome === 'lifting')).toBe(true);
  expect(writes(h).some((w) => w.includes('G53'))).toBe(false);
  expect(await stopped(h)).toBe(true);
  expect(view(h)).toEqual({ range: RANGE, outcome: 'atHeight' });
});

it('knows no heights before Z travel is read', async () => {
  const h = await liftBoard();
  expect(snapshotOf({ ...h.session.state, values: {} },new LiftDriver(h.session.state).config).lift).toEqual({ range: null });
});

it('says so when the stop had no lift', async () => {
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
  expect(view(off)).toEqual({ range: RANGE });

  const done = await liftBoard({ choice: null });
  done.session.bindLift(liftSetting(done.session.state, 'automatic', 1));
  await start(done, 'G21 G90\nG1 X1 F600\nM30');
  expect(await runUntil(done, () => done.session.state.job?.phase === 'done')).toBe(true);
  expect(view(done)).toEqual({ range: RANGE });
});
