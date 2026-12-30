import { h } from 'preact';
import { afterEach, expect, it } from 'vitest';
import { machineStore, selectedMachineStore, type MachineProfile } from '../src/workspace/library.ts';
import { createWorkspaceModel } from '../src/workspace/model.ts';
import { axisOptions } from '@synthetos/schema';
import { axisSelection, MachineAxesField, AxisChoices } from '../src/workspace/views/MachineAxesField.tsx';
import { snap, view } from './runMotionHarness.ts';
import { one, root, text } from './tree.ts';

const machine: MachineProfile = {
  id: 'm', name: 'Bench', templateId: 'custom', drive: 'any', travel: { x: 300, y: 300, z: 80 },
  spindle: '', createdAt: '2026-12-30T00:00:00.000Z', axes: { x: { microsteps: 8 }, a: { travelPerRev: 360 } },
};
afterEach(() => { machineStore.set([]); selectedMachineStore.set(null); });

it('retains the board and rotary settings while A is removed from the active axes', () => {
  const saved = { ...machine, boardId: 'rotary', ...axisSelection({ ...machine, boardId: 'rotary' }, 'a', null) };
  expect(saved.axes).toEqual({ x: machine.axes?.x });
  expect(saved.boardId).toBe('rotary');
  expect(axisSelection(saved, 'a', {}).axes).toEqual(machine.axes);
});

it('never offers binding without a current board id or when the current board already matches', () => {
  const model = createWorkspaceModel();
  for (const state of [{ identity: null }, { identity: { id: ' ' } }, { overlays: ['LOST'] }, { overlays: ['STALE'] }]) {
    model.live.value = ready(state);
    expect(text(root(h(MachineAxesField, { machine, model })))).not.toContain('Use this board');
  }
  model.live.value = ready();
  for (const patch of [{ axes: {} }, { boardId: 'SIM-EN-0001' }]) {
    expect(text(root(h(MachineAxesField, { machine: { ...machine, ...patch }, model })))).not.toContain('Use this board');
  }
});

it('names a previous owner and rechecks the connection and ownership at click time', () => {
  const model = createWorkspaceModel();
  model.live.value = ready();
  machineStore.set([machine]);
  selectedMachineStore.set(machine.id);
  const field = () => root(h(MachineAxesField, { machine, model }));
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
  expect(machineStore.value.value[0]).toMatchObject({ boardId: 'SIM-EN-0001', axes: {
    a: { travelPerRev: 720, maxVelocity: 1600, maxFeed: 300, jerk: 20, homingSearch: 40, minSwitch: 1, maxSwitch: 0 },
  } });
});

it('renders the motor and name of a sixth-motor option without knowing the dialect', () => {
  const choices = axisOptions({ names: ['u','v','q'], required: ['u','v'], controllable: ['u','v','q'],
    motors: ['1','2','3','4','5','6'], homing: [], modes: ['Off','Rotary'], movingModes: [1] }, { qam: 1, '6ma': 2 });
  let selected = '';
  const picker = root(h(AxisChoices, { choices, choose: c => { selected = c.name; } }));
  expect(text(picker)).toContain('Motor 6');
  expect(text(picker)).not.toContain('Rotary');
  const press = one(picker, el => el.tag === 'button' && el.props['aria-label'] === 'Add Q');
  (press.props['onClick'] as () => void)();
  expect(selected).toBe('q');
});

it('re-adding on a replacement board uses its readings even after the profile has been rebound', () => {
  const removed = axisSelection(swapped, 'a', null);
  const replacement = { ...swapped, ...removed, boardId: 'NEW' };
  expect(axisSelection(replacement, 'a', { travelPerRev: 45 }).axes?.a).toEqual({ travelPerRev: 45 });
});
