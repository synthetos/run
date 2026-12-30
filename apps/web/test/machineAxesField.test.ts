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

it('never offers binding without a current board id or on a bound machine', () => {
  const model = createWorkspaceModel();
  for (const state of [{ identity: null }, { identity: { id: ' ' } }, { overlays: ['LOST'] }, { overlays: ['STALE'] }]) {
    model.live.value = view(snap(state));
    expect(text(root(h(MachineAxesField, { machine, model })))).not.toContain('Use this board');
  }
  model.live.value = view(snap());
  for (const patch of [{ axes: {} }, { boardId: 'another' }]) {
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
