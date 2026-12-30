/** Which axes the Position panel shows (first-time walk 2026-11-08, C24). */
import { describe, expect, it } from 'vitest';
import { snap, view } from './runMotionHarness.ts';
import { rotaryBoard } from '../src/workspace/rotaryProfile.ts';
import { liveAxes, machineAxes } from '../src/workspace/motion.ts';

describe('machineAxes (C24)', () => {
  it('with a profile, the profile decides: no A unless it has one, whatever the board’s default', () => {
    expect(machineAxes({ aam: 1 }, { axes: {} })).toEqual(['x', 'y', 'z']);
    expect(machineAxes({ aam: 1 }, {})).toEqual(['x', 'y', 'z']);
    expect(machineAxes({ aam: 0 }, { axes: { a: { travel: 360 } } })).toEqual(['x', 'y', 'z', 'a']);
  });
  it('with no profile, an enabled A does not add a rotary axis', () => {
    expect(machineAxes({ aam: 1 }, null)).toEqual(['x', 'y', 'z']);
    expect(machineAxes({ aam: 0 }, null)).toEqual(['x', 'y', 'z']);
    expect(machineAxes({}, null)).toEqual(['x', 'y', 'z']);
  });
});

it('binds only the selected board and shows A only after the worker confirms it', () => {
  const machine = { boardId: 'SIM-EN-0001', axes: { a: {} } };
  expect(rotaryBoard(snap(), machine)).toBe(machine.boardId);
  expect(rotaryBoard(snap(), { ...machine, boardId: 'other' })).toBeNull();
  expect(rotaryBoard(snap(), { axes: machine.axes })).toBeNull();
  expect(rotaryBoard(snap({ overlays: ['LOST'] }), machine)).toBeNull();
  expect(rotaryBoard(snap(), null)).toBeNull();
  expect(liveAxes(view(snap()))).toEqual(['x', 'y', 'z']);
  expect(liveAxes(view(snap({ rotaryAvailable: true })))).toEqual(['x', 'y', 'z', 'a']);
});
