import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { machineRevision, machineStore, selectedMachine, selectedMachineStore, type MachineProfile } from '../library.ts';
import type { WorkspaceModel } from '../model.ts';
import { machineBusy } from './MachineAxesField.tsx';

interface Props {
  readonly machine: MachineProfile;
  readonly model: WorkspaceModel | null;
}

/** Profile edits only. Never send a board command or select a replacement machine. */
export function MachineActions({ machine, model }: Props): ComponentChild {
  const [asking, ask] = useState<MachineProfile | null>(null);
  const locked = machineBusy(model);
  const current = () => selectedMachine.value === machine && !machineBusy(model);
  function detach() {
    if (!current()) return;
    const { boardId: _board, ...profile } = machine;
    machineStore.set(machineStore.value.value.map(m =>
      m === machine ? { ...profile, revision: machineRevision(machine) + 1 } : m));
    ask(null);
  }
  function remove() {
    if (!current()) return;
    selectedMachineStore.set(null);
    machineStore.set(machineStore.value.value.filter(m => m !== machine));
    ask(null);
  }
  if (asking === machine && !locked) {
    return h('div', { class: 'wide-field inline-confirm', role: 'group', 'aria-label': 'Delete machine' },
      h('p', null, `Delete ${machine.name}?`),
      h('div', { class: 'inline-confirm-actions' },
        h('button', { class: 'small', type: 'button', ref: (el: HTMLButtonElement | null) => el?.focus(), onClick: () => ask(null) }, 'Cancel'),
        h('button', { class: 'small danger', type: 'button', onClick: remove }, 'Delete')));
  }
  return h('div', { class: 'wide-field' },
    machine.boardId && h('button', { type: 'button', class: 'small', disabled: locked, onClick: detach }, 'Detach board'),
    h('button', { type: 'button', class: 'small danger-quiet', disabled: locked, onClick: () => ask(machine) }, 'Delete machine…'),
    locked && h('p', { class: 'fine', role: 'status' }, 'Finish or stop the job or move first.'));
}
