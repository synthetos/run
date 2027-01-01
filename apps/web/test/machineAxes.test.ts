/** Which axes the Position panel shows (first-time walk 2026-11-08, C24). */
import { describe, expect, it } from 'vitest';
import { snap, view } from './runMotionHarness.ts';
import { rotaryBoard } from '../src/workspace/rotaryProfile.ts';
import { liveAxes, machineAxes, padKey } from '../src/workspace/motion.ts';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { createWorkspaceModel, type LiveActions } from '../src/workspace/model.ts';
import { ProbeZ } from '../src/workspace/probe/ProbeZ.ts';
import { PositionPanel } from '../src/workspace/views/run/position.tsx';
import { JogSection } from '../src/workspace/views/RunView.tsx';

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

describe('a board without Z', () => {
  const draw = (zDisabled: boolean, part: typeof JogSection | typeof PositionPanel | typeof ProbeZ) => {
    const model = createWorkspaceModel();
    model.live.value = view(snap({ zDisabled, rotaryAvailable: true, missingSwitchAxes: ['x', 'y', 'z', 'a'] }));
    model.actions.value = { motion: async () => null } as unknown as LiveActions;
    return renderToString(h(part, { model }));
  };
  it('has no Z in the pad, in Position and in "Probe Z"', () => {
    expect(liveAxes(view(snap({ zDisabled: true, rotaryAvailable: true })))).toEqual(['x', 'y', 'a']);
    const jog = draw(true, JogSection);
    expect(jog).toContain('class="jog-pads no-z"');
    expect(jog).toContain('Arrow keys jog X and Y, while this panel has focus.');
    expect(jog).not.toMatch(/aria-label="Z/);
    const position = draw(true, PositionPanel);
    expect([...position.matchAll(/data-position-axis="(.)"/g)].map((m) => m[1])).toEqual(['x', 'y', 'a']);
    expect(position).toContain('>XY</span>');
    expect(position).toContain('aria-label="Set X and Y work zero here"');
    expect(position).toContain('>Not homed</button>');
    expect(draw(true, ProbeZ)).toBe('');
  });
  it('and all of them with Z', () => {
    expect(draw(false, JogSection)).toMatch(/class="jog-pads"[\s\S]*aria-label="Z up"/);
    expect(draw(false, PositionPanel)).toContain('>XYZ</span>');
    expect(draw(false, ProbeZ)).toContain('Probe Z');
  });
  it('its Page Up and Page Down keys do nothing, the arrows still jog', () => {
    expect([padKey('PageUp', false), padKey('PageDown', false), padKey('ArrowUp', false)]).toEqual([null, null, { y: 1 }]);
    expect(padKey('PageUp', true)).toEqual({ z: 1 });
  });
});
