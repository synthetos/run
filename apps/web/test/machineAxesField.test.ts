import { h } from 'preact';
import { afterEach, expect, it } from 'vitest';
import { machineStore, selectedMachineStore, type MachineProfile } from '../src/workspace/library.ts';
import { createWorkspaceModel } from '../src/workspace/model.ts';
import { axisSelection, MachineAxesField } from '../src/workspace/views/MachineAxesField.tsx';
import { snap, view } from './runMotionHarness.ts';
import { one, root, text } from './tree.ts';

const machine: MachineProfile = {
  id: 'm', name: 'Bench', templateId: 'custom', drive: 'any', travel: { x: 300, y: 300, z: 80 },
  spindle: '', createdAt: '2026-12-30T00:00:00.000Z', axes: { x: { microsteps: 8 }, a: { travelPerRev: 360 } },
};
afterEach(() => { machineStore.set([]); selectedMachineStore.set(null); });

it('retains the board and rotary settings while A is removed from the active axes', () => {
  const saved = { ...machine, boardId: 'rotary', ...axisSelection(machine, false) };
  expect(saved.axes).toEqual({ x: machine.axes?.x });
  expect(saved.boardId).toBe('rotary');
  expect(axisSelection(saved, true).axes).toEqual(machine.axes);
});

it('never offers binding without a current board id or when the current board already matches', () => {
  const model = createWorkspaceModel();
  for (const state of [{ identity: null }, { identity: { id: ' ' } }, { overlays: ['LOST'] }, { overlays: ['STALE'] }]) {
    model.live.value = view(snap(state));
    expect(text(root(h(MachineAxesField, { machine, model })))).not.toContain('Use this board');
  }
  model.live.value = view(snap());
  for (const patch of [{ axes: {} }, { boardId: 'SIM-EN-0001' }]) {
    expect(text(root(h(MachineAxesField, { machine: { ...machine, ...patch }, model })))).not.toContain('Use this board');
  }
});

it('names a previous owner and rechecks the connection and ownership at click time', () => {
  const model = createWorkspaceModel();
  model.live.value = view(snap());
  machineStore.set([machine]);
  selectedMachineStore.set(machine.id);
  const field = () => root(h(MachineAxesField, { machine, model }));
  const bind = one(field(), el => el.tag === 'button').props['onClick'] as () => void;
  model.live.value = view(snap({ epoch: 2 }));
  bind();
  expect(machineStore.value.value[0]?.boardId).toBeUndefined();
  model.live.value = view(snap());
  machineStore.set([machine, { ...machine, id: 'old', name: 'Lathe', boardId: 'SIM-EN-0001' }]);
  bind();
  expect(machineStore.value.value[0]?.boardId).toBeUndefined();
  expect(text(field())).toContain('This board is Lathe.');
  expect(one(field(), el => el.tag === 'button').props['disabled']).toBe(true);
});

const swapped = { ...machine, boardId: 'former' };
function swapEditor() {
  const model = createWorkspaceModel();
  model.live.value = view(snap());
  machineStore.set([swapped]);
  selectedMachineStore.set(swapped.id);
  const field = () => root(h(MachineAxesField, { machine: swapped, model }));
  const button = () => one(field(), el => el.tag === 'button').props;
  const checkbox = () => one(field(), el => el.tag === 'input').props;
  const bind = button()['onClick'] as () => void;
  const untick = checkbox()['onChange'] as (e: unknown) => void;
  return { model, button, checkbox, bind, untick, field };
}

it('requires a deliberate press for a swapped controller and retains tuning', () => {
  const { model, field, bind } = swapEditor();
  expect(text(field())).toContain('A is set up for a different board.');
  expect(machineStore.value.value[0]).toEqual(swapped);
  model.live.value = view(snap({ identity: { id: 'changed-without-epoch' } }));
  bind();
  expect(machineStore.value.value[0]).toEqual(swapped);
  model.live.value = view(snap());
  bind();
  expect(machineStore.value.value[0]).toMatchObject({ boardId: 'SIM-EN-0001', axes: swapped.axes });
});

it.each([{ base: 'RUNNING', job: { phase: 'running' } }, { base: 'HOMING' }, { base: 'JOGGING' },
  { probeZ: { step: 'probing' } }, { base: 'HELD' }, { motion: { op: 'home' } }])('locks the controls and rechecks pending clicks during %j', state => {
  const { model, button, checkbox, bind, untick } = swapEditor();
  model.live.value = view(snap(state));
  expect(button()['disabled']).toBe(true);
  expect(checkbox()['disabled']).toBe(true);
  bind();
  untick({ currentTarget: { checked: false } });
  expect(machineStore.value.value[0]).toEqual(swapped);
});
