import { h } from 'preact';
import { afterEach, expect, it, vi } from 'vitest';
import { machineStore, selectedMachineStore, type MachineProfile } from '../src/workspace/library.ts';
import { createWorkspaceModel } from '../src/workspace/model.ts';
import { readMachine } from '@synthetos/library';
import * as schema from '@synthetos/schema';
import { axisSelection, MachineAxesField } from '../src/workspace/views/MachineAxesField.tsx';
import { snap, view } from './runMotionHarness.ts';
import { one, root, text } from './tree.ts';

const machine: MachineProfile = {
  id: 'm', name: 'Bench', templateId: 'custom', drive: 'any', travel: { x: 300, y: 300, z: 80 },
  spindle: '', createdAt: '2026-12-30T00:00:00.000Z', axes: { x: { microsteps: 8 }, a: { travelPerRev: 360 } },
};
afterEach(() => { machineStore.set([]); selectedMachineStore.set(null); });

it('removes A tuning while keeping the board and the original profile shape', () => {
  const saved = { ...machine, boardId: 'rotary', ...axisSelection({ ...machine, boardId: 'rotary' }, 'a', null) };
  expect(saved.axes).toEqual({ x: machine.axes?.x });
  expect(saved.boardId).toBe('rotary');
  expect(axisSelection(saved, 'a', {}).axes?.a).toEqual({});
  expect(readMachine(saved).ok).toBe(true);
});

it('never offers binding without a current board id or when the current board already matches', () => {
  const model = createWorkspaceModel();
  for (const state of [{ identity: null }, { identity: { id: ' ' } }, { overlays: ['LOST'] }, { overlays: ['STALE'] }]) {
    model.live.value = ready(state);
    expect(text(root(h(MachineAxesField, { machine, model })))).not.toContain('Use this board');
  }
  model.live.value = ready();
  expect(text(root(h(MachineAxesField, { machine: { ...machine, boardId: 'SIM-EN-0001' }, model })))).not.toContain('Use this board');
});

it('can bind an XYZ-only profile again after detaching', () => {
  const model = createWorkspaceModel();
  model.live.value = ready();
  const xyz = { ...machine, axes: {} };
  machineStore.set([xyz]);
  selectedMachineStore.set(xyz.id);
  const field = root(h(MachineAxesField, { machine: xyz, model }));
  expect(text(field)).not.toContain('different board');
  const bind = one(field, el => el.tag === 'button' && text(el) === 'Use this board').props['onClick'] as () => void;
  bind();
  expect(machineStore.value.peek()[0]?.boardId).toBe('SIM-EN-0001');
});

it('names a previous owner and rechecks the connection and ownership at click time', () => {
  const model = createWorkspaceModel();
  model.live.value = ready();
  machineStore.set([machine]);
  selectedMachineStore.set(machine.id);
  const field = () => root(h(MachineAxesField, { machine, model }));
  expect(text(field())).toContain('A works only with the board you choose here.');
  expect(text(field())).not.toContain('different board');
  const bind = one(field(), el => el.tag === 'button' && text(el) === 'Use this board').props['onClick'] as () => void;
  model.live.value = view(snap({ epoch: 2 }));
  bind();
  expect(machineStore.value.value[0]?.boardId).toBeUndefined();
  model.live.value = ready();
  machineStore.set([machine, { ...machine, id: 'old', name: 'Lathe', boardId: 'SIM-EN-0001' }]);
  bind();
  expect(machineStore.value.value[0]?.boardId).toBeUndefined();
  expect(text(field())).toContain('This board is Lathe.');
  expect(one(field(), el => el.tag === 'button' && text(el) === 'Use this board').props['disabled']).toBe(true);
});

const swapped = { ...machine, boardId: 'former' };
function swapEditor() {
  const model = createWorkspaceModel();
  model.live.value = ready();
  machineStore.set([swapped]);
  selectedMachineStore.set(swapped.id);
  const field = () => root(h(MachineAxesField, { machine: swapped, model }));
  const button = () => one(field(), el => el.tag === 'button' && text(el) === 'Use this board').props;
  const checkbox = () => one(field(), el => el.tag === 'button' && el.props['aria-label'] === 'Remove A').props;
  const bind = button()['onClick'] as () => void;
  const untick = checkbox()['onClick'] as (e: unknown) => void;
  return { model, button, checkbox, bind, untick, field };
}

it('requires a deliberate press for a swapped controller and retains tuning', () => {
  const { model, field, bind } = swapEditor();
  expect(text(field())).toContain('A is set up for a different board.');
  expect(machineStore.value.value[0]).toEqual(swapped);
  model.live.value = view(snap({ identity: { id: 'changed-without-epoch' } }));
  bind();
  expect(machineStore.value.value[0]).toEqual(swapped);
  model.live.value = ready();
  bind();
  expect(readMachine(machineStore.value.value[0]).ok).toBe(true);
  expect(machineStore.value.value[0]).toMatchObject({ boardId: 'SIM-EN-0001', axes: swapped.axes });
});

it.each([{ base: 'RUNNING', job: { phase: 'running' } }, { base: 'HOMING' }, { base: 'JOGGING' },
  { probeZ: { step: 'probing' } }, { base: 'HELD' }, { motion: { op: 'home' } }])('locks the controls and rechecks pending clicks during %j', state => {
  const { model, button, checkbox, bind, untick } = swapEditor();
  model.live.value = ready(state);
  expect(button()['disabled']).toBe(true);
  expect(checkbox()['disabled']).toBe(true);
  bind();
  untick({ currentTarget: { checked: false } });
  expect(machineStore.value.value[0]).toEqual(swapped);
});

function ready(state = {}, motor = 3) {
  const v = view(snap(state));
  return { ...v, readout: { ...v.readout, dialectId: 'tinyg-en', phase: { kind: 'recorded', hash: 'board' } as const,
    settings: { aam: 3, '4ma': motor, '4tr': 720, avm: 1600, afr: 300, ajm: 20, asv: 40, asn: 1, asx: 0 } } };
}

it('rechecks mapping and copies reported tuning and board id together only on Add', () => {
  const model = createWorkspaceModel();
  const xyz = { ...machine, axes: {} };
  machineStore.set([xyz]);
  selectedMachineStore.set(xyz.id);
  model.live.value = ready();
  const field = () => root(h(MachineAxesField, { machine: xyz, model }));
  const add = one(field(), el => el.tag === 'button' && el.props['aria-label'] === 'Add A').props['onClick'] as () => void;
  model.live.value = ready({}, 1);
  add();
  expect(machineStore.value.value[0]).toEqual(xyz);
  expect(text(field())).toContain('No motor mapped');
  model.live.value = ready();
  add();
  expect(readMachine(machineStore.value.value[0]).ok).toBe(true);
  expect(machineStore.value.value[0]).toMatchObject({ boardId: 'SIM-EN-0001', axes: {
    a: { travelPerRev: 720, maxVelocity: 1600, maxFeed: 300, jerk: 20, homingSearch: 40, minSwitch: 1, maxSwitch: 0 },
  } });
});

it('resolves a different dialect through the picker and copies only its reported tuning tokens', () => {
  const model = createWorkspaceModel();
  const xyz = { ...machine, axes: {} };
  machineStore.set([xyz]);
  selectedMachineStore.set(xyz.id);
  const v = ready({ classification: { dialectId: 'future' } });
  const settings = { qmode: 1, '6axis': 2, '6pitch': 45, qspeed: 800, qfind: 72, qvm: 12 };
  model.live.value = { ...v, readout: { ...v.readout, dialectId: 'future', settings } };
  const resolve = schema.profileAxes;
  const spy = vi.spyOn(schema, 'profileAxes').mockImplementation((id, fb) => resolve(id, fb, dialect => dialect !== 'future' ? null : {
    data: { names: ['u','v','q'], required: ['u','v'], controllable: ['u','v','q'],
      homing: ['q'], modes: ['Off','Rotary'], movingModes: [1], tokens: {
        mode: 'mode', map: 'axis', motor: { stepAngle: 'angle', travelPerRev: 'pitch', microsteps: 'steps' },
        axis: { maxVelocity: 'speed', maxFeed: 'feed', jerk: 'jerk' },
        home: { homingSearch: 'find', homingLatch: 'latch', latchBackoff: 'back', zeroBackoff: 'zero', minSwitch: 'lo', maxSwitch: 'hi' },
      } }, keys: new Set(Object.keys(settings)),
  }));
  try {
    const picker = root(h(MachineAxesField, { machine: xyz, model }));
    expect(text(picker)).toContain('Motor 6');
    (one(picker, el => el.props['aria-label'] === 'Add Q').props['onClick'] as () => void)();
    expect(machineStore.value.value[0]?.axes).toEqual({ q: { travelPerRev: 45, maxVelocity: 800, homingSearch: 72 } });
  } finally {
    spy.mockRestore();
  }
});

it('re-adding on a replacement board uses its readings even after the profile has been rebound', () => {
  const removed = axisSelection(swapped, 'a', null);
  const replacement = { ...swapped, ...removed, boardId: 'NEW' };
  expect(axisSelection(replacement, 'a', { travelPerRev: 45 }).axes?.a).toEqual({ travelPerRev: 45 });
});

it('a linked XYZ profile must be explicitly rebound before adding to it', () => {
  const model = createWorkspaceModel();
  const xyz = { ...swapped, axes: {} };
  machineStore.set([xyz]);
  selectedMachineStore.set(xyz.id);
  model.live.value = ready();
  const field = root(h(MachineAxesField, { machine: xyz, model }));
  expect(one(field, el => text(el) === 'Add axis' && el.tag === 'button').props['disabled']).toBe(true);
  expect(text(field)).toContain('This machine was set up with a different board.');
  const bind = one(field, el => text(el) === 'Use this board' && el.tag === 'button');
  (bind.props['onClick'] as () => void)();
  expect(machineStore.value.value[0]?.boardId).toBe('SIM-EN-0001');
});

it('keeps axis tuning but never takes an arbitrary motor if the mapped motors disagree', () => {
  const model = createWorkspaceModel();
  const xyz = { ...machine, axes: {} };
  machineStore.set([xyz]);
  selectedMachineStore.set(xyz.id);
  const v = ready();
  model.live.value = { ...v, readout: { ...v.readout, settings: { ...v.readout.settings, '3ma': 3, '3tr': 50, '3mi': 8, '4mi': 8 } } };
  const field = root(h(MachineAxesField, { machine: xyz, model }));
  (one(field, el => el.props['aria-label'] === 'Add A').props['onClick'] as () => void)();
  const tuning = machineStore.value.value[0]?.axes?.a;
  expect(tuning?.maxFeed).toBe(300);
  expect(tuning?.travelPerRev).toBeUndefined();
  expect(tuning?.microsteps).toBeUndefined();
});
