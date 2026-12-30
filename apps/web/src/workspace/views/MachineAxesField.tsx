import { h, type ComponentChild } from 'preact';
import { machineStore, selectedMachine, updateMachine, type MachineProfile } from '../library.ts';
import { connected, snapshotOf, type WorkspaceModel } from '../model.ts';

export function axisSelection(machine: MachineProfile, enabled: boolean): Partial<MachineProfile> {
  const { a, ...linear } = machine.axes ?? {};
  if (enabled) return { axes: { ...linear, a: a ?? machine.disabledA ?? {} }, disabledA: undefined };
  return { axes: linear, disabledA: a ?? machine.disabledA };
}

function boardChoice(model: WorkspaceModel | null, machine: MachineProfile) {
  if (!machine.axes?.a || machine.boardId !== undefined) return null;
  const view = model?.live.value;
  const s = view && connected(view) ? snapshotOf(view) : null;
  const id = s?.identity?.id;
  if (!s || !id?.trim() || s.overlays.includes('LOST') || s.overlays.includes('STALE')) return null;
  const owner = machineStore.value.value.find(m => m.boardId === id);
  return { id, epoch: s.epoch, owner };
}

export function MachineAxesField({ machine, model }: { readonly machine: MachineProfile; readonly model: WorkspaceModel | null }): ComponentChild {
  const choice = boardChoice(model, machine);
  function bind(): void {
    if (!choice || selectedMachine.value !== machine) return;
    const current = boardChoice(model, machine);
    if (current?.epoch === choice.epoch && current.id === choice.id && !current.owner) {
      updateMachine(machine.id, { boardId: current.id });
    }
  }
  function toggle(e: Event): void {
    if (selectedMachine.value === machine) updateMachine(machine.id, axisSelection(machine, (e.currentTarget as HTMLInputElement).checked));
  }
  return h('div', { class: 'wide-field machine-axes' },
    h('span', { class: 'kicker' }, 'Machine axes'),
    h('label', null, h('input', { type: 'checkbox', checked: !!machine.axes?.a, onChange: toggle, 'aria-describedby': 'axes-help' }), 'This machine has an A axis'),
    h('p', { id: 'axes-help' }, 'X, Y and Z are included. Select A only if your machine has a rotary axis.'),
    choice && h('button', { type: 'button', class: 'small', onClick: bind, disabled: !!choice.owner }, 'Use this board'),
    choice?.owner && h('p', { role: 'status' }, 'This board is ', h('strong', null, choice.owner.name), '.'),
  );
}
